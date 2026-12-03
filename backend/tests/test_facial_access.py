import base64
import json
import os
from unittest.mock import MagicMock, patch

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-123456")
os.environ.setdefault("RFID_HMAC_KEY", "test-rfid-key-123456")
os.environ.setdefault("INITIAL_ADMIN_PASSWORD", "Admin_123456!")
os.environ.setdefault("DATABASE_URL", "sqlite:///./test.db")
os.environ.setdefault("CLEANSPACE_ADMIN_KEY", "test-admin-api-key-123456")
os.environ.setdefault("CLEANSPACE_DEVICE_KEY", "test-device-api-key-123456")

from app.core.face_biometrics import VisionPipeline
from app.db.database import Base, SessionLocal, engine
from app.main import app
from app.models import Cleanroom, Employee, EmployeeBiometric


@pytest.fixture(scope="module")
def setup_database():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    if not db.query(Cleanroom).first():
        db.add(Cleanroom(code="SALA-A", name="Laboratorio principal", location="Edificio A"))
        db.commit()
    emp = db.get(Employee, 101)
    if not emp:
        emp = Employee(
            id=101,
            firstName="Test",
            lastName="Operator",
            department="Cuarto Limpio ISO 5",
            isActive=True,
        )
        db.add(emp)
        db.commit()
    yield db
    db.close()


def _dummy_b64_image(value: int = 180) -> str:
    img = np.full((240, 240, 3), value, dtype=np.uint8)
    _, buffer = cv2.imencode(".jpg", img)
    return base64.b64encode(buffer).decode("utf-8")


def test_vision_pipeline_low_light_enhancement():
    pipeline = VisionPipeline.get_instance()
    dark_frame = np.full((100, 100, 3), 15, dtype=np.uint8)
    enhanced, active, original_l = pipeline.enhance_low_light(dark_frame)

    assert active is True
    assert original_l < 30.0
    assert np.mean(enhanced) > original_l * 2


