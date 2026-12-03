from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import accessible_room_ids, ensure_room_access, output, require
from app.core.security import hash_rfid
from app.db.database import get_db
from app.models import AccessPermission, Cleanroom, RfidCard, User
from app.schemas.access import PermissionIn, PermissionUpdate
from app.schemas.devices import CardIn, CardUpdate


router = APIRouter(tags=["Access"])


def _supervisor_can_access_user(db: Session, caller: User, target_user_id: int) -> bool:
    if "ADMINISTRADOR" in {r.code for r in caller.roles}:
        return True
    room_ids = accessible_room_ids(caller)
    if not room_ids:
        return False
    target = db.get(User, target_user_id)
    if not target or any(r.code == "ADMINISTRADOR" for r in target.roles):
        return False
    if {room.id for room in target.assigned_cleanrooms} & set(room_ids):
        return True
    has_perm = db.scalar(
        select(AccessPermission.id).where(
            AccessPermission.user_id == target_user_id,
            AccessPermission.cleanroom_id.in_(room_ids),
        )
    )
    return has_perm is not None


@router.get("/tarjetas")
def cards(db: Session = Depends(get_db), user=Depends(require("ADMINISTRADOR", "SUPERVISOR"))):
    query = select(RfidCard)
    room_ids = accessible_room_ids(user)
    if room_ids is not None:
        if not room_ids:
            return []
        perm_users = select(AccessPermission.user_id).where(AccessPermission.cleanroom_id.in_(room_ids))
        allowed_users = select(User.id).where(
            User.id.in_(perm_users) | User.assigned_cleanrooms.any(Cleanroom.id.in_(room_ids))
        )
        query = query.where(RfidCard.user_id.in_(allowed_users))
    return output(db.scalars(query).all())


@router.post("/personas/{id}/tarjetas", status_code=201)
def add_card(
    id: int,
    data: CardIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    if id != data.user_id or not db.get(User, id):
        raise HTTPException(400, "Persona inválida")
    if not _supervisor_can_access_user(db, user, id):
        raise HTTPException(403, "No tienes permiso para asignar tarjeta a esta persona")
    item = RfidCard(
        user_id=id,
        uid_hash=hash_rfid(data.uid),
        label=data.label,
        expires_at=data.expires_at,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return output(item)


@router.patch("/tarjetas/{id}")
def update_card(
    id: int,
    data: CardUpdate,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    item = db.get(RfidCard, id)
    if not item:
        raise HTTPException(404, "Tarjeta no encontrada")
    if not _supervisor_can_access_user(db, user, item.user_id):
        raise HTTPException(403, "No tienes permiso para modificar esta tarjeta")
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(item, key, value)
    db.commit()
    return output(item)


@router.get("/permisos")
def permissions(db: Session = Depends(get_db), user=Depends(require("ADMINISTRADOR", "SUPERVISOR"))):
    query = select(AccessPermission)
    room_ids = accessible_room_ids(user)
    if room_ids is not None:
        query = query.where(AccessPermission.cleanroom_id.in_(room_ids)) if room_ids else query.where(False)
    return output(db.scalars(query).all())


@router.post("/permisos", status_code=201)
def create_permission(
    data: PermissionIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    if not db.get(User, data.user_id) or not db.get(Cleanroom, data.cleanroom_id):
        raise HTTPException(400, "Persona o cuarto inválido")
    ensure_room_access(user, data.cleanroom_id)
    existing = db.scalar(
        select(AccessPermission).where(
            AccessPermission.user_id == data.user_id,
            AccessPermission.cleanroom_id == data.cleanroom_id,
        )
    )
    if existing:
        raise HTTPException(409, "Esta persona ya tiene un permiso para ese cuarto. Edita su vigencia en la lista de permisos.")
    item = AccessPermission(**data.model_dump())
    db.add(item)
    db.commit()
    db.refresh(item)
    return output(item)


@router.patch("/permisos/{id}")
def update_permission(
    id: int,
    data: PermissionUpdate,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    item = db.get(AccessPermission, id)
    if not item:
        raise HTTPException(404, "Permiso no encontrado")
    ensure_room_access(user, item.cleanroom_id)
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(item, key, value)
    db.commit()
    return output(item)