import json
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.api.v1.iot import telemetry
from app.core.dependencies import accessible_room_ids, current_user, ensure_room_access, output, require, utcnow
from app.core.security import create_token
from app.db.database import get_db
from app.models import AccessEvent, Alert, Command, Device, SensorReading, User
from app.schemas.iot import TelemetryBatch
from app.schemas.monitoring import CommandIn, ReadingIn
from app.services.realtime import publish_event


router = APIRouter(tags=["Monitoring"])


@router.get("/comandos")
def commands(db: Session = Depends(get_db), user=Depends(require("ADMINISTRADOR", "SUPERVISOR"))):
    query = select(Command).join(Device, Device.id == Command.device_id)
    room_ids = accessible_room_ids(user)
    if room_ids is not None:
        query = query.where(Device.cleanroom_id.in_(room_ids)) if room_ids else query.where(False)
    query = query.order_by(desc(Command.created_at)).limit(200)
    return output(db.scalars(query).all())


@router.post("/comandos", status_code=201)
def create_command(
    data: CommandIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    device = db.get(Device, data.device_id)
    if not device:
        raise HTTPException(404, "Dispositivo no encontrado")
    ensure_room_access(user, device.cleanroom_id)
    if data.command not in {"alarma", "indicador", "bloquear", "normal", "leer_ahora"}:
        raise HTTPException(422, "Comando no permitido")
    item = Command(device_id=data.device_id, command=data.command, payload_json=json.dumps(data.payload))
    db.add(item)
    db.commit()
    db.refresh(item)
    payload = output(item)
    publish_event("command_created", payload)
    return payload


@router.post("/monitoreo/lecturas", status_code=201)
def add_reading(
    data: ReadingIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    ensure_room_access(user, data.cleanroom_id)
    batch = TelemetryBatch(device_id=data.device_id, readings=[data])
    token = create_token(str(data.device_id), "device", timedelta(minutes=1), ["DEVICE"])
    return telemetry(batch, token, db)


@router.get("/monitoreo/historico")
def readings(
    page: int = 1,
    size: int = Query(200, le=500),
    cleanroom_id: int | None = None,
    metric: str | None = None,
    db: Session = Depends(get_db),
    user=Depends(current_user),
):
    query = (
        select(SensorReading)
        .order_by(desc(SensorReading.recorded_at))
        .offset((page - 1) * size)
        .limit(size)
    )
    if cleanroom_id is not None:
        ensure_room_access(user, cleanroom_id)
        query = query.where(SensorReading.cleanroom_id == cleanroom_id)
    else:
        room_ids = accessible_room_ids(user)
        if room_ids is not None:
            query = query.where(SensorReading.cleanroom_id.in_(room_ids)) if room_ids else query.where(False)
    if metric:
        query = query.where(SensorReading.metric == metric)
    return output(db.scalars(query).all())


@router.get("/accesos")
def access_events(
    page: int = 1,
    size: int = Query(100, le=500),
    cleanroom_id: int | None = None,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    query = (
        select(AccessEvent)
        .order_by(desc(AccessEvent.occurred_at))
        .offset((page - 1) * size)
        .limit(size)
    )
    room_ids = accessible_room_ids(user)
    if room_ids is not None:
        query = query.where(AccessEvent.cleanroom_id.in_(room_ids)) if room_ids else query.where(False)
    if cleanroom_id is not None:
        ensure_room_access(user, cleanroom_id)
        query = query.where(AccessEvent.cleanroom_id == cleanroom_id)
    events = db.scalars(query).all()
    missing_user_ids = {ev.user_id for ev in events if not ev.person_name and ev.user_id}
    missing_emp_ids = {
        ev.employee_id
        for ev in events
        if not ev.person_name and not ev.user_id and getattr(ev, "employee_id", None)
    }
    users_by_id = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(missing_user_ids))).all()}
        if missing_user_ids
        else {}
    )
    employees_by_id: dict = {}
    if missing_emp_ids:
        from app.models.employee import Employee

        employees_by_id = {
            e.id: e for e in db.scalars(select(Employee).where(Employee.id.in_(missing_emp_ids))).all()
        }

    results = []
    for ev in events:
        out = output(ev)
        if not out.get("door_id"):
            out["door_id"] = "entrada-principal"
        if not out.get("person_name"):
            if ev.user_id and ev.user_id in users_by_id:
                out["person_name"] = users_by_id[ev.user_id].full_name
            elif getattr(ev, "employee_id", None) and ev.employee_id in employees_by_id:
                emp = employees_by_id[ev.employee_id]
                out["person_name"] = f"{emp.firstName} {emp.lastName}"
            elif getattr(ev, "rfid_uid", None):
                out["person_name"] = f"Tarjeta {ev.rfid_uid}"
        results.append(out)
    return results


@router.get("/avisos")
def alerts(cleanroom_id: int | None = None, db: Session = Depends(get_db), user=Depends(current_user)):
    query = select(Alert).order_by(desc(Alert.created_at)).limit(100)
    room_ids = accessible_room_ids(user)
    if room_ids is not None:
        query = query.where(Alert.cleanroom_id.in_(room_ids)) if room_ids else query.where(False)
    if cleanroom_id is not None:
        ensure_room_access(user, cleanroom_id)
        query = query.where(Alert.cleanroom_id == cleanroom_id)
    return output(db.scalars(query).all())


@router.patch("/avisos/{id}/acknowledge")
def acknowledge(
    id: int,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    item = db.get(Alert, id)
    if not item:
        raise HTTPException(404, "Aviso no encontrado")
    ensure_room_access(user, item.cleanroom_id)
    item.status = "ACKNOWLEDGED"
    item.acknowledged_by = user.id
    item.acknowledged_at = utcnow()
    cmd = None
    if item.device_id:
        cmd = Command(device_id=item.device_id, command="normal", payload_json="{}")
        db.add(cmd)
    db.commit()
    db.refresh(item)
    payload = output(item)
    publish_event("alert_updated", payload)
    if cmd:
        db.refresh(cmd)
        publish_event("command_created", output(cmd))
    return payload