def test_facial_verify_no_face_detected(setup_database):
    client = TestClient(app)
    blank = np.zeros((200, 200, 3), dtype=np.uint8)
    _, buffer = cv2.imencode(".jpg", blank)
    b64_blank = base64.b64encode(buffer).decode("utf-8")

    resp = client.post(
        "/api/v1/facial/verify",
        json={"image_base64": b64_blank, "door_id": "entrada-principal"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["authorized"] is False
    assert data["reason"] == "no_face_detected"


def test_facial_enroll_and_verify_full_and_masked(setup_database):
    client = TestClient(app)
    dummy_face = np.array([[50, 50, 100, 100, 80, 90, 120, 90, 100, 110, 85, 130, 115, 130, 0.98]], dtype=np.float32)
    vec_full = [1.0 if i == 0 else 0.0 for i in range(128)]
    vec_peri = [1.0 if i == 1 else 0.0 for i in range(128)]
    vec_stranger = [1.0 if i == 2 else 0.0 for i in range(128)]

    fake_pipeline = MagicMock()
    fake_pipeline.cosine_similarity = VisionPipeline.cosine_similarity
    fake_pipeline.detect_faces_with_frame.return_value = (dummy_face, True, 20.0, np.full((240, 240, 3), 120, dtype=np.uint8))
    fake_pipeline.extract_features.return_value = {
        "bbox": (50, 50, 100, 100),
        "confidence": 0.98,
        "landmarks": {},
        "is_masked": False,
        "full_face_vector": vec_full,
        "periocular_vector": vec_peri,
    }

    with patch("app.api.v1.facial_access.VisionPipeline.get_instance", return_value=fake_pipeline):
        enroll_resp = client.post(
            "/api/v1/facial/enroll",
            json={"employee_id": 101, "image_base64": _dummy_b64_image(), "sample_type": "full_face"},
        )
        assert enroll_resp.status_code == 201
        enroll_data = enroll_resp.json()
        bio_id = enroll_data["biometric_id"]
        assert enroll_data["is_masked"] is False

        # Verify summary and list endpoints
        summary_resp = client.get("/api/v1/facial/biometrics")
        assert summary_resp.status_code == 200
        assert summary_resp.json()["total_profiles"] >= 1

        list_resp = client.get("/api/v1/facial/biometrics/101")
        assert list_resp.status_code == 200
        assert any(item["id"] == bio_id for item in list_resp.json())

        # Verify masked candidate using periocular match against enrolled periocular vector
        fake_pipeline.extract_features.return_value = {
            "bbox": (50, 50, 100, 100),
            "confidence": 0.97,
            "landmarks": {},
            "is_masked": True,
            "full_face_vector": vec_stranger,
            "periocular_vector": vec_peri,
        }
        verify_masked = client.post(
            "/api/v1/facial/verify",
            json={"image_base64": _dummy_b64_image(), "door_id": "SALA-A"},
        )
        assert verify_masked.status_code == 200
        v_data = verify_masked.json()
        assert v_data["authorized"] is True
        assert v_data["employee_id"] == 101
        assert v_data["match_mode"] == "PERIOCULAR_EYES"
        assert v_data["is_masked"] is True
        assert v_data["low_light_enhanced"] is True

        # Verify unknown face is denied
        fake_pipeline.extract_features.return_value = {
            "bbox": (50, 50, 100, 100),
            "confidence": 0.97,
            "landmarks": {},
            "is_masked": False,
            "full_face_vector": vec_stranger,
            "periocular_vector": vec_stranger,
        }
        verify_unknown = client.post(
            "/api/v1/facial/verify",
            json={"image_base64": _dummy_b64_image(), "door_id": "SALA-A"},
        )
        assert verify_unknown.status_code == 200
        assert verify_unknown.json()["authorized"] is False
        assert verify_unknown.json()["reason"] == "unknown_face"

        del_resp = client.delete(f"/api/v1/facial/biometrics/{bio_id}")
        assert del_resp.status_code == 204


def test_supervisor_room_scoping_and_user_creation(setup_database):
    from datetime import timedelta
    from uuid import uuid4
    from app.core.security import create_token, hash_password
    from app.models import Role, User

    db = SessionLocal()
    try:
        sup_role = db.query(Role).filter(Role.code == "SUPERVISOR").first()
        if not sup_role:
            sup_role = Role(code="SUPERVISOR", name="Supervisor")
            db.add(sup_role)
        op_role = db.query(Role).filter(Role.code == "PERSONAL_AUTORIZADO").first()
        if not op_role:
            op_role = Role(code="PERSONAL_AUTORIZADO", name="Personal autorizado")
            db.add(op_role)
        admin_role = db.query(Role).filter(Role.code == "ADMINISTRADOR").first()
        if not admin_role:
            admin_role = Role(code="ADMINISTRADOR", name="Administrador")
            db.add(admin_role)
        db.commit()

        suffix = uuid4().hex[:6]
        room_a = Cleanroom(code=f"SUP-A-{suffix}", name="Cuarto Asignado A", location="Piso 1")
        room_b = Cleanroom(code=f"SUP-B-{suffix}", name="Cuarto Ajeno B", location="Piso 2")
        db.add_all([room_a, room_b])
        db.flush()

        sup = User(
            email=f"sup-scope-{suffix}@cleanspace.com",
            password_hash=hash_password("Supervisor_123!"),
            full_name="Supervisor Scope",
        )
        sup.roles = [sup_role]
        sup.assigned_cleanrooms = [room_a]
        db.add(sup)

        emp_b = Employee(
            firstName="Ajeno",
            lastName="Uno",
            department="Externo",
            cleanroom_id=room_b.id,
            isActive=True,
        )
        db.add(emp_b)
        db.commit()
        db.refresh(room_a)
        db.refresh(room_b)
        db.refresh(sup)
        db.refresh(emp_b)

        sup_headers = {
            "Authorization": f"Bearer {create_token(str(sup.id), 'access', timedelta(minutes=30), ['SUPERVISOR'])}"
        }
        room_a_id, room_a_code = room_a.id, room_a.code
        room_b_id, emp_b_id = room_b.id, emp_b.id
    finally:
        db.close()

    client = TestClient(app)

    # 1. Supervisor sees only assigned room
    rooms_resp = client.get("/api/v1/cuartos", headers=sup_headers)
    assert rooms_resp.status_code == 200
    assert [r["id"] for r in rooms_resp.json()] == [room_a_id]

    # 2. Supervisor cannot create ADMINISTRADOR
    bad_role_resp = client.post(
        "/api/v1/personas",
        headers=sup_headers,
        json={
            "email": f"adm-try-{suffix}@cleanspace.com",
            "password": "Password_123456!",
            "full_name": "Intento Admin",
            "role_codes": ["ADMINISTRADOR"],
            "cleanroom_ids": [room_a_id],
        },
    )
    assert bad_role_resp.status_code == 403

    # 3. Supervisor cannot assign cleanroom outside scope
    bad_room_resp = client.post(
        "/api/v1/personas",
        headers=sup_headers,
        json={
            "email": f"op-try-{suffix}@cleanspace.com",
            "password": "Password_123456!",
            "full_name": "Intento Sala B",
            "role_codes": ["PERSONAL_AUTORIZADO"],
            "cleanroom_ids": [room_b_id],
        },
    )
    assert bad_room_resp.status_code == 403

    # 4. Supervisor CAN create PERSONAL_AUTORIZADO with sync_employee + RFID in assigned room
    uid = f"SUP{suffix[:6].upper()}"
    ok_op_resp = client.post(
        "/api/v1/personas",
        headers=sup_headers,
        json={
            "email": f"nuevo-op-{suffix}@cleanspace.com",
            "password": "Password_123456!",
            "full_name": "Lucia Torres",
            "role_codes": ["PERSONAL_AUTORIZADO"],
            "cleanroom_ids": [room_a_id],
            "department": "Microbiología",
            "sync_employee": True,
            "rfid_uid": uid,
            "card_label": "Credencial A",
        },
    )
    assert ok_op_resp.status_code == 201
    created_op = ok_op_resp.json()
    assert created_op["employee_id"] is not None
    created_emp_id = created_op["employee_id"]

    # 5. Supervisor CAN create another SUPERVISOR in assigned room
    ok_sup_resp = client.post(
        "/api/v1/personas",
        headers=sup_headers,
        json={
            "email": f"nuevo-sup-{suffix}@cleanspace.com",
            "password": "Password_123456!",
            "full_name": "Marco Diaz",
            "role_codes": ["SUPERVISOR"],
            "cleanroom_ids": [room_a_id],
        },
    )
    assert ok_sup_resp.status_code == 201
    assert ok_sup_resp.json()["assigned_cleanroom_ids"] == [room_a_id]

    # 6. Supervisor employee list only contains room A employees, not room B
    emps_resp = client.get("/api/v1/employees/", headers=sup_headers)
    assert emps_resp.status_code == 200
    emp_ids = {item["id"] for item in emps_resp.json()}
    assert created_emp_id in emp_ids
    assert emp_b_id not in emp_ids

    # 7. Supervisor can enroll face for created_emp_id, but gets 403 for emp_b_id
    dummy_face = np.array([[50, 50, 100, 100, 80, 90, 120, 90, 100, 110, 85, 130, 115, 130, 0.98]], dtype=np.float32)
    vec = [1.0 if i == 0 else 0.0 for i in range(128)]
    fake_pipeline = MagicMock()
    fake_pipeline.cosine_similarity = VisionPipeline.cosine_similarity
    fake_pipeline.detect_faces_with_frame.return_value = (dummy_face, False, 120.0, np.full((240, 240, 3), 120, dtype=np.uint8))
    fake_pipeline.extract_features.return_value = {
        "bbox": (50, 50, 100, 100),
        "confidence": 0.98,
        "landmarks": {},
        "is_masked": False,
        "full_face_vector": vec,
        "periocular_vector": vec,
    }
    with patch("app.api.v1.facial_access.VisionPipeline.get_instance", return_value=fake_pipeline):
        enroll_ok = client.post(
            "/api/v1/facial/enroll",
            headers=sup_headers,
            json={"employee_id": created_emp_id, "image_base64": _dummy_b64_image(), "sample_type": "full_face"},
        )
        assert enroll_ok.status_code == 201

        enroll_forbidden = client.post(
            "/api/v1/facial/enroll",
            headers=sup_headers,
            json={"employee_id": emp_b_id, "image_base64": _dummy_b64_image(), "sample_type": "full_face"},
        )
        assert enroll_forbidden.status_code == 403

    # 8. Supervisor door permissions check
    perms_resp = client.get("/api/v1/permissions/", headers=sup_headers)
    assert perms_resp.status_code == 200
    assert any(p["door_id"] == room_a_code and p["employee_id"] == created_emp_id for p in perms_resp.json())
