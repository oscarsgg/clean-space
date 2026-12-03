import csv
import io
import json
import logging
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.dependencies import ensure_room_access, output, utcnow
from app.models import (
    AccessEvent,
    AgentDecisionLog,
    AgentMessage,
    AgentReport,
    Alert,
    Cleanroom,
    Device,
    User,
)
from app.services.ecbd import accessible_rooms, as_utc, get_supervisor_summary
from app.services.project_context import (
    PROJECT_SECTIONS,
    build_facial_summary,
    normalize_text,
)
from app.services.realtime import publish_event


def _normalize_text(text: str) -> str:
    return normalize_text(text)


@dataclass
class AgentReply:
    content: str
    intent: str
    references: list[dict[str, Any]] = field(default_factory=list)
    pending_command: dict[str, Any] | None = None


class AgentProvider(ABC):
    """Decoupled interface for conversational supervisor agents (deterministic or LLM)."""

    @abstractmethod
    def generate_reply(
        self,
        db: Session,
        user: User,
        message: str,
        cleanroom_id: int | None = None,
        history: list[AgentMessage] | None = None,
    ) -> AgentReply:
        raise NotImplementedError


class DeterministicAgentProvider(AgentProvider):
    """Parameterized SQLAlchemy-backed operational assistant ready to swap with an LLM provider."""

    def _resolve_target_rooms(
        self, db: Session, user: User, norm_msg: str, cleanroom_id: int | None
    ) -> tuple[list[Cleanroom], Cleanroom | None]:
        rooms = accessible_rooms(db, user)
        mentioned: Cleanroom | None = None
        for room in rooms:
            code_norm = _normalize_text(room.code)
            name_norm = _normalize_text(room.name)
            if code_norm in norm_msg or (name_norm and name_norm in norm_msg):
                mentioned = room
                break
        if mentioned:
            return [mentioned], mentioned
        if cleanroom_id is not None:
            ensure_room_access(user, cleanroom_id)
            target = next((r for r in rooms if r.id == cleanroom_id), None)
            if target:
                return [target], target
        return rooms, rooms[0] if rooms else None

    def _find_room_device(self, db: Session, cleanroom_id: int) -> Device | None:
        device = db.scalar(
            select(Device)
            .where(Device.cleanroom_id == cleanroom_id, Device.status == "ACTIVE")
            .order_by(Device.id.asc())
        )
        if not device:
            device = db.scalar(
                select(Device).where(Device.cleanroom_id == cleanroom_id).order_by(Device.id.asc())
            )
        return device

    def _handle_facial_query(
        self,
        db: Session,
        user: User,
        norm: str,
        primary_room: Cleanroom | None,
        refs: list[dict[str, Any]],
    ) -> AgentReply:
        from app.api.v1.facial_access import run_facial_simulation

        facial = build_facial_summary(db, user=user, employee_query=norm)
        matched = facial["matched_employees"]

        if any(kw in norm for kw in ("simular", "simulacion", "probar", "prueba")):
            mode = (
                "deny"
                if any(kw in norm for kw in ("deneg", "rechaz", "desconocid", "intrus", "fallo"))
                else "grant"
            )
            door_id = primary_room.code if primary_room else "entrada-principal"
            target_emp_id = matched[0]["id"] if matched else None
            sim = run_facial_simulation(
                session=db,
                door_id=door_id,
                mode=mode,
                employee_id=target_emp_id,
            )
            decision = AgentDecisionLog(
                cleanroom_id=sim.get("cleanroom_id") or (primary_room.id if primary_room else None),
                device_id=None,
                user_id=user.id,
                rule_code="AGENT-FACIAL",
                decision_type="SIMULATION",
                severity="WARNING" if mode == "deny" else "INFO",
                summary=(
                    f"Simulación facial ({'AUTORIZADO' if sim['authorized'] else 'DENEGADO'}) "
                    f"en {sim['door_id']}"
                    + (f" para {sim.get('employee_name')}" if sim.get("employee_name") else "")
                ),
                details_json=json.dumps(sim),
            )
            db.add(decision)
            db.commit()
            db.refresh(decision)
            publish_event("agent_decision", output(decision))

            status_txt = (
                f"AUTORIZADO para {sim.get('employee_name', 'empleado')} en {sim['door_id']}"
                if sim["authorized"]
                else f"DENEGADO ({sim.get('reason')}) en {sim['door_id']} — alerta de seguridad registrada"
            )
            return AgentReply(
                content=f"Simulación de reconocimiento facial ejecutada: {status_txt}.",
                intent="FACIAL_SIMULATION",
                references=refs,
            )

        wants_help = any(
            kw in norm
            for kw in (
                "como funciona",
                "algoritmo",
                "umbral",
                "modelo",
                "yunet",
                "sface",
                "baja luz",
                "clahe",
                "explica",
                "que es",
                "como registro",
                "como verifico",
                "como debo enrolar",
                "como enrolar",
                "pasos",
                "guia",
                "ayuda",
            )
        )
        wants_status = any(
            kw in norm
            for kw in ("falta", "faltan", "pendiente", "pendientes", "cuantos", "estado", "quien", "enrolad")
        )

        if wants_help and not wants_status:
            missing_names = ", ".join(e["name"] for e in facial["missing_employees"][:5]) or "ninguno"
            return AgentReply(
                content=(
                    f"{PROJECT_SECTIONS['facial']} "
                    f"Estado actual en base: {facial['enrolled_employees_count']}/{facial['total_active_employees']} "
                    f"empleados con perfil biométrico ({facial['total_profiles']} plantillas: "
                    f"{facial['full_face_profiles']} rostro completo, {facial['masked_profiles']} con cubrebocas/EPP). "
                    f"Pendientes de registro: {missing_names}."
                ),
                intent="FACIAL_HELP",
                references=refs,
            )

        if matched:
            lines = []
            for emp in matched[:4]:
                if emp["enrolled"]:
                    doors_txt = ", ".join(emp["doors"]) if emp["doors"] else "según cuarto asignado"
                    lines.append(
                        f"{emp['name']} (#{emp['id']}): {emp['total_profiles']} perfil(es) "
                        f"[{emp['full_face_profiles']} rostro completo, {emp['masked_profiles']} cubrebocas/EPP], "
                        f"puertas: {doors_txt}"
                    )
                else:
                    lines.append(
                        f"{emp['name']} (#{emp['id']}): SIN perfil biométrico registrado. "
                        f"Regístralo en {emp['enroll_path']}"
                    )
            return AgentReply(
                content="Diagnóstico biométrico por empleado: " + " | ".join(lines) + ".",
                intent="FACIAL_STATUS",
                references=refs,
            )

        enrolled_txt = ", ".join(
            f"{e['name']} ({e['full_face_profiles']}F/{e['masked_profiles']}M)"
            for e in facial["enrolled_employees"][:6]
        ) or "Ninguno"
        missing_txt = ", ".join(
            f"{e['name']} (#{e['id']})" for e in facial["missing_employees"][:6]
        ) or "Ninguno"
        recent_txt = ", ".join(
            f"{ev['person_name']} -> {ev['result']} ({ev['door_id'] or 'N/A'})"
            for ev in facial["recent_facial_events"][:4]
        ) or "Sin eventos faciales recientes"

        status_block = (
            f"Reconocimiento facial CleanSpace: {facial['enrolled_employees_count']}/{facial['total_active_employees']} "
            f"empleados activos enrolados ({facial['total_profiles']} perfiles: {facial['full_face_profiles']} rostro completo, "
            f"{facial['masked_profiles']} con cubrebocas/EPP). "
            f"Enrolados: {enrolled_txt}. "
            f"Sin registro biométrico: {missing_txt}. "
            f"Últimos eventos faciales: {recent_txt}."
        )
        if wants_help:
            return AgentReply(
                content=(
                    f"{status_block}\n\n"
                    f"Cómo enrolar (incluyendo cubrebocas/EPP): entra a /admin/reconocimiento-facial, "
                    f"selecciona al empleado y captura tanto 'full_face' (sin cubrebocas) como 'masked_cleanroom' / 'eyes_only' "
                    f"(con cofia y cubrebocas para activar el modo periocular). {PROJECT_SECTIONS['facial']}"
                ),
                intent="FACIAL_STATUS",
                references=refs,
            )

        return AgentReply(
            content=(
                f"{status_block} "
                "Puedes pedirme detalles de un empleado, guía de registro o 'simular acceso facial'."
            ),
            intent="FACIAL_STATUS",
            references=refs,
        )

    def _handle_project_query(
        self,
        db: Session,
        norm: str,
        summary: dict[str, Any],
        refs: list[dict[str, Any]],
        user: User,
    ) -> AgentReply:
        facial = build_facial_summary(db, user=user)
        devices_count = db.scalar(select(func.count(Device.id))) or 0
        sections: list[str] = []

        if any(kw in norm for kw in ("arquitectura", "stack", "cleanspace", "proyecto", "frontend", "backend", "como funciona")):
            sections.append(PROJECT_SECTIONS["overview"])
        if any(kw in norm for kw in ("esp32", "hardware", "bluetooth", "dht11", "pir", "servo", "pin", "pines", "buzzer", "led", "mfrc522")):
            sections.append(PROJECT_SECTIONS["hardware"])
        if any(kw in norm for kw in ("esp-claw", "espclaw", "webim")):
            sections.append(PROJECT_SECTIONS["esp_claw"])
        if any(kw in norm for kw in ("analitica", "etl", "isolation", "kmeans", "k-means", "correlacion", "ecbd", "modelo", "ml")):
            sections.append(PROJECT_SECTIONS["analytics"])
        if any(kw in norm for kw in ("rol", "roles", "ruta", "rutas", "pantalla", "modulo", "modulos", "regla", "rn-10", "rn-11")):
            sections.append(PROJECT_SECTIONS["roles"])

        if not sections or len(sections) == 1 and sections[0] == PROJECT_SECTIONS["overview"]:
            if PROJECT_SECTIONS["overview"] not in sections:
                sections.insert(0, PROJECT_SECTIONS["overview"])
            sections.append(PROJECT_SECTIONS["facial"])
            sections.append(PROJECT_SECTIONS["hardware"])
            sections.append(PROJECT_SECTIONS["esp_claw"])

        live_line = (
            f"Estado en vivo del sistema: {len(summary['rooms'])} cuartos limpios visibles, "
            f"{devices_count} dispositivos registrados, ocupación total {summary['current_occupancy']} personas, "
            f"{summary['active_alerts']} alertas activas y {facial['enrolled_employees_count']}/{facial['total_active_employees']} "
            f"empleados con biometría facial."
        )
        return AgentReply(
            content="\n\n".join([*sections, live_line]),
            intent="PROJECT_INFO",
            references=refs,
        )

    def _handle_insights_query(
        self,
        db: Session,
        user: User,
        scoped_rooms: list[Cleanroom],
        room_ids: list[int],
        refs: list[dict[str, Any]],
    ) -> AgentReply:
        summary = get_supervisor_summary(db, user)
        facial = build_facial_summary(db, user=user)
        findings: list[str] = []

        # Check telemetry gaps / out-of-range metrics
        for card in summary["rooms"]:
            if room_ids and card["id"] not in room_ids:
                continue
            out_metrics = [
                f"{m}: {d['value']} {d['unit']} (rango {d['min_value']}–{d['max_value']})"
                for m, d in card["metrics"].items()
                if not d["in_range"]
            ]
            missing_metrics = [m for m, d in card["metrics"].items() if d["value"] is None]
            if out_metrics:
                findings.append(f"Telemetría fuera de rango en {card['code']}: {', '.join(out_metrics)}.")
            if missing_metrics:
                findings.append(f"Sensores sin lectura reciente en {card['code']}: {', '.join(missing_metrics)}.")

        # Check biometric gaps
        if facial["missing_employees_count"] > 0:
            missing_names = ", ".join(e["name"] for e in facial["missing_employees"][:5])
            findings.append(
                f"Cobertura facial incompleta: faltan {facial['missing_employees_count']}/{facial['total_active_employees']} "
                f"empleados por enrolar ({missing_names})."
            )
        if facial["total_profiles"] > 0 and facial["masked_profiles"] == 0:
            findings.append(
                "No hay perfiles faciales con cubrebocas/EPP (0 perfiles perioculares); "
                "quienes entren con cubrebocas al cuarto limpio podrían ser rechazados por el umbral facial."
            )

        # Check active alerts & denial ratio
        alert_q = select(Alert).where(Alert.status == "ACTIVE").order_by(desc(Alert.created_at)).limit(10)
        if room_ids:
            alert_q = alert_q.where(Alert.cleanroom_id.in_(room_ids))
        active_alerts = db.scalars(alert_q).all()
        if active_alerts:
            unknown_face_cnt = sum(1 for a in active_alerts if "rostro no reconocido" in (a.message or "").lower())
            if unknown_face_cnt:
                findings.append(
                    f"Hay {unknown_face_cnt} alerta(s) activa(s) por rostros no reconocidos que aún no se han cerrado."
                )
        if summary["total_events"] > 0 and summary["denied"] > 0:
            rate = round((summary["denied"] / summary["total_events"]) * 100)
            if rate >= 20:
                findings.append(
                    f"Tasa de rechazos elevada: {summary['denied']} de {summary['total_events']} accesos ({rate}%) fueron denegados."
                )

        if not findings:
            findings.append("No se detectan anomalías críticas ni brechas evidentes en las salas visibles.")

        return AgentReply(
            content="Hallazgos que conviene revisar:\n- " + "\n- ".join(findings),
            intent="INSIGHTS_ANALYSIS",
            references=refs,
        )

    def _handle_admin_or_access_action_query(
        self,
        norm: str,
        user: User,
        primary_room: Cleanroom | None,
        refs: list[dict[str, Any]],
    ) -> AgentReply:
        is_admin = "ADMINISTRADOR" in {r.code for r in user.roles}
        if "administrador" in norm or "usuario" in norm:
            role_note = (
                "Como tienes rol ADMINISTRADOR, puedes crear cuentas y asignar roles desde /admin/personas."
                if is_admin
                else "Tu sesión actual no tiene privilegios para crear administradores; un ADMINISTRADOR debe hacerlo desde /admin/personas."
            )
            return AgentReply(
                content=(
                    f"Por seguridad y auditoría, no puedo crear cuentas de administrador ni modificar roles directamente desde el chat. "
                    f"{role_note}"
                ),
                intent="ADMIN_GUIDANCE",
                references=refs,
            )

        room_hint = primary_room.code if primary_room else "la sala"
        return AgentReply(
            content=(
                "No puedo asignar permisos permanentes de acceso desde el chat, pero puedes hacerlo así:\n"
                "- Acceso por tarjeta RFID / puerta: configura el empleado y su permiso en /admin/personas y /admin/permisos.\n"
                "- Acceso por reconocimiento facial: enrola al trabajador en /admin/reconocimiento-facial.\n"
                f"- Apertura o bloqueo puntual de esclusa en {room_hint}: pídeme 'bloquear {room_hint}' o 'normal {room_hint}' y te prepararé el comando para confirmar."
            ),
            intent="ACCESS_GUIDANCE",
            references=refs,
        )

    def generate_reply(
        self,
        db: Session,
        user: User,
        message: str,
        cleanroom_id: int | None = None,
        history: list[AgentMessage] | None = None,
    ) -> AgentReply:
        norm = _normalize_text(message)
        scoped_rooms, primary_room = self._resolve_target_rooms(db, user, norm, cleanroom_id)
        room_ids = [r.id for r in scoped_rooms]
        refs = [{"type": "cleanroom", "id": r.id, "label": r.code} for r in scoped_rooms]

        is_conceptual_question = any(
            kw in norm
            for kw in (
                "como funciona",
                "que es",
                "explica",
                "sobre el proyecto",
                "sobre mi proyecto",
                "arquitectura",
                "stack",
                "que puedes hacer",
            )
        )

        # 1. Command proposals requiring human confirmation
        command_spec: tuple[str, str, dict[str, Any], str] | None = None
        if not is_conceptual_question:
            if "desbloquear" in norm or "normal" in norm or "restablecer" in norm or "liberar" in norm:
                command_spec = (
                    "UNLOCK_DEVICE",
                    "normal",
                    {"source": "agent_chat"},
                    "restablecer el estado normal",
                )
            elif "bloquear" in norm or "bloquea" in norm or "cerrar puerta" in norm or "cerrar sala" in norm or "trabar" in norm:
                command_spec = (
                    "LOCK_DEVICE",
                    "bloquear",
                    {"duration_seconds": 300, "source": "agent_chat"},
                    "bloquear el acceso durante 300 segundos",
                )
            elif "activar alarma" in norm or "alarma" in norm or "sirena" in norm:
                command_spec = (
                    "ALARM_COMMAND",
                    "alarma",
                    {"source": "agent_chat"},
                    "activar la alarma preventiva",
                )
            elif "leer ahora" in norm or "leer_ahora" in norm or "lectura inmediata" in norm or "muestreo" in norm:
                command_spec = (
                    "READ_NOW",
                    "leer_ahora",
                    {"source": "agent_chat"},
                    "solicitar una lectura inmediata de sensores",
                )

        if command_spec is not None:
            intent, cmd_name, cmd_payload, action_desc = command_spec
            if not primary_room:
                return AgentReply(
                    content="No tienes salas limpias asignadas para ejecutar comandos.",
                    intent=intent,
                    references=[],
                    pending_command=None,
                )
            device = self._find_room_device(db, primary_room.id)
            if not device:
                return AgentReply(
                    content=f"La sala {primary_room.code} no tiene un dispositivo vinculado para enviar el comando '{cmd_name}'.",
                    intent=intent,
                    references=[{"type": "cleanroom", "id": primary_room.id, "label": primary_room.code}],
                    pending_command=None,
                )
            return AgentReply(
                content=(
                    f"Propuesta preparada para {primary_room.code} (dispositivo {device.code}): "
                    f"{action_desc}. Confirma la acción para encolar el comando '{cmd_name}'."
                ),
                intent=intent,
                references=[
                    {"type": "cleanroom", "id": primary_room.id, "label": primary_room.code},
                    {"type": "device", "id": device.id, "label": device.code},
                ],
                pending_command={
                    "device_id": device.id,
                    "command": cmd_name,
                    "payload": cmd_payload,
                },
            )

        # 2. Facial recognition diagnostics, guidance & simulation
        if any(
            kw in norm
            for kw in (
                "facial",
                "rostro",
                "biometric",
                "biometria",
                "yunet",
                "sface",
                "periocular",
                "cubrebocas",
                "mascara",
                "epp",
                "enrolar",
                "enroll",
                "camara",
                "cara",
            )
        ):
            return self._handle_facial_query(db, user, norm, primary_room, refs)

        # 2b. Insights / blind spots ("dime algo que no esté notando")
        if any(
            kw in norm
            for kw in (
                "no este notando",
                "no estoy notando",
                "pasar por alto",
                "pasando por alto",
                "algo raro",
                "diagnostico",
                "puntos ciegos",
                "que ves mal",
                "que falta",
                "riesgo",
            )
        ):
            return self._handle_insights_query(db, user, scoped_rooms, room_ids, refs)

        # 2c. Requests to add admin/user or grant permanent employee access
        if any(
            kw in norm
            for kw in (
                "agregar un nuevo administrador",
                "nuevo administrador",
                "crear administrador",
                "agregar administrador",
                "crear usuario",
                "agregar usuario",
                "dar acceso",
                "otorgar acceso",
                "asignar permiso",
                "agregar empleado",
            )
        ):
            return self._handle_admin_or_access_action_query(norm, user, primary_room, refs)

        summary = get_supervisor_summary(db, user)
        target_cards = [
            card for card in summary["rooms"] if not room_ids or card["id"] in room_ids
        ]

        # 3. Occupancy status
        if any(
            kw in norm
            for kw in ("ocupacion", "aforo", "personas", "quien esta", "dentro", "ocupantes", "capacidad")
        ):
            if not target_cards:
                return AgentReply(
                    content="No hay salas limpias disponibles para consultar ocupación.",
                    intent="OCCUPANCY_STATUS",
                    references=refs,
                )
            lines = []
            for card in target_cards:
                names = ", ".join(occ["full_name"] for occ in card["occupants"]) or "Sin personal dentro"
                lines.append(
                    f"{card['code']} ({card['iso_class']}): {card['current_occupancy']}/{card['capacity']} personas ({names})"
                )
            return AgentReply(
                content="Estado actual de ocupación: " + " | ".join(lines) + ".",
                intent="OCCUPANCY_STATUS",
                references=refs,
            )

        # 4. Alerts & environmental anomaly status
        wants_environmental = any(
            kw in norm for kw in ("ambiental", "ambientales", "lectura", "lecturas", "fuera de rango", "telemetria")
        )
        if any(
            kw in norm
            for kw in ("alerta", "aviso", "incidente", "anomalia", "anomalias", "fuera de rango", "critica", "bloqueo")
        ) and not is_conceptual_question:
            alert_query = select(Alert).order_by(desc(Alert.created_at), desc(Alert.id)).limit(8)
            if room_ids:
                alert_query = alert_query.where(Alert.cleanroom_id.in_(room_ids))
            recent_alerts = db.scalars(alert_query).all()
            active_count = sum(1 for a in recent_alerts if a.status == "ACTIVE")
            room_map = {r.id: r.code for r in scoped_rooms}

            if wants_environmental:
                out_of_range_parts = []
                in_range_parts = []
                for card in target_cards:
                    for m_name, m_data in card["metrics"].items():
                        val_str = f"{m_data['value']} {m_data['unit']}" if m_data["value"] is not None else "sin lectura"
                        label = f"{card['code']} {m_name}: {val_str}"
                        if not m_data["in_range"]:
                            out_of_range_parts.append(label)
                        else:
                            in_range_parts.append(label)
                env_alerts = [
                    a for a in recent_alerts
                    if any(t in (a.type or "").upper() or t in (a.message or "").lower() for t in ("TEMP", "HUM", "PM", "PRES", "TELEMETR", "AMBIENT", "RANGO"))
                ]
                if out_of_range_parts:
                    msg = "Lecturas ambientales fuera de rango: " + ", ".join(out_of_range_parts) + "."
                else:
                    msg = (
                        "Sin lecturas ambientales fuera de rango actualmente ("
                        + (", ".join(in_range_parts) if in_range_parts else "sin métricas registradas")
                        + ")."
                    )
                if env_alerts:
                    msg += " Alertas ambientales: " + " | ".join(
                        f"[{a.status}/{a.severity}] {room_map.get(a.cleanroom_id, f'SALA-{a.cleanroom_id}')}: {a.message}"
                        for a in env_alerts[:3]
                    )
                elif recent_alerts:
                    msg += f" Nota: las {active_count} alertas activas recientes son de seguridad/acceso, no ambientales."
                return AgentReply(content=msg, intent="ALERTS_STATUS", references=refs)

            if not recent_alerts:
                return AgentReply(
                    content="No se registran alertas activas ni recientes en las salas consultadas.",
                    intent="ALERTS_STATUS",
                    references=refs,
                )
            items_txt = [
                f"[{a.status}/{a.severity}] {room_map.get(a.cleanroom_id, f'SALA-{a.cleanroom_id}')}: {a.message}"
                for a in recent_alerts[:3]
            ]
            return AgentReply(
                content=f"Se detectaron {active_count} alertas activas en el resumen reciente. Últimos registros: "
                + " | ".join(items_txt),
                intent="ALERTS_STATUS",
                references=refs,
            )

        # 5. Telemetry / environmental metrics
        if any(
            kw in norm
            for kw in (
                "temperatura",
                "humedad",
                "pm25",
                "pm2.5",
                "particulas",
                "presion",
                "ambiente",
                "telemetria",
                "sensores",
                "lectura",
            )
        ) and not is_conceptual_question:
            if not target_cards:
                return AgentReply(
                    content="No hay salas disponibles para consultar telemetría.",
                    intent="TELEMETRY_STATUS",
                    references=refs,
                )
            room_summaries = []
            for card in target_cards:
                metric_parts = []
                for m_name, m_data in card["metrics"].items():
                    val_str = f"{m_data['value']} {m_data['unit']}" if m_data["value"] is not None else "sin lectura"
                    state = "OK" if m_data["in_range"] else "FUERA DE RANGO"
                    metric_parts.append(f"{m_name}: {val_str} ({state})")
                joined = ", ".join(metric_parts) if metric_parts else "sin métricas registradas"
                room_summaries.append(f"{card['code']}: {joined}")
            return AgentReply(
                content="Telemetría vigente: " + " | ".join(room_summaries) + ".",
                intent="TELEMETRY_STATUS",
                references=refs,
            )

        # 6. Access history
        if any(
            kw in norm
            for kw in ("acceso", "entrada", "salida", "rechazo", "denegado", "tarjeta", "rfid", "evento", "historial")
        ) and not is_conceptual_question:
            ev_query = select(AccessEvent).order_by(desc(AccessEvent.occurred_at), desc(AccessEvent.id)).limit(5)
            if room_ids:
                ev_query = ev_query.where(AccessEvent.cleanroom_id.in_(room_ids))
            events = db.scalars(ev_query).all()
            if not events:
                return AgentReply(
                    content="No hay eventos de acceso registrados recientemente en estas salas.",
                    intent="ACCESS_HISTORY",
                    references=refs,
                )
            room_map = {r.id: r.code for r in scoped_rooms}
            ev_txt = [
                f"{room_map.get(ev.cleanroom_id, f'SALA-{ev.cleanroom_id}')} {ev.direction} -> {ev.result}"
                + (f" ({ev.denial_reason})" if ev.denial_reason else "")
                for ev in events[:4]
            ]
            return AgentReply(
                content=(
                    f"Histórico de accesos ({summary['total_events']} totales, {summary['denied']} denegados). "
                    f"Últimos eventos: " + " | ".join(ev_txt)
                ),
                intent="ACCESS_HISTORY",
                references=refs,
            )

        # 7. Autonomous decisions
        if any(kw in norm for kw in ("decision", "bitacora", "regla", "rn-", "autonom")) and not is_conceptual_question:
            dec_query = (
                select(AgentDecisionLog)
                .order_by(desc(AgentDecisionLog.created_at), desc(AgentDecisionLog.id))
                .limit(5)
            )
            if room_ids:
                dec_query = dec_query.where(AgentDecisionLog.cleanroom_id.in_(room_ids))
            decisions = db.scalars(dec_query).all()
            if not decisions:
                return AgentReply(
                    content="Aún no hay decisiones autónomas registradas en la bitácora del agente.",
                    intent="DECISIONS_SUMMARY",
                    references=refs,
                )
            dec_txt = [f"[{d.rule_code}/{d.decision_type}] {d.summary}" for d in decisions[:4]]
            return AgentReply(
                content="Decisiones recientes del agente: " + " | ".join(dec_txt),
                intent="DECISIONS_SUMMARY",
                references=refs,
            )

        # 8. CleanSpace project knowledge, hardware, analytics, ESP-Claw & routes
        if any(
            kw in norm
            for kw in (
                "proyecto",
                "cleanspace",
                "arquitectura",
                "stack",
                "tecnologia",
                "frontend",
                "backend",
                "fastapi",
                "nextjs",
                "base de datos",
                "esp32",
                "esp-claw",
                "espclaw",
                "webim",
                "bluetooth",
                "dht11",
                "pir",
                "servo",
                "pin",
                "pines",
                "buzzer",
                "led",
                "mfrc522",
                "analitica",
                "etl",
                "isolation",
                "kmeans",
                "k-means",
                "correlacion",
                "ecbd",
                "rol",
                "roles",
                "ruta",
                "rutas",
                "que puedes hacer",
                "como funciona",
                "que es",
                "explica",
                "ayuda",
                "modulos",
                "funciones",
                "capacidades",
            )
        ):
            return self._handle_project_query(db, norm, summary, refs, user)

        # 9. General operational summary
        decisions_count = (
            db.scalar(
                select(func.count(AgentDecisionLog.id)).where(
                    AgentDecisionLog.cleanroom_id.in_(room_ids) if room_ids else True
                )
            )
            or 0
        )
        return AgentReply(
            content=(
                f"Resumen operativo de {len(summary['rooms'])} salas: "
                f"ocupación total {summary['current_occupancy']} personas, "
                f"{summary['active_alerts']} alertas activas, "
                f"{summary['total_events']} eventos de acceso ({summary['denied']} denegados) "
                f"y {decisions_count} decisiones registradas. "
                "Puedes preguntarme cualquier cosa sobre el proyecto CleanSpace, reconocimiento facial, "
                "ocupación, telemetría, alertas, accesos o pedir bloquear/restablecer una sala."
            ),
            intent="GENERAL_SUMMARY",
            references=refs,
        )


