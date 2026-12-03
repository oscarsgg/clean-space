import os
import sys
from datetime import date
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.db.database import Base, SessionLocal, engine, ensure_schema_updates
from app.models import Cleanroom, DoorPermission, Employee, RfidTag


def seed_employees():
    Base.metadata.create_all(bind=engine)
    ensure_schema_updates(engine)
    db = SessionLocal()
    try:
        sala = db.scalar(select(Cleanroom).where(Cleanroom.code == "SALA-A"))
        if not sala:
            sala = Cleanroom(
                name="Laboratorio Principal",
                code="SALA-A",
                location="Edificio académico",
                capacity=6,
                iso_class="ISO 5",
            )
            db.add(sala)
            db.commit()
            db.refresh(sala)

        sample_employees = [
            {"id": 1, "firstName": "Carlos", "lastName": "Mendez", "department": "Operaciones Cuarto Limpio"},
            {"id": 2, "firstName": "Elena", "lastName": "Silva", "department": "Biotecnología y Calidad"},
            {"id": 3, "firstName": "Roberto", "lastName": "Garza", "department": "Mantenimiento HVAC ISO 5"},
            {"id": 4, "firstName": "Mariana", "lastName": "Torres", "department": "Supervisión Esterilización"},
        ]

        for emp_data in sample_employees:
            emp = db.get(Employee, emp_data["id"])
            if not emp:
                emp = Employee(
                    id=emp_data["id"],
                    firstName=emp_data["firstName"],
                    lastName=emp_data["lastName"],
                    department=emp_data["department"],
                    cleanroom_id=sala.id,
                    isActive=True,
                    created_at=date.today(),
                )
                db.add(emp)
            else:
                emp.firstName = emp_data["firstName"]
                emp.lastName = emp_data["lastName"]
                emp.department = emp_data["department"]
                emp.cleanroom_id = sala.id
                emp.isActive = True

        db.commit()

        for emp_data in sample_employees:
            tag_uid = f"CARD-EMP-{emp_data['id']:03d}"
            tag = db.get(RfidTag, tag_uid)
            if not tag:
                tag = RfidTag(uid=tag_uid, employee_id=emp_data["id"], isActive=True, assigned_date=date.today())
                db.add(tag)
                db.commit()

            for door_id in ("entrada-principal", "cuarto-01", "SALA-A"):
                door_perm = db.scalar(
                    select(DoorPermission).where(
                        DoorPermission.rfid_uid == tag_uid,
                        DoorPermission.door_id == door_id,
                    )
                )
                if not door_perm:
                    db.add(DoorPermission(rfid_uid=tag_uid, door_id=door_id, is_active=True))

        db.commit()
        ensure_schema_updates(engine)
        print("Empleados de cuarto limpio y permisos configurados con éxito.")
    finally:
        db.close()


if __name__ == "__main__":
    seed_employees()
