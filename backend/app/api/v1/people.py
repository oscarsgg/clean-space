from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import accessible_room_ids, output, require, user_out
from app.core.rfid import normalize_rfid_uid
from app.core.security import hash_password, hash_rfid
from app.db.database import get_db
from app.models import AccessPermission, Cleanroom, DoorPermission, Employee, RfidCard, RfidTag, Role, User
from app.schemas.people import PersonIn, PersonUpdate


router = APIRouter(tags=["People"])


def _is_admin(user: User) -> bool:
    return "ADMINISTRADOR" in {role.code for role in user.roles}


def _resolve_target_rooms(db: Session, caller: User, requested_ids: list[int] | None) -> list[Cleanroom]:
    is_admin = _is_admin(caller)
    if is_admin:
        if requested_ids is None:
            return []
        rooms = list(db.scalars(select(Cleanroom).where(Cleanroom.id.in_(requested_ids))).all()) if requested_ids else []
        if len(rooms) != len(set(requested_ids)):
            raise HTTPException(400, "Uno o más cuartos limpios no existen")
        return rooms

    allowed_ids = set(accessible_room_ids(caller) or [])
    if not allowed_ids:
        raise HTTPException(403, "No tienes cuartos limpios asignados")
    target_ids = requested_ids if requested_ids is not None else list(allowed_ids)
    if not target_ids:
        raise HTTPException(400, "Debes seleccionar al menos un cuarto limpio asignado")
    if not set(target_ids).issubset(allowed_ids):
        raise HTTPException(403, "No tienes permiso para asignar cuartos fuera de tu alcance")
    return list(db.scalars(select(Cleanroom).where(Cleanroom.id.in_(target_ids))).all())


def _supervisor_can_manage_user(db: Session, caller: User, target: User) -> bool:
    if any(role.code == "ADMINISTRADOR" for role in target.roles):
        return False
    allowed_ids = set(accessible_room_ids(caller) or [])
    if not allowed_ids:
        return False
    if {room.id for room in target.assigned_cleanrooms} & allowed_ids:
        return True
    has_perm = db.scalar(
        select(AccessPermission.id).where(
            AccessPermission.user_id == target.id,
            AccessPermission.cleanroom_id.in_(allowed_ids),
        )
    )
    return has_perm is not None


@router.get("/roles")
def roles(db: Session = Depends(get_db), user=Depends(require("ADMINISTRADOR", "SUPERVISOR"))):
    items = db.scalars(select(Role)).all()
    if not _is_admin(user):
        items = [role for role in items if role.code in {"SUPERVISOR", "PERSONAL_AUTORIZADO"}]
    return output(items)