class WatsonxAgentProvider(AgentProvider):
    """LLM-backed CleanSpace assistant using IBM watsonx.ai grounded in live scoped DB context."""

    def __init__(self, use_llm: bool | None = None) -> None:
        self.fallback = DeterministicAgentProvider()
        self.use_llm = use_llm
        self._logger = logging.getLogger(__name__)

    def _should_use_llm(self) -> bool:
        settings = get_settings()
        if not settings.ibm_cloud_apikey.strip() or not settings.watsonx_project_id.strip():
            return False
        if self.use_llm is not None:
            return self.use_llm
        return not bool(os.getenv("PYTEST_CURRENT_TEST"))

    def _build_scoped_context(
        self,
        db: Session,
        user: User,
        cleanroom_id: int | None,
    ) -> dict[str, Any]:
        scoped_rooms = accessible_rooms(db, user)
        if cleanroom_id is not None:
            scoped_rooms = [r for r in scoped_rooms if r.id == cleanroom_id] or scoped_rooms
        room_ids = [r.id for r in scoped_rooms]
        room_map = {r.id: r.code for r in scoped_rooms}

        summary = get_supervisor_summary(db, user)
        rooms_data = [
            {
                "code": card["code"],
                "name": card["name"],
                "iso_class": card["iso_class"],
                "occupancy": f"{card['current_occupancy']}/{card['capacity']}",
                "occupants": [occ["full_name"] for occ in card["occupants"]],
                "metrics": card["metrics"],
            }
            for card in summary["rooms"]
            if not room_ids or card["id"] in room_ids
        ]

        alerts_q = select(Alert).where(Alert.status == "ACTIVE").order_by(desc(Alert.created_at), desc(Alert.id)).limit(8)
        if room_ids:
            alerts_q = alerts_q.where(Alert.cleanroom_id.in_(room_ids))
        active_alerts = [
            {
                "room": room_map.get(a.cleanroom_id, f"SALA-{a.cleanroom_id}"),
                "type": a.type,
                "severity": a.severity,
                "message": a.message,
                "created_at": as_utc(a.created_at).isoformat(),
            }
            for a in db.scalars(alerts_q).all()
        ]

        events_q = select(AccessEvent).order_by(desc(AccessEvent.occurred_at), desc(AccessEvent.id)).limit(8)
        if room_ids:
            events_q = events_q.where(AccessEvent.cleanroom_id.in_(room_ids))
        recent_events = [
            {
                "room": room_map.get(ev.cleanroom_id, f"SALA-{ev.cleanroom_id}"),
                "door_id": ev.door_id,
                "type": ev.event_type,
                "direction": ev.direction,
                "result": ev.result,
                "person": ev.person_name,
                "denial_reason": ev.denial_reason,
            }
            for ev in db.scalars(events_q).all()
        ]

        devices_q = select(Device).order_by(Device.id.asc())
        if room_ids:
            devices_q = devices_q.where(Device.cleanroom_id.in_(room_ids))
        devices = [
            {"code": d.code, "type": d.type, "status": d.status, "room": room_map.get(d.cleanroom_id)}
            for d in db.scalars(devices_q).all()
        ]

        facial = build_facial_summary(db, user=user)
        return {
            "user_roles": [r.code for r in user.roles],
            "kpis": {
                "visible_rooms": len(rooms_data),
                "current_occupancy": summary["current_occupancy"],
                "total_events": summary["total_events"],
                "denied_events": summary["denied"],
                "active_alerts": summary["active_alerts"],
            },
            "rooms": rooms_data,
            "active_alerts": active_alerts,
            "recent_access_events": recent_events,
            "devices": devices,
            "facial_recognition": {
                "enrolled": f"{facial['enrolled_employees_count']}/{facial['total_active_employees']}",
                "total_profiles": facial["total_profiles"],
                "full_face_profiles": facial["full_face_profiles"],
                "masked_profiles": facial["masked_profiles"],
                "enrolled_employees": [
                    {"id": e["id"], "name": e["name"], "full": e["full_face_profiles"], "masked": e["masked_profiles"]}
                    for e in facial["enrolled_employees"][:10]
                ],
                "missing_employees": [
                    {"id": e["id"], "name": e["name"], "enroll_path": e["enroll_path"]}
                    for e in facial["missing_employees"][:10]
                ],
                "recent_facial_events": facial["recent_facial_events"][:5],
            },
            "project_sections": PROJECT_SECTIONS,
        }

    def generate_reply(
        self,
        db: Session,
        user: User,
        message: str,
        cleanroom_id: int | None = None,
        history: list[AgentMessage] | None = None,
    ) -> AgentReply:
        fallback_reply = self.fallback.generate_reply(
            db=db,
            user=user,
            message=message,
            cleanroom_id=cleanroom_id,
            history=history,
        )
        if fallback_reply.pending_command is not None or fallback_reply.intent == "FACIAL_SIMULATION":
            return fallback_reply
        if not self._should_use_llm():
            return fallback_reply

        try:
            from app.services.watsonx_service import call_watsonx_chat

            context = self._build_scoped_context(db, user, cleanroom_id)
            system_prompt = (
                "Eres el Agente IA operativo de CleanSpace (gestión de cuartos limpios ISO, telemetría IoT, "
                "acceso RFID/esclusas y reconocimiento facial YuNet+SFace).\n"
                "Reglas estrictas:\n"
                "1. Responde SIEMPRE en español, de forma directa, natural, precisa y orientada a responder exactamente lo que preguntó el usuario.\n"
                "2. Basa TODOS tus datos en vivo (ocupación, métricas, alertas, eventos, empleados, biometría) EXCLUSIVAMENTE en el contexto JSON proporcionado abajo. Nunca inventes lecturas ni nombres.\n"
                "3. Si el usuario pide crear administradores/usuarios o dar/asignar acceso a un empleado desde el chat, aclara que por seguridad no puedes crear cuentas ni permisos permanentes directamente y indica de inmediato las rutas exactas: /admin/personas (cuentas/roles/empleados), /admin/permisos (puertas RFID) y /admin/reconocimiento-facial (biometría), además de que puedes preparar comandos puntuales como 'bloquear <SALA>' o 'normal <SALA>'.\n"
                "4. Si el usuario pide 'algo que no esté notando' o diagnóstico/anomalías, analiza únicamente los datos reales del JSON: métricas fuera de rango o sin lectura, tasa de rechazos, alertas activas sin atender, empleados sin registro facial o si masked_profiles=0 (sin perfiles con cubrebocas/EPP). No inventes recomendaciones genéricas fuera del JSON.\n"
                "5. Si el usuario pregunta cómo ejecutar una acción física (bloquear, normal, alarma, leer sensores), indícale que puede pedir explícitamente 'bloquear <SALA>' o 'normal <SALA>' para generar la confirmación.\n"
                "6. Sé claro, concreto y completo (máximo 5-6 viñetas cortas; no dejes frases a medias).\n\n"
                f"CONTEXTO EN VIVO (JSON):\n{json.dumps(context, ensure_ascii=False)}"
            )

            messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
            if history:
                for msg in history[-6:]:
                    role = "assistant" if msg.sender == "AGENT" else "user"
                    if msg.content and msg.content.strip():
                        messages.append({"role": role, "content": msg.content.strip()})
            messages.append({"role": "user", "content": message.strip()})

            resp = call_watsonx_chat(
                {
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 750,
                }
            )
            choices = resp.get("choices") or []
            text = ""
            if choices and isinstance(choices[0], dict):
                text = str((choices[0].get("message") or {}).get("content") or "").strip()
            if text:
                return AgentReply(
                    content=text,
                    intent=fallback_reply.intent,
                    references=fallback_reply.references,
                    pending_command=None,
                )
        except Exception as exc:
            self._logger.warning("WatsonxAgentProvider fallback triggered: %s", exc)

        return fallback_reply


