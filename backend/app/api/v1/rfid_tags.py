from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import accessible_room_ids, require, require_admin_or_jwt
from app.core.rfid import normalize_rfid_uid
from app.db.database import get_db
from app.models.employee import Employee
from app.models.rfid_tag import RfidTag
from app.schemas.rfid_tag import RfidTagCreate, RfidTagRead, RfidTagUpdate


router = APIRouter(
    prefix="/rfid-tags",
    tags=["RFID tags"],
    dependencies=[Depends(require_admin_or_jwt)],
)


def _is_admin(user) -> bool:
    return "ADMINISTRADOR" in {role.code for role in user.roles}


def _ensure_employee_scope(session: Session, user, employee_id: int | None):
    if _is_admin(user):
        return
    room_ids = accessible_room_ids(user) or []
    if employee_id is None:
        raise HTTPException(status_code=403, detail="Los supervisores deben vincular tarjetas a personal de su cuarto")
    emp = session.get(Employee, employee_id)
    if emp is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    if emp.cleanroom_id not in room_ids:
        raise HTTPException(status_code=403, detail="No tienes acceso a este trabajador")


@router.get("/last-scanned")
def get_last_scanned():
    from app.api.v1.device_access import get_last_scanned_card
    return get_last_scanned_card()


@router.post("/", response_model=RfidTagRead, status_code=status.HTTP_201_CREATED)
def create_rfid_tag(
    tag_data: RfidTagCreate,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    uid = normalize_rfid_uid(tag_data.uid)
    if session.get(RfidTag, uid) is not None:
        raise HTTPException(status_code=409, detail="El tag RFID ya existe")
    if tag_data.employee_id is not None and session.get(Employee, tag_data.employee_id) is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    _ensure_employee_scope(session, user, tag_data.employee_id)
    tag_values = tag_data.model_dump(exclude={"uid"})
    tag = RfidTag(uid=uid, **tag_values)
    session.add(tag)
    session.commit()
    session.refresh(tag)
    return tag


@router.get("/", response_model=list[RfidTagRead])
def get_rfid_tags(
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    query = select(RfidTag)
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if not room_ids:
            return []
        query = query.join(Employee, Employee.id == RfidTag.employee_id).where(Employee.cleanroom_id.in_(room_ids))
    return session.scalars(query).all()


@router.get("/{uid}", response_model=RfidTagRead)
def get_rfid_tag(
    uid: str,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    tag = session.get(RfidTag, normalize_rfid_uid(uid))
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag RFID no encontrado")
    if not _is_admin(user):
        _ensure_employee_scope(session, user, tag.employee_id)
    return tag


@router.put("/{uid}", response_model=RfidTagRead)
def update_rfid_tag(
    uid: str,
    tag_data: RfidTagUpdate,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    tag = session.get(RfidTag, normalize_rfid_uid(uid))
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag RFID no encontrado")
    update_data = tag_data.model_dump(exclude_unset=True)
    employee_id = update_data.get("employee_id")
    if employee_id is not None and session.get(Employee, employee_id) is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    if not _is_admin(user):
        _ensure_employee_scope(session, user, employee_id if employee_id is not None else tag.employee_id)
    for field, value in update_data.items():
        setattr(tag, field, value)
    session.commit()
    session.refresh(tag)
    return tag


@router.delete("/{uid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_rfid_tag(
    uid: str,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    tag = session.get(RfidTag, normalize_rfid_uid(uid))
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag RFID no encontrado")
    if not _is_admin(user):
        _ensure_employee_scope(session, user, tag.employee_id)
    session.delete(tag)
    session.commit()