@router.get("/personas")
def people(
    page: int = 1,
    size: int = Query(50, le=100),
    status_filter: str | None = None,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    if page < 1:
        raise HTTPException(400, "page debe ser mayor que cero")
    query = select(User)
    if status_filter:
        query = query.where(User.status == status_filter)
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if not room_ids:
            return []
        perm_users = select(AccessPermission.user_id).where(AccessPermission.cleanroom_id.in_(room_ids))
        query = query.where(
            ~User.roles.any(Role.code == "ADMINISTRADOR"),
            (User.id.in_(perm_users) | User.assigned_cleanrooms.any(Cleanroom.id.in_(room_ids))),
        )
    query = query.offset((page - 1) * size).limit(size)
    return [user_out(item) for item in db.scalars(query).all()]


@router.post("/personas", status_code=201)
def create_person(
    data: PersonIn,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    if db.scalar(select(User).where(User.email == data.email.lower())):
        raise HTTPException(409, "El correo ya existe")

    is_admin = _is_admin(user)
    if not is_admin:
        if any(code not in {"SUPERVISOR", "PERSONAL_AUTORIZADO"} for code in data.role_codes):
            raise HTTPException(403, "Los supervisores solo pueden registrar personal autorizado o supervisores")

    roles = list(db.scalars(select(Role).where(Role.code.in_(data.role_codes))).all())
    if len(roles) != len(set(data.role_codes)):
        raise HTTPException(400, "Uno o más roles no existen")

    target_rooms = _resolve_target_rooms(db, user, data.cleanroom_ids)

    item = User(
        email=data.email.lower(),
        password_hash=hash_password(data.password),
        full_name=data.full_name,
        roles=roles,
    )
    if "SUPERVISOR" in data.role_codes and target_rooms:
        item.assigned_cleanrooms = target_rooms

    created_employee: Employee | None = None
    try:
        db.add(item)
        db.flush()
        if "PERSONAL_AUTORIZADO" in data.role_codes and target_rooms:
            for room in target_rooms:
                db.add(AccessPermission(user_id=item.id, cleanroom_id=room.id, enabled=True))
        if data.sync_employee:
            parts = [part for part in data.full_name.strip().split() if part]
            first_name = parts[0] if parts else data.full_name.strip()
            last_name = " ".join(parts[1:]) if len(parts) > 1 else "Personal"
            default_dept = "Supervisión" if "SUPERVISOR" in data.role_codes else "Operaciones"
            created_employee = Employee(
                firstName=first_name[:100],
                lastName=last_name[:100],
                department=(data.department or default_dept).strip()[:100],
                cleanroom_id=target_rooms[0].id if target_rooms else None,
                isActive=True,
            )
            db.add(created_employee)
            db.flush()

        if data.rfid_uid:
            uid_hash = hash_rfid(data.rfid_uid)
            if db.scalar(select(RfidCard).where(RfidCard.uid_hash == uid_hash)):
                raise HTTPException(409, "La tarjeta RFID ya está asignada")
            db.add(RfidCard(user_id=item.id, uid_hash=uid_hash, label=data.card_label))
            if created_employee is not None:
                norm_uid = normalize_rfid_uid(data.rfid_uid)
                if norm_uid:
                    tag = db.get(RfidTag, norm_uid)
                    if tag is None:
                        db.add(RfidTag(uid=norm_uid, employee_id=created_employee.id, isActive=True))
                    else:
                        tag.employee_id = created_employee.id
                        tag.isActive = True
                    db.flush()
                    door_codes = {room.code for room in target_rooms}
                    if any(room.id == 1 for room in target_rooms):
                        door_codes.add("entrada-principal")
                    for door_code in door_codes:
                        existing_perm = db.scalar(
                            select(DoorPermission).where(
                                DoorPermission.rfid_uid == norm_uid,
                                DoorPermission.door_id == door_code,
                            )
                        )
                        if existing_perm is None:
                            db.add(DoorPermission(rfid_uid=norm_uid, door_id=door_code, is_active=True))
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(item)
    result = user_out(item)
    if created_employee is not None:
        result["employee_id"] = created_employee.id
    return result


@router.put("/personas/{id}")
@router.patch("/personas/{id}")
def update_person(
    id: int,
    data: PersonUpdate,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    item = db.get(User, id)
    if not item:
        raise HTTPException(404, "Persona no encontrada")
    is_admin = _is_admin(user)
    if not is_admin and not _supervisor_can_manage_user(db, user, item):
        raise HTTPException(403, "No tienes permiso para administrar esta cuenta")
    if data.full_name is not None:
        item.full_name = data.full_name
    if data.status is not None:
        item.status = data.status
    if data.role_codes is not None:
        if not is_admin and any(code not in {"SUPERVISOR", "PERSONAL_AUTORIZADO"} for code in data.role_codes):
            raise HTTPException(403, "Los supervisores no pueden asignar rol de administrador")
        roles = list(db.scalars(select(Role).where(Role.code.in_(data.role_codes))).all())
        if len(roles) != len(set(data.role_codes)):
            raise HTTPException(400, "Uno o más roles no existen")
        item.roles = roles
    if data.cleanroom_ids is not None:
        item.assigned_cleanrooms = _resolve_target_rooms(db, user, data.cleanroom_ids)
    db.commit()
    db.refresh(item)
    return user_out(item)


@router.delete("/personas/{id}", status_code=204)
def delete_person(
    id: int,
    db: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    item = db.get(User, id)
    if not item:
        raise HTTPException(404, "Persona no encontrada")
    if not _is_admin(user) and not _supervisor_can_manage_user(db, user, item):
        raise HTTPException(403, "No tienes permiso para desactivar esta cuenta")
    item.status = "INACTIVE"
    db.commit()