default_agent_provider = WatsonxAgentProvider()


def serialize_decision(item: AgentDecisionLog, room_codes: dict[int, str]) -> dict[str, Any]:
    try:
        details = json.loads(item.details_json or "{}")
    except json.JSONDecodeError:
        details = {}
    return {
        "id": item.id,
        "cleanroom_id": item.cleanroom_id,
        "cleanroom_code": room_codes.get(item.cleanroom_id) if item.cleanroom_id else None,
        "device_id": item.device_id,
        "user_id": item.user_id,
        "rule_code": item.rule_code,
        "decision_type": item.decision_type,
        "severity": item.severity,
        "summary": item.summary,
        "details": details,
        "created_at": as_utc(item.created_at).isoformat(),
    }


def serialize_message(msg: AgentMessage) -> dict[str, Any]:
    try:
        references = json.loads(msg.references_json or "[]")
    except json.JSONDecodeError:
        references = []
    pending_command = None
    if msg.pending_command_json:
        try:
            pending_command = json.loads(msg.pending_command_json)
        except json.JSONDecodeError:
            pending_command = None
    return {
        "id": msg.id,
        "conversation_id": msg.conversation_id,
        "sender": msg.sender,
        "content": msg.content,
        "intent": msg.intent,
        "references": references,
        "pending_command": pending_command,
        "confirmation_status": msg.confirmation_status,
        "created_at": as_utc(msg.created_at).isoformat(),
    }


