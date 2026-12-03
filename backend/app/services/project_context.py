import unicodedata
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.dependencies import accessible_room_ids
from app.models import (
    AccessEvent,
    Alert,
    Cleanroom,
    Device,
    DoorPermission,
    Employee,
    EmployeeBiometric,
    RfidTag,
    User,
)
from app.services.ecbd import as_utc, compute_room_occupancy


def normalize_text(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower().strip()


PROJECT_SECTIONS: dict[str, str] = {
    "overview": (
        "CleanSpace es una plataforma web e IoT para control de acceso, seguridad biométrica y "
        "supervisión ambiental de cuartos limpios (ISO 5 / ISO 7). Integra un frontend en Next.js 16 + "
        "React 19 + TypeScript, una API REST/SSE en FastAPI + SQLAlchemy, hardware ESP32 por puente "
        "Bluetooth y soporte opcional para agente edge ESP-Claw."
    ),
    "facial": (
        "Reconocimiento facial (backend/app/core/face_biometrics.py y facial_access.py): "
        "usa YuNet (face_detection_yunet.onnx) para detectar rostros y landmarks, y SFace "
        "(face_recognition_sface.onnx) para extraer embeddings de 128 dimensiones. Incluye mejora "
        "automática en baja luz (Gamma adaptativo + CLAHE en LAB + filtro bilateral cuando la luminancia < 75), "
        "detección de cubrebocas/cofia en HSV y modo dual: rostro completo (umbral coseno 0.42) y "
        "periocular/zona ocular para personal con EPP (umbral coseno 0.48). Rutas UI: "
        "/admin/reconocimiento-facial (registro y verificación) y /supervisor/reconocimiento-facial (verificación)."
    ),
    "hardware": (
        "Hardware IoT ESP32 (proyecto.ino + backend/scripts/bluetooth_bridge.py): "
        "se comunica vía Bluetooth 'CleanSpace-ESP32' (115200 baud) enviando telemetría y eventos a /api/v1/iot/*. "
        "Pines: RFID MFRC522 (SDA 5, SCK 18, MOSI 23, MISO 19, RST 22), DHT11 temp/humedad (pin 4), "
        "PIR movimiento/merodeo >15s (pin 34), botón de salida (pin 21), servo de esclusa (pin 13), "
        "LEDs Verde/Rojo/Ámbar (26/27/14) y buzzer (33)."
    ),
    "analytics": (
        "Analítica y ML (ECBD): ETL reproducible (POST /api/v1/analitica/etl/ejecutar) sobre lecturas y "
        "accesos con tablas analytics_runs y prepared_analytics_records; detección de anomalías con "
        "Isolation Forest (contamination=0.1 y estabilidad Jaccard en 3 semillas); K-Means para patrones "
        "horarios de acceso (/analitica/patrones-acceso); y correlación de Pearson ocupación vs PM2.5 (/analitica/correlacion)."
    ),
    "roles": (
        "Roles y rutas: ADMINISTRADOR (/admin/dashboard, /admin/cuartos, /admin/dispositivos, "
        "/admin/personas, /admin/permisos, /admin/reconocimiento-facial, /admin/monitoreo/parametros, /admin/analisis) "
        "y SUPERVISOR (/supervisor/dashboard, /supervisor/accesos, /supervisor/personas, "
        "/supervisor/reconocimiento-facial, /supervisor/monitoreo, /supervisor/avisos, /supervisor/analisis). "
        "El lector público de esclusa opera en /acceso y /acceso/[cuartoId]. Reglas autónomas: RN-10 (bloqueo tras 3 "
        "rechazos consecutivos), RN-11 (alerta por telemetría fuera de rango) y AGENT-CMD (confirmación humana)."
    ),
    "esp_claw": (
        "Agente ESP-Claw (configurado vía ESP_CLAW_BASE_URL): dispositivo edge integrado con CleanSpace mediante "
        "memoria contextual (/memory/identity.md, soul.md, user.md, MEMORY.md), skills (/skills/cleanspace_*) "
        "y endpoints puente en /api/v1/agente/esp-claw/* para consultar estado en vivo, apoyar en reconocimiento "
        "facial y ejecutar acciones sobre salas y esclusas."
    ),
}


def _is_biometric_masked(bio: EmployeeBiometric) -> bool:
    notes_lower = (bio.notes or "").lower()
    return (
        bio.sample_type in ("masked_cleanroom", "eyes_only")
        or "máscara" in notes_lower
        or "mascara" in notes_lower
        or "cubrebocas" in notes_lower
        or "mascara=true" in notes_lower
    )


def build_facial_summary(
    db: Session,
    user: User | None = None,
    employee_query: str | None = None,
) -> dict[str, Any]:
    """Builds live facial biometrics coverage and recent facial access activity."""
    room_scope = accessible_room_ids(user) if user is not None else None

    emp_stmt = select(Employee).where(Employee.isActive.is_(True)).order_by(Employee.id.asc())
    if room_scope is not None:
        if not room_scope:
            employees: list[Employee] = []
        else:
            employees = list(
                db.scalars(emp_stmt.where(Employee.cleanroom_id.in_(room_scope))).all()
            )
    else:
        employees = list(db.scalars(emp_stmt).all())

    emp_ids = [emp.id for emp in employees]
    bios: list[EmployeeBiometric] = []
    if emp_ids:
        bios = list(
            db.scalars(
                select(EmployeeBiometric).where(
                    EmployeeBiometric.is_active.is_(True),
                    EmployeeBiometric.employee_id.in_(emp_ids),
                )
            ).all()
        )

    counts_by_emp: dict[int, dict[str, int]] = {}
    for bio in bios:
        entry = counts_by_emp.setdefault(bio.employee_id, {"total": 0, "full_face": 0, "masked": 0})
        entry["total"] += 1
        if _is_biometric_masked(bio):
            entry["masked"] += 1
        else:
            entry["full_face"] += 1

    tags_by_emp: dict[int, list[str]] = {}
    if emp_ids:
        tags = db.scalars(
            select(RfidTag).where(RfidTag.employee_id.in_(emp_ids), RfidTag.isActive.is_(True))
        ).all()
        for tag in tags:
            if tag.employee_id is not None:
                tags_by_emp.setdefault(tag.employee_id, []).append(tag.uid)

    all_tag_uids = [uid for uids in tags_by_emp.values() for uid in uids]
    doors_by_uid: dict[str, list[str]] = {}
    if all_tag_uids:
        perms = db.scalars(
            select(DoorPermission).where(
                DoorPermission.rfid_uid.in_(all_tag_uids),
                DoorPermission.is_active.is_(True),
            )
        ).all()
        for perm in perms:
            doors_by_uid.setdefault(perm.rfid_uid, []).append(perm.door_id)

    enrolled_employees: list[dict[str, Any]] = []
    missing_employees: list[dict[str, Any]] = []
    for emp in employees:
        full_name = f"{emp.firstName} {emp.lastName}".strip()
        stats = counts_by_emp.get(emp.id)
        emp_doors = sorted(
            {door for uid in tags_by_emp.get(emp.id, []) for door in doors_by_uid.get(uid, [])}
        )
        base_info = {
            "id": emp.id,
            "name": full_name,
            "department": emp.department,
            "cleanroom_id": emp.cleanroom_id,
            "doors": emp_doors,
            "enroll_path": f"/admin/reconocimiento-facial?employeeId={emp.id}",
        }
        if stats:
            enrolled_employees.append(
                {
                    **base_info,
                    "total_profiles": stats["total"],
                    "full_face_profiles": stats["full_face"],
                    "masked_profiles": stats["masked"],
                }
            )
        else:
            missing_employees.append(base_info)

    matched_employees: list[dict[str, Any]] = []
    if employee_query:
        norm_q = normalize_text(employee_query)
        for item in enrolled_employees:
            if normalize_text(item["name"]) in norm_q or norm_q in normalize_text(item["name"]):
                matched_employees.append({**item, "enrolled": True})
        for item in missing_employees:
            if normalize_text(item["name"]) in norm_q or norm_q in normalize_text(item["name"]):
                matched_employees.append({**item, "enrolled": False})

    ev_stmt = (
        select(AccessEvent)
        .where(AccessEvent.event_type == "FACIAL")
        .order_by(desc(AccessEvent.occurred_at), desc(AccessEvent.id))
        .limit(8)
    )
    if room_scope is not None:
        ev_stmt = ev_stmt.where(AccessEvent.cleanroom_id.in_(room_scope)) if room_scope else ev_stmt.where(False)
    facial_events = db.scalars(ev_stmt).all()

    return {
        "total_active_employees": len(employees),
        "enrolled_employees_count": len(enrolled_employees),
        "missing_employees_count": len(missing_employees),
        "total_profiles": len(bios),
        "full_face_profiles": sum(c["full_face"] for c in counts_by_emp.values()),
        "masked_profiles": sum(c["masked"] for c in counts_by_emp.values()),
        "enrolled_employees": enrolled_employees,
        "missing_employees": missing_employees,
        "matched_employees": matched_employees,
        "recent_facial_events": [
            {
                "id": ev.id,
                "person_name": ev.person_name or "Desconocido",
                "door_id": ev.door_id,
                "cleanroom_id": ev.cleanroom_id,
                "result": ev.result,
                "denial_reason": ev.denial_reason,
                "occurred_at": as_utc(ev.occurred_at).isoformat(),
            }
            for ev in facial_events
        ],
    }


def build_esp_claw_context(db: Session) -> dict[str, Any]:
    """Builds a compact live snapshot of CleanSpace for ESP-Claw HTTP tool calls."""
    rooms = list(db.scalars(select(Cleanroom).order_by(Cleanroom.id.asc())).all())
    devices = list(db.scalars(select(Device).order_by(Device.id.asc())).all())
    room_summaries: list[dict[str, Any]] = []
    for room in rooms:
        inside = compute_room_occupancy(db, room.id)
        room_devices = [d.code for d in devices if d.cleanroom_id == room.id]
        room_summaries.append(
            {
                "id": room.id,
                "code": room.code,
                "name": room.name,
                "iso_class": room.iso_class,
                "capacity": room.capacity,
                "current_occupancy": len(inside),
                "occupants": [
                    getattr(ev, "person_name", None) or getattr(ev, "rfid_uid", "Personal")
                    for ev in inside.values()
                ],
                "devices": room_devices,
            }
        )

    active_alerts = db.scalars(
        select(Alert)
        .where(Alert.status == "ACTIVE")
        .order_by(desc(Alert.created_at), desc(Alert.id))
        .limit(10)
    ).all()
    recent_events = db.scalars(
        select(AccessEvent)
        .order_by(desc(AccessEvent.occurred_at), desc(AccessEvent.id))
        .limit(10)
    ).all()

    facial = build_facial_summary(db, user=None)
    return {
        "project": {
            "name": "CleanSpace",
            "sections": PROJECT_SECTIONS,
        },
        "rooms": room_summaries,
        "devices": [
            {
                "id": d.id,
                "code": d.code,
                "type": d.type,
                "serial_number": d.serial_number,
                "status": d.status,
                "cleanroom_id": d.cleanroom_id,
            }
            for d in devices
        ],
        "active_alerts": [
            {
                "id": a.id,
                "cleanroom_id": a.cleanroom_id,
                "type": a.type,
                "severity": a.severity,
                "message": a.message,
                "created_at": as_utc(a.created_at).isoformat(),
            }
            for a in active_alerts
        ],
        "recent_access_events": [
            {
                "id": ev.id,
                "cleanroom_id": ev.cleanroom_id,
                "door_id": ev.door_id,
                "event_type": ev.event_type,
                "direction": ev.direction,
                "result": ev.result,
                "person_name": ev.person_name,
                "denial_reason": ev.denial_reason,
                "occurred_at": as_utc(ev.occurred_at).isoformat(),
            }
            for ev in recent_events
        ],
        "facial_recognition": facial,
    }
