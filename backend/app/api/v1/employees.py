from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import accessible_room_ids, require, require_admin_or_jwt
from app.db.database import get_db
from app.models.cleanroom import Cleanroom
from app.models.employee import Employee
from app.schemas.employee import EmployeeCreate, EmployeeRead, EmployeeUpdate


router = APIRouter(
    prefix="/employees",
    tags=["Employees"],
    dependencies=[Depends(require_admin_or_jwt)],
)


def _is_admin(user) -> bool:
    return "ADMINISTRADOR" in {role.code for role in user.roles}


@router.post("/", response_model=EmployeeRead, status_code=status.HTTP_201_CREATED)
def create_employee(
    employee_data: EmployeeCreate,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    payload = employee_data.model_dump()
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if not room_ids:
            raise HTTPException(status_code=403, detail="No tienes cuartos limpios asignados para registrar personal")
        if payload.get("cleanroom_id") is None:
            payload["cleanroom_id"] = room_ids[0]
        elif payload["cleanroom_id"] not in room_ids:
            raise HTTPException(status_code=403, detail="No tienes acceso al cuarto limpio seleccionado")
    if payload.get("cleanroom_id") is not None and not session.get(Cleanroom, payload["cleanroom_id"]):
        raise HTTPException(status_code=400, detail="Cuarto limpio no encontrado")

    employee = Employee(**payload)
    session.add(employee)
    session.commit()
    session.refresh(employee)
    return employee


@router.get("/", response_model=list[EmployeeRead])
def get_employees(
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    query = select(Employee)
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if not room_ids:
            return []
        query = query.where(Employee.cleanroom_id.in_(room_ids))
    return session.scalars(query).all()


@router.get("/{employee_id}", response_model=EmployeeRead)
def get_employee(
    employee_id: int,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    employee = session.get(Employee, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if employee.cleanroom_id not in room_ids:
            raise HTTPException(status_code=403, detail="No tienes acceso a este trabajador")
    return employee


@router.put("/{employee_id}", response_model=EmployeeRead)
def update_employee(
    employee_id: int,
    employee_data: EmployeeUpdate,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    employee = session.get(Employee, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    updates = employee_data.model_dump(exclude_unset=True)
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if employee.cleanroom_id not in room_ids:
            raise HTTPException(status_code=403, detail="No tienes acceso a este trabajador")
        if "cleanroom_id" in updates and updates["cleanroom_id"] not in room_ids:
            raise HTTPException(status_code=403, detail="No puedes mover personal a un cuarto fuera de tu asignación")
    if updates.get("cleanroom_id") is not None and not session.get(Cleanroom, updates["cleanroom_id"]):
        raise HTTPException(status_code=400, detail="Cuarto limpio no encontrado")
    for field, value in updates.items():
        setattr(employee, field, value)
    session.commit()
    session.refresh(employee)
    return employee


@router.delete("/{employee_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_employee(
    employee_id: int,
    session: Session = Depends(get_db),
    user=Depends(require("ADMINISTRADOR", "SUPERVISOR")),
):
    employee = session.get(Employee, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Empleado no encontrado")
    if not _is_admin(user):
        room_ids = accessible_room_ids(user) or []
        if employee.cleanroom_id not in room_ids:
            raise HTTPException(status_code=403, detail="No tienes acceso a este trabajador")
    session.delete(employee)
    session.commit()
