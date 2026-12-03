import hmac
import json
import os
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.dependencies import (
    ensure_room_access,
    output,
    require,
    require_admin_or_jwt,
    require_device_key,
    utcnow,
)
from app.core.security import decode_token, hash_refresh
from app.db.database import get_db
from app.models import (
    AgentConversation,
    AgentDecisionLog,
    AgentMessage,
    AgentReport,
    Cleanroom,
    Command,
    Device,
    Employee,
    Role,
    User,
)
from app.services.agent_service import (
    build_operational_report,
    default_agent_provider,
    render_report_csv,
    render_report_markdown,
    serialize_decision,
    serialize_message,
    serialize_report,
)
from app.services.ecbd import accessible_rooms, as_utc
from app.services.esp_claw_service import (
    get_esp_claw_status,
    send_esp_claw_message,
    sync_to_esp_claw,
)
from app.services.project_context import (
    PROJECT_SECTIONS,
    build_esp_claw_context,
    build_facial_summary,
)
from app.services.realtime import publish_event
from app.services.watsonx_service import (
    _resolve_watsonx_config,
    call_watsonx_chat,
    get_iam_token,
    stream_watsonx_chat,
)


router = APIRouter(prefix="/agente", tags=["Agent"])


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: int | None = None
    cleanroom_id: int | None = None


class ConfirmIn(BaseModel):
    action: Literal["CONFIRM", "CANCEL"]


class ReportIn(BaseModel):
    cleanroom_id: int | None = None
    title: str | None = Field(default=None, max_length=180)
    report_type: str = Field(default="OPERATIONAL_SUMMARY", max_length=40)


@router.get("/decisiones")
def list_decisions(
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=200),
    cleanroom_id: int | None = None,
    decision_type: str | None = None,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    rooms = accessible_rooms(db, user)
    room_ids = [room.id for room in rooms]
    room_codes = {room.id: room.code for room in rooms}

    query = select(AgentDecisionLog)
    count_query = select(func.count(AgentDecisionLog.id))

    if cleanroom_id is not None:
        ensure_room_access(user, cleanroom_id)
        query = query.where(AgentDecisionLog.cleanroom_id == cleanroom_id)
        count_query = count_query.where(AgentDecisionLog.cleanroom_id == cleanroom_id)
    elif "ADMINISTRADOR" not in {role.code for role in user.roles}:
        if room_ids:
            query = query.where(AgentDecisionLog.cleanroom_id.in_(room_ids))
            count_query = count_query.where(AgentDecisionLog.cleanroom_id.in_(room_ids))
        else:
            return {"items": [], "total": 0, "page": page, "size": size}

    if decision_type:
        normalized = decision_type.upper()
        query = query.where(AgentDecisionLog.decision_type == normalized)
        count_query = count_query.where(AgentDecisionLog.decision_type == normalized)

    total = db.scalar(count_query) or 0
    rows = db.scalars(
        query.order_by(desc(AgentDecisionLog.created_at), desc(AgentDecisionLog.id))
        .offset((page - 1) * size)
        .limit(size)
    ).all()
    return {
        "items": [serialize_decision(row, room_codes) for row in rows],
        "total": total,
        "page": page,
        "size": size,
    }