def serialize_report(report: AgentReport) -> dict[str, Any]:
    try:
        data = json.loads(report.data_json or "{}")
    except json.JSONDecodeError:
        data = {}
    return {
        "id": report.id,
        "created_by": report.created_by,
        "cleanroom_id": report.cleanroom_id,
        "title": report.title,
        "report_type": report.report_type,
        "summary_text": report.summary_text,
        "data": data,
        "created_at": as_utc(report.created_at).isoformat(),
    }


def build_operational_report(
    db: Session,
    user: User,
    cleanroom_id: int | None = None,
    title: str | None = None,
    report_type: str = "OPERATIONAL_SUMMARY",
) -> AgentReport:
    if cleanroom_id is not None:
        ensure_room_access(user, cleanroom_id)

    summary = get_supervisor_summary(db, user)
    rooms_data = (
        [r for r in summary["rooms"] if r["id"] == cleanroom_id]
        if cleanroom_id is not None
        else summary["rooms"]
    )
    target_ids = [r["id"] for r in rooms_data]

    dec_query = (
        select(AgentDecisionLog)
        .order_by(desc(AgentDecisionLog.created_at), desc(AgentDecisionLog.id))
        .limit(20)
    )
    if target_ids:
        dec_query = dec_query.where(AgentDecisionLog.cleanroom_id.in_(target_ids))
    decisions = db.scalars(dec_query).all()
    room_codes = {r["id"]: r["code"] for r in summary["rooms"]}

    alert_query = (
        select(Alert).order_by(desc(Alert.created_at), desc(Alert.id)).limit(20)
    )
    if target_ids:
        alert_query = alert_query.where(Alert.cleanroom_id.in_(target_ids))
    alerts = db.scalars(alert_query).all()

    scope_label = rooms_data[0]["code"] if cleanroom_id and rooms_data else "Todas las salas"
    report_title = title or f"Reporte Operativo CleanSpace - {scope_label}"
    occ_total = sum(r["current_occupancy"] for r in rooms_data)
    active_alerts_count = sum(1 for a in alerts if a.status == "ACTIVE")

    summary_text = (
        f"Alcance: {scope_label}. "
        f"Salas evaluadas: {len(rooms_data)}. "
        f"Ocupación actual: {occ_total} personas. "
        f"Eventos totales: {summary['total_events']} (entradas: {summary['entries']}, "
        f"salidas: {summary['exits']}, denegados: {summary['denied']}). "
        f"Alertas activas: {active_alerts_count}. "
        f"Decisiones del agente incluidas: {len(decisions)}."
    )

    payload = {
        "generated_at": utcnow().isoformat(),
        "scope": scope_label,
        "kpis": {
            "total_events": summary["total_events"],
            "entries": summary["entries"],
            "exits": summary["exits"],
            "denied": summary["denied"],
            "current_occupancy": occ_total,
            "active_alerts": active_alerts_count,
        },
        "rooms": rooms_data,
        "recent_decisions": [serialize_decision(d, room_codes) for d in decisions],
        "recent_alerts": [
            {
                "id": a.id,
                "cleanroom_id": a.cleanroom_id,
                "type": a.type,
                "severity": a.severity,
                "status": a.status,
                "message": a.message,
                "created_at": as_utc(a.created_at).isoformat(),
            }
            for a in alerts
        ],
    }

    report = AgentReport(
        created_by=user.id,
        cleanroom_id=cleanroom_id,
        title=report_title,
        report_type=report_type,
        summary_text=summary_text,
        data_json=json.dumps(payload, default=str),
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


def render_report_markdown(report: AgentReport) -> str:
    data = json.loads(report.data_json or "{}")
    kpis = data.get("kpis", {})
    lines = [
        f"# {report.title}",
        "",
        f"- **Fecha de generación:** {as_utc(report.created_at).isoformat()}",
        f"- **Tipo:** {report.report_type}",
        f"- **Resumen:** {report.summary_text}",
        "",
        "## Indicadores Clave",
        "",
        f"- Eventos totales: {kpis.get('total_events', 0)}",
        f"- Entradas: {kpis.get('entries', 0)}",
        f"- Salidas: {kpis.get('exits', 0)}",
        f"- Accesos denegados: {kpis.get('denied', 0)}",
        f"- Ocupación actual: {kpis.get('current_occupancy', 0)}",
        f"- Alertas activas: {kpis.get('active_alerts', 0)}",
        "",
        "## Estado de Salas Limpias",
        "",
    ]
    for room in data.get("rooms", []):
        lines.append(
            f"### {room['code']} - {room['name']} ({room['iso_class']})"
        )
        lines.append(
            f"- Ocupación: {room['current_occupancy']} / {room['capacity']} | Dispositivo: {room.get('device_code') or 'N/A'}"
        )
        for metric_name, m in room.get("metrics", {}).items():
            lines.append(
                f"- {metric_name}: {m.get('value')} {m.get('unit')} (rango {m.get('min_value')} a {m.get('max_value')}, en rango: {m.get('in_range')})"
            )
        lines.append("")

    lines.append("## Decisiones Recientes del Agente")
    lines.append("")
    for d in data.get("recent_decisions", []):
        lines.append(
            f"- [{d['created_at']}] **{d['rule_code']}** ({d['decision_type']}): {d['summary']}"
        )
    return "\n".join(lines)


def render_report_csv(report: AgentReport) -> str:
    data = json.loads(report.data_json or "{}")
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["section", "room_code", "key", "value", "status_or_unit", "timestamp"])
    for k, v in data.get("kpis", {}).items():
        writer.writerow(["kpi", "GLOBAL", k, v, "", data.get("generated_at", "")])
    for room in data.get("rooms", []):
        writer.writerow(
            [
                "room_occupancy",
                room["code"],
                "occupancy",
                f"{room['current_occupancy']}/{room['capacity']}",
                room["iso_class"],
                data.get("generated_at", ""),
            ]
        )
        for metric_name, m in room.get("metrics", {}).items():
            writer.writerow(
                [
                    "room_metric",
                    room["code"],
                    metric_name,
                    m.get("value"),
                    f"{m.get('unit')} (in_range={m.get('in_range')})",
                    data.get("generated_at", ""),
                ]
            )
    for d in data.get("recent_decisions", []):
        writer.writerow(
            [
                "agent_decision",
                d.get("cleanroom_code") or "GLOBAL",
                d.get("rule_code"),
                d.get("summary"),
                d.get("decision_type"),
                d.get("created_at"),
            ]
        )
    return buf.getvalue()