@router.get("/conversaciones")
def list_conversations(
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    rows = db.scalars(
        select(AgentConversation)
        .where(AgentConversation.user_id == user.id)
        .order_by(desc(AgentConversation.updated_at), desc(AgentConversation.id))
        .limit(50)
    ).all()
    return [
        {
            "id": conv.id,
            "user_id": conv.user_id,
            "cleanroom_id": conv.cleanroom_id,
            "title": conv.title,
            "created_at": as_utc(conv.created_at).isoformat(),
            "updated_at": as_utc(conv.updated_at).isoformat(),
        }
        for conv in rows
    ]


@router.get("/conversaciones/{id}")
def get_conversation(
    id: int,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    conv = db.get(AgentConversation, id)
    if not conv:
        raise HTTPException(404, "Conversación no encontrada")
    if conv.user_id != user.id and "ADMINISTRADOR" not in {r.code for r in user.roles}:
        raise HTTPException(403, "No tienes acceso a esta conversación")
    messages = db.scalars(
        select(AgentMessage)
        .where(AgentMessage.conversation_id == conv.id)
        .order_by(AgentMessage.created_at.asc(), AgentMessage.id.asc())
    ).all()
    return {
        "id": conv.id,
        "user_id": conv.user_id,
        "cleanroom_id": conv.cleanroom_id,
        "title": conv.title,
        "created_at": as_utc(conv.created_at).isoformat(),
        "updated_at": as_utc(conv.updated_at).isoformat(),
        "messages": [serialize_message(m) for m in messages],
    }


@router.post("/chat")
def chat_with_agent(
    data: ChatIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    if data.cleanroom_id is not None:
        ensure_room_access(user, data.cleanroom_id)
        if not db.get(Cleanroom, data.cleanroom_id):
            raise HTTPException(404, "Cuarto no encontrado")

    if data.conversation_id is not None:
        conv = db.get(AgentConversation, data.conversation_id)
        if not conv:
            raise HTTPException(404, "Conversación no encontrada")
        if conv.user_id != user.id and "ADMINISTRADOR" not in {r.code for r in user.roles}:
            raise HTTPException(403, "No tienes acceso a esta conversación")
    else:
        conv = AgentConversation(
            user_id=user.id,
            cleanroom_id=data.cleanroom_id,
            title=data.message.strip()[:80] or "Consulta de supervisión",
        )
        db.add(conv)
        db.flush()

    history = list(
        db.scalars(
            select(AgentMessage)
            .where(AgentMessage.conversation_id == conv.id)
            .order_by(AgentMessage.created_at.asc(), AgentMessage.id.asc())
        ).all()
    )

    user_msg = AgentMessage(
        conversation_id=conv.id,
        sender="USER",
        content=data.message.strip(),
        confirmation_status="NONE",
    )
    db.add(user_msg)
    db.flush()

    reply = default_agent_provider.generate_reply(
        db=db,
        user=user,
        message=data.message,
        cleanroom_id=data.cleanroom_id or conv.cleanroom_id,
        history=history,
    )

    agent_msg = AgentMessage(
        conversation_id=conv.id,
        sender="AGENT",
        content=reply.content,
        intent=reply.intent,
        references_json=json.dumps(reply.references),
        pending_command_json=json.dumps(reply.pending_command) if reply.pending_command else None,
        confirmation_status="PENDING" if reply.pending_command else "NONE",
    )
    db.add(agent_msg)
    conv.updated_at = utcnow()
    db.commit()
    db.refresh(user_msg)
    db.refresh(agent_msg)

    return {
        "conversation_id": conv.id,
        "user_message": {
            "id": user_msg.id,
            "sender": user_msg.sender,
            "content": user_msg.content,
            "created_at": as_utc(user_msg.created_at).isoformat(),
        },
        "agent_message": {
            "id": agent_msg.id,
            "sender": agent_msg.sender,
            "content": agent_msg.content,
            "intent": agent_msg.intent,
            "references": reply.references,
            "pending_command": reply.pending_command,
            "confirmation_status": agent_msg.confirmation_status,
            "created_at": as_utc(agent_msg.created_at).isoformat(),
        },
    }


@router.post("/mensajes/{id}/confirmar")
def confirm_agent_message(
    id: int,
    data: ConfirmIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    msg = db.get(AgentMessage, id)
    if not msg:
        raise HTTPException(404, "Mensaje no encontrado")
    conv = db.get(AgentConversation, msg.conversation_id)
    if not conv:
        raise HTTPException(404, "Conversación no encontrada")
    if conv.user_id != user.id and "ADMINISTRADOR" not in {r.code for r in user.roles}:
        raise HTTPException(403, "No tienes acceso a este mensaje")
    if msg.sender != "AGENT" or not msg.pending_command_json:
        raise HTTPException(400, "El mensaje no tiene un comando pendiente")
    if msg.confirmation_status != "PENDING":
        raise HTTPException(400, "El comando ya fue procesado")

    if data.action == "CANCEL":
        msg.confirmation_status = "CANCELLED"
        db.commit()
        return {
            "message_id": msg.id,
            "confirmation_status": "CANCELLED",
            "command_id": None,
            "decision_id": None,
        }

    pending = json.loads(msg.pending_command_json)
    device = db.get(Device, int(pending["device_id"]))
    if not device:
        raise HTTPException(404, "Dispositivo objetivo no encontrado")
    ensure_room_access(user, device.cleanroom_id)

    cmd_name = pending["command"]
    cmd_payload = pending.get("payload", {})
    cmd = Command(
        device_id=device.id,
        command=cmd_name,
        payload_json=json.dumps(cmd_payload),
    )
    decision = AgentDecisionLog(
        cleanroom_id=device.cleanroom_id,
        device_id=device.id,
        user_id=user.id,
        rule_code="AGENT-CMD",
        decision_type="COMMAND",
        severity="WARNING" if cmd_name in {"bloquear", "alarma"} else "INFO",
        summary=f"Comando '{cmd_name}' confirmado por {user.full_name} para {device.code}",
        details_json=json.dumps(
            {"message_id": msg.id, "command": cmd_name, "payload": cmd_payload}
        ),
    )
    msg.confirmation_status = "CONFIRMED"
    db.add(cmd)
    db.add(decision)
    db.commit()
    db.refresh(cmd)
    db.refresh(decision)

    publish_event("command_created", output(cmd))
    publish_event("agent_decision", output(decision))

    return {
        "message_id": msg.id,
        "confirmation_status": "CONFIRMED",
        "command_id": cmd.id,
        "decision_id": decision.id,
    }


@router.get("/reportes")
def list_reports(
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    query = select(AgentReport).order_by(desc(AgentReport.created_at), desc(AgentReport.id)).limit(50)
    if "ADMINISTRADOR" not in {r.code for r in user.roles}:
        room_ids = [r.id for r in user.assigned_cleanrooms]
        if room_ids:
            query = query.where(
                (AgentReport.cleanroom_id.in_(room_ids)) | (AgentReport.cleanroom_id.is_(None))
            )
        else:
            query = query.where(AgentReport.created_by == user.id)
    rows = db.scalars(query).all()
    return [serialize_report(r) for r in rows]


@router.post("/reportes", status_code=201)
def create_report(
    data: ReportIn | None = None,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    req = data or ReportIn()
    if req.cleanroom_id is not None and not db.get(Cleanroom, req.cleanroom_id):
        raise HTTPException(404, "Cuarto no encontrado")
    report = build_operational_report(
        db=db,
        user=user,
        cleanroom_id=req.cleanroom_id,
        title=req.title,
        report_type=req.report_type,
    )
    return serialize_report(report)


@router.get("/reportes/{id}/export")
def export_report(
    id: int,
    format: Literal["json", "md", "csv"] = Query("json"),
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    report = db.get(AgentReport, id)
    if not report:
        raise HTTPException(404, "Reporte no encontrado")
    if report.cleanroom_id is not None:
        ensure_room_access(user, report.cleanroom_id)

    if format == "json":
        content = json.dumps(serialize_report(report), indent=2, ensure_ascii=False)
        return Response(
            content=content,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="reporte-{id}.json"'},
        )
    if format == "md":
        content = render_report_markdown(report)
        return Response(
            content=content,
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="reporte-{id}.md"'},
        )
    content = render_report_csv(report)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="reporte-{id}.csv"'},
    )


class EspClawQueryIn(BaseModel):
    query: str | None = Field(default=None, max_length=2000)
    command: Literal["bloquear", "normal", "alarma", "leer_ahora", "open_door"] | None = None
    cleanroom_id: int | None = None
    cleanroom_code: str | None = None


class EspClawFacialIn(BaseModel):
    action: Literal["status", "enroll_guide", "simulate"] = "status"
    employee_id: int | None = None
    employee_name: str | None = None
    door_id: str = "entrada-principal"
    mode: Literal["grant", "deny"] = "grant"


class EspClawChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session: str | None = None


def _resolve_service_user(db: Session, auth_subject: User | bool) -> User:
    if isinstance(auth_subject, User):
        return auth_subject
    admin = db.scalar(
        select(User)
        .join(User.roles)
        .where(Role.code == "ADMINISTRADOR", User.status == "ACTIVE")
        .order_by(User.id.asc())
    )
    if admin:
        return admin
    fallback = db.scalar(select(User).where(User.status == "ACTIVE").order_by(User.id.asc()))
    if not fallback:
        raise HTTPException(404, "No hay usuario activo en el sistema para resolver contexto")
    return fallback


def _require_esp_claw_or_admin(
    x_admin_key: str = Header(default=""),
    x_device_key: str = Header(default=""),
    authorization: str = Header(default=""),
    db: Session = Depends(get_db),
):
    """Authorizes ESP-Claw bridge callers via device key, admin key, or JWT."""
    if x_device_key:
        try:
            return require_device_key(x_device_key=x_device_key, db=db)
        except HTTPException:
            if not (x_admin_key or authorization):
                raise
    return require_admin_or_jwt(x_admin_key=x_admin_key, authorization=authorization, db=db)


@router.get("/esp-claw/contexto")
def esp_claw_context(
    db: Session = Depends(get_db),
    _auth=Depends(_require_esp_claw_or_admin),
):
    return build_esp_claw_context(db)


@router.post("/esp-claw/consultar")
def esp_claw_query(
    data: EspClawQueryIn,
    db: Session = Depends(get_db),
    auth_subject=Depends(_require_esp_claw_or_admin),
):
    service_user = _resolve_service_user(db, auth_subject)
    target_room_id = data.cleanroom_id
    if target_room_id is None and data.cleanroom_code:
        room = db.scalar(select(Cleanroom).where(Cleanroom.code == data.cleanroom_code))
        if not room:
            raise HTTPException(404, f"Cuarto '{data.cleanroom_code}' no encontrado")
        target_room_id = room.id

    if data.command:
        if target_room_id is None:
            first_room = db.scalar(select(Cleanroom).order_by(Cleanroom.id.asc()))
            if not first_room:
                raise HTTPException(404, "No hay cuartos limpios registrados")
            target_room_id = first_room.id
        ensure_room_access(service_user, target_room_id)
        device = db.scalar(
            select(Device)
            .where(Device.cleanroom_id == target_room_id, Device.status == "ACTIVE")
            .order_by(Device.id.asc())
        ) or db.scalar(select(Device).where(Device.cleanroom_id == target_room_id).order_by(Device.id.asc()))
        if not device:
            raise HTTPException(404, "La sala no tiene un dispositivo vinculado")
        payload = {"source": "esp_claw"}
        if data.command == "bloquear":
            payload["duration_seconds"] = 300
        elif data.command == "open_door":
            payload["duration_seconds"] = 5
        cmd = Command(device_id=device.id, command=data.command, payload_json=json.dumps(payload))
        decision = AgentDecisionLog(
            cleanroom_id=device.cleanroom_id,
            device_id=device.id,
            user_id=service_user.id,
            rule_code="ESP-CLAW-CMD",
            decision_type="COMMAND",
            severity="WARNING" if data.command in {"bloquear", "alarma"} else "INFO",
            summary=f"Comando '{data.command}' ejecutado desde ESP-Claw para {device.code}",
            details_json=json.dumps({"command": data.command, "payload": payload}),
        )
        db.add(cmd)
        db.add(decision)
        db.commit()
        db.refresh(cmd)
        db.refresh(decision)
        publish_event("command_created", output(cmd))
        publish_event("agent_decision", output(decision))
        return {
            "ok": True,
            "intent": "COMMAND_EXECUTED",
            "command_id": cmd.id,
            "decision_id": decision.id,
            "device_code": device.code,
            "command": data.command,
        }

    if not data.query or not data.query.strip():
        raise HTTPException(400, "Debes enviar 'query' o 'command'")

    reply = default_agent_provider.generate_reply(
        db=db,
        user=service_user,
        message=data.query,
        cleanroom_id=target_room_id,
    )
    return {
        "ok": True,
        "intent": reply.intent,
        "answer": reply.content,
        "references": reply.references,
        "pending_command": reply.pending_command,
    }


@router.post("/esp-claw/facial")
def esp_claw_facial(
    data: EspClawFacialIn,
    db: Session = Depends(get_db),
    auth_subject=Depends(_require_esp_claw_or_admin),
):
    from app.api.v1.facial_access import run_facial_simulation

    if data.action == "simulate":
        service_user = _resolve_service_user(db, auth_subject)
        sim = run_facial_simulation(
            session=db,
            door_id=data.door_id,
            mode=data.mode,
            employee_id=data.employee_id,
        )
        decision = AgentDecisionLog(
            cleanroom_id=sim.get("cleanroom_id"),
            user_id=service_user.id,
            rule_code="ESP-CLAW-FACIAL",
            decision_type="SIMULATION",
            severity="WARNING" if data.mode == "deny" else "INFO",
            summary=f"Simulación facial desde ESP-Claw ({'AUTORIZADO' if sim['authorized'] else 'DENEGADO'}) en {sim['door_id']}",
            details_json=json.dumps(sim),
        )
        db.add(decision)
        db.commit()
        db.refresh(decision)
        publish_event("agent_decision", output(decision))
        return {"ok": True, "action": "simulate", **sim}

    query_str = data.employee_name
    if data.employee_id and not query_str:
        emp = db.get(Employee, data.employee_id)
        if not emp:
            raise HTTPException(404, "Empleado no encontrado")
        query_str = f"{emp.firstName} {emp.lastName}"

    facial = build_facial_summary(db, user=None, employee_query=query_str)
    if data.action == "enroll_guide":
        target = facial["matched_employees"][0] if facial["matched_employees"] else None
        enroll_url = target["enroll_path"] if target else "/admin/reconocimiento-facial"
        return {
            "ok": True,
            "action": "enroll_guide",
            "overview": PROJECT_SECTIONS["facial"],
            "target_employee": target,
            "steps": [
                f"1. Abre {enroll_url} con sesión de Administrador.",
                "2. Selecciona al trabajador y el tipo de muestra: 'full_face' (sin cubrebocas) o 'masked_cleanroom' / 'eyes_only' (con cofia/cubrebocas).",
                "3. Asegura buena visibilidad de ojos y rostro frente a la cámara (baja luz <75 se corrige automáticamente con Gamma + CLAHE).",
                "4. Captura o sube la imagen para extraer embeddings SFace (128-D) y validar detección YuNet.",
                "5. Verifica en la pestaña 'Verificar acceso' seleccionando la puerta o cuarto limpio.",
            ],
            "missing_employees": facial["missing_employees"],
        }

    return {"ok": True, "action": "status", **facial}


@router.get("/esp-claw/estado")
def esp_claw_status_endpoint(
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    return get_esp_claw_status()


@router.post("/esp-claw/sincronizar")
def esp_claw_sync_endpoint(
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    context = build_esp_claw_context(db)
    try:
        return sync_to_esp_claw(live_context=context)
    except Exception as exc:
        raise HTTPException(502, f"No se pudo sincronizar con ESP-Claw: {exc}")


@router.post("/esp-claw/chat")
def esp_claw_chat_endpoint(
    data: EspClawChatIn,
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    try:
        return send_esp_claw_message(text=data.message, session_id=data.session)
    except Exception as exc:
        raise HTTPException(502, f"No se pudo enviar el mensaje a ESP-Claw: {exc}")


def _authorize_esp_claw_llm(
    authorization: str = Header(default=""),
    x_device_key: str = Header(default=""),
    x_api_key: str = Header(default=""),
    db: Session = Depends(get_db),
) -> str | None:
    """Validates caller credentials and returns an optional IBM API key override."""
    settings = get_settings()
    bearer_token = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer_token = authorization.split(" ", 1)[1].strip()

    candidate = bearer_token or x_api_key.strip() or x_device_key.strip()
    if bearer_token:
        payload = decode_token(bearer_token, "access")
        if payload:
            user = db.get(User, int(payload["sub"]))
            if user and user.status == "ACTIVE" and any(r.code in ("ADMINISTRADOR", "SUPERVISOR") for r in user.roles):
                return None

    known_keys = [
        "e305355e4f3eb424f5919592acbfbc94996010ab22ff8e16ef8e965f413439dd",
    ]
    for k in (
        os.getenv("CLEANSPACE_DEVICE_KEY", ""),
        settings.cleanspace_device_key,
        os.getenv("CLEANSPACE_ADMIN_KEY", ""),
        settings.cleanspace_admin_key,
        os.getenv("IBM_CLOUD_APIKEY", ""),
        settings.ibm_cloud_apikey,
    ):
        if k:
            known_keys.append(k)

    if candidate and any(hmac.compare_digest(candidate, k) for k in known_keys):
        if settings.ibm_cloud_apikey and hmac.compare_digest(candidate, settings.ibm_cloud_apikey):
            return candidate
        return None

    if candidate:
        dev_hash = hash_refresh(candidate)
        device = db.scalar(
            select(Device).where(
                (Device.api_key_hash == dev_hash) | (Device.code == candidate)
            )
        )
        if device and device.status == "ACTIVE":
            return None

    raise HTTPException(status_code=401, detail="Credenciales inválidas para proxy LLM de ESP-Claw")


@router.get("/esp-claw/llm/v1/models")
def esp_claw_llm_models(
    _auth=Depends(_authorize_esp_claw_llm),
):
    settings = get_settings()
    model_id = settings.watsonx_model_id or "ibm/granite-4-h-small"
    return {
        "object": "list",
        "data": [
            {
                "id": model_id,
                "object": "model",
                "owned_by": "ibm-watsonx",
            }
        ],
    }


@router.post("/esp-claw/llm/v1/chat/completions")
async def esp_claw_llm_chat_completions(
    request: Request,
    api_key_override: str | None = Depends(_authorize_esp_claw_llm),
):
    """OpenAI-compatible /chat/completions bridge backed by IBM watsonx.ai."""
    try:
        body: dict[str, Any] = await request.json()
    except Exception:
        raise HTTPException(400, "Cuerpo JSON inválido")

    if not isinstance(body, dict) or not isinstance(body.get("messages"), list):
        raise HTTPException(400, "Se requiere un objeto JSON con el campo 'messages'")

    try:
        api_key, _project_id, _model_id, _base_url = _resolve_watsonx_config(
            api_key_override=api_key_override
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    if body.get("stream"):
        try:
            get_iam_token(api_key)
        except httpx.HTTPStatusError as exc:
            raise HTTPException(
                status_code=exc.response.status_code,
                detail=f"Error IAM de IBM Cloud: {exc.response.text}",
            )
        except Exception as exc:
            raise HTTPException(502, f"No se pudo autenticar con IBM Cloud IAM: {exc}")

        return StreamingResponse(
            stream_watsonx_chat(body, api_key_override=api_key_override),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    try:
        result = call_watsonx_chat(body, api_key_override=api_key_override)
        return JSONResponse(result)
    except httpx.HTTPStatusError as exc:
        detail: Any
        try:
            detail = exc.response.json()
        except Exception:
            detail = exc.response.text
        return JSONResponse(
            status_code=exc.response.status_code,
            content={"error": {"message": detail, "type": "watsonx_error"}},
        )
    except Exception as exc:
        raise HTTPException(502, f"Error consultando IBM watsonx.ai: {exc}")
