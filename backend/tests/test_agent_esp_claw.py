import os
from unittest.mock import MagicMock, patch

os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-123456")
os.environ.setdefault("RFID_HMAC_KEY", "test-rfid-key-123456")
os.environ.setdefault("INITIAL_ADMIN_PASSWORD", "Admin_123456!")
os.environ.setdefault("DATABASE_URL", "sqlite:///./test.db")
os.environ.setdefault("CLEANSPACE_ADMIN_KEY", "test-admin-api-key-123456")
os.environ.setdefault("CLEANSPACE_DEVICE_KEY", "test-device-api-key-123456")

from fastapi.testclient import TestClient

from app.core.config import get_settings

get_settings.cache_clear()

from app.db.database import SessionLocal
from app.main import app
from app.models import Employee
from tests.test_api import _setup_supervisor_fixture


def _ensure_test_employee() -> int:
    db = SessionLocal()
    try:
        emp = db.query(Employee).filter(Employee.isActive.is_(True)).first()
        if not emp:
            emp = Employee(
                firstName="Lucia",
                lastName="Ramirez",
                department="ISO 5",
                isActive=True,
            )
            db.add(emp)
            db.commit()
            db.refresh(emp)
        return emp.id
    finally:
        db.close()


def test_agent_project_and_facial_assistance_chat():
    fx = _setup_supervisor_fixture()
    _ensure_test_employee()
    client = TestClient(app)

    proj_resp = client.post(
        "/api/v1/agente/chat",
        headers=fx["admin_headers"],
        json={"message": "Explícame cómo funciona el proyecto CleanSpace y el hardware ESP32"},
    )
    assert proj_resp.status_code == 200
    proj_msg = proj_resp.json()["agent_message"]
    assert proj_msg["intent"] == "PROJECT_INFO"
    assert "CleanSpace" in proj_msg["content"]
    assert "ESP32" in proj_msg["content"]

    facial_help = client.post(
        "/api/v1/agente/chat",
        headers=fx["admin_headers"],
        json={"message": "¿Cómo funciona el reconocimiento facial con YuNet y cubrebocas?"},
    )
    assert facial_help.status_code == 200
    assert facial_help.json()["agent_message"]["intent"] == "FACIAL_HELP"
    assert "YuNet" in facial_help.json()["agent_message"]["content"]
    assert "SFace" in facial_help.json()["agent_message"]["content"]

    facial_status = client.post(
        "/api/v1/agente/chat",
        headers=fx["admin_headers"],
        json={"message": "¿Cuál es el estado del reconocimiento facial y quién falta de registro?"},
    )
    assert facial_status.status_code == 200
    assert facial_status.json()["agent_message"]["intent"] == "FACIAL_STATUS"
    assert "empleados activos enrolados" in facial_status.json()["agent_message"]["content"]

    facial_sim = client.post(
        "/api/v1/agente/chat",
        headers=fx["admin_headers"],
        json={"message": "Simular acceso facial en entrada-principal", "cleanroom_id": fx["room_id"]},
    )
    assert facial_sim.status_code == 200
    assert facial_sim.json()["agent_message"]["intent"] == "FACIAL_SIMULATION"
    assert "Simulación de reconocimiento facial ejecutada" in facial_sim.json()["agent_message"]["content"]


def test_esp_claw_bridge_endpoints_with_device_key():
    fx = _setup_supervisor_fixture()
    emp_id = _ensure_test_employee()
    client = TestClient(app)
    dev_key_headers = {"x-device-key": os.environ["CLEANSPACE_DEVICE_KEY"]}

    ctx_resp = client.get("/api/v1/agente/esp-claw/contexto", headers=dev_key_headers)
    assert ctx_resp.status_code == 200
    ctx = ctx_resp.json()
    assert ctx["project"]["name"] == "CleanSpace"
    assert isinstance(ctx["rooms"], list)
    assert "facial_recognition" in ctx

    query_resp = client.post(
        "/api/v1/agente/esp-claw/consultar",
        headers=dev_key_headers,
        json={"query": "¿Cómo funciona la analítica Isolation Forest y K-Means en CleanSpace?"},
    )
    assert query_resp.status_code == 200
    assert query_resp.json()["ok"] is True
    assert query_resp.json()["intent"] == "PROJECT_INFO"
    assert "Isolation Forest" in query_resp.json()["answer"]

    cmd_resp = client.post(
        "/api/v1/agente/esp-claw/consultar",
        headers=dev_key_headers,
        json={"command": "leer_ahora", "cleanroom_id": fx["room_id"]},
    )
    assert cmd_resp.status_code == 200
    assert cmd_resp.json()["intent"] == "COMMAND_EXECUTED"
    assert cmd_resp.json()["command"] == "leer_ahora"

    facial_guide = client.post(
        "/api/v1/agente/esp-claw/facial",
        headers=dev_key_headers,
        json={"action": "enroll_guide", "employee_id": emp_id},
    )
    assert facial_guide.status_code == 200
    assert facial_guide.json()["action"] == "enroll_guide"
    assert len(facial_guide.json()["steps"]) >= 4

    facial_sim = client.post(
        "/api/v1/agente/esp-claw/facial",
        headers=dev_key_headers,
        json={"action": "simulate", "mode": "deny", "door_id": fx["room_code"]},
    )
    assert facial_sim.status_code == 200
    assert facial_sim.json()["authorized"] is False
    assert facial_sim.json()["reason"] == "unknown_face"


def test_esp_claw_status_and_sync_mocked(monkeypatch):
    monkeypatch.setenv("ESP_CLAW_BASE_URL", "http://192.168.0.19")
    get_settings.cache_clear()
    fx = _setup_supervisor_fixture()
    client = TestClient(app)

    def _mock_resp(payload, status_code=200):
        resp = MagicMock()
        resp.status_code = status_code
        resp.is_success = 200 <= status_code < 300
        resp.json.return_value = payload
        resp.raise_for_status.return_value = None
        return resp

    mock_http = MagicMock()
    mock_http.__enter__.return_value = mock_http
    mock_http.get.side_effect = [
        # First call: /estado
        _mock_resp({"ip": "192.168.0.19", "wifi_connected": True}),
        _mock_resp({"entries": [{"name": "cleanspace_project"}, {"name": "cleanspace_facial"}, {"name": "cleanspace_control"}]}),
        _mock_resp({"llm_model": "claude-sonnet-4-6", "llm_base_url": "https://api.anthropic.com/v1", "llm_visible_cap_groups": "cap_lua,cap_http_request"}),
        _mock_resp({"items": [{"session": "s1"}]}),
        _mock_resp({"messages": [{"role": "assistant", "text": "HTTP 400: Your credit balance is too low"}]}),
        # Second call: /sincronizar
        _mock_resp({"items": [{"group_id": "cap_lua", "default_llm_visible": True}, {"group_id": "cap_http_request", "default_llm_visible": False}]}),
        _mock_resp({"llm_visible_cap_groups": "", "search_http_allowlist": "*"}),
    ]
    mock_http.post.return_value = _mock_resp({"ok": True})

    with patch("app.services.esp_claw_service.httpx.Client", return_value=mock_http):
        status_resp = client.get("/api/v1/agente/esp-claw/estado", headers=fx["admin_headers"])
        assert status_resp.status_code == 200
        st = status_resp.json()
        assert st["online"] is True
        assert st["synced"] is True
        assert "credit balance is too low" in st["llm_warning"]

        sync_resp = client.post("/api/v1/agente/esp-claw/sincronizar", headers=fx["admin_headers"])
        assert sync_resp.status_code == 200
        sy = sync_resp.json()
        assert sy["ok"] is True
        assert sy["capabilities_updated"] is True
        assert "/skills/cleanspace_facial/skill.md" in sy["uploaded_files"]
        assert "/memory/MEMORY.md" in sy["uploaded_files"]
    get_settings.cache_clear()


def test_esp_claw_watsonx_llm_bridge_mocked(monkeypatch):
    import json
    from app.services.watsonx_service import (
        build_watsonx_payload,
        invalidate_iam_token,
        normalize_watsonx_response,
    )

    monkeypatch.setenv("IBM_CLOUD_APIKEY", "test-ibm-apikey-123456")
    monkeypatch.setenv("WATSONX_PROJECT_ID", "proj-1234")
    monkeypatch.setenv("WATSONX_MODEL_ID", "ibm/granite-4-h-small")
    monkeypatch.setenv("WATSONX_URL", "https://us-south.ml.cloud.ibm.com")
    get_settings.cache_clear()
    invalidate_iam_token("test-ibm-apikey-123456")

    try:
        wx_req = build_watsonx_payload(
            {
                "model": "ibm/granite-4-h-small",
                "messages": [{"role": "user", "content": "Hola"}],
                "max_completion_tokens": 256,
                "stream_options": {"include_usage": True},
            },
            default_model_id="ibm/granite-4-h-small",
            project_id="proj-1234",
        )
        assert wx_req["model_id"] == "ibm/granite-4-h-small"
        assert wx_req["project_id"] == "proj-1234"
        assert wx_req["max_tokens"] == 256
        assert "stream_options" not in wx_req

        normalized = normalize_watsonx_response(
            {
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "http_request",
                                        "arguments": json.dumps('{"method": "GET", "url": "http://localhost:8000/health"}'),
                                    },
                                }
                            ],
                        },
                    }
                ]
            }
        )
        parsed_args = json.loads(normalized["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"])
        assert parsed_args == {"method": "GET", "url": "http://localhost:8000/health"}

        client = TestClient(app)

        unauth = client.post(
            "/api/v1/agente/esp-claw/llm/v1/chat/completions",
            headers={"Authorization": "Bearer wrong-key"},
            json={"messages": [{"role": "user", "content": "Hola"}]},
        )
        assert unauth.status_code == 401

        models_resp = client.get(
            "/api/v1/agente/esp-claw/llm/v1/models",
            headers={"Authorization": "Bearer test-ibm-apikey-123456"},
        )
        assert models_resp.status_code == 200
        assert models_resp.json()["data"][0]["id"] == "ibm/granite-4-h-small"

        iam_resp = MagicMock()
        iam_resp.status_code = 200
        iam_resp.json.return_value = {"access_token": "iam-tok-1", "expires_in": 3600}
        iam_resp.raise_for_status.return_value = None

        chat_resp = MagicMock()
        chat_resp.status_code = 200
        chat_resp.json.return_value = {
            "id": "chatcmpl-1",
            "object": "chat.completion",
            "model": "ibm/granite-4-h-small",
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "tool_calls": [
                            {
                                "id": "call_abc",
                                "type": "function",
                                "function": {
                                    "name": "http_request",
                                    "arguments": json.dumps('{"method":"GET","url":"http://192.168.0.223:8000/health"}'),
                                },
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
        }
        chat_resp.raise_for_status.return_value = None

        stream_cm = MagicMock()
        stream_cm.__enter__.return_value = stream_cm
        stream_cm.status_code = 200
        stream_cm.raise_for_status.return_value = None
        stream_cm.iter_lines.return_value = [
            "id: 1",
            "event: message",
            'data: {"id":"c1","object":"chat.completion.chunk","model":"ibm/granite-4-h-small","choices":[{"index":0,"finish_reason":null,"delta":{"tool_calls":[{"index":0,"id":"call_s1","type":"function","function":{"name":"http_request","arguments":""}}]}}]}',
            'data: {"id":"c1","object":"chat.completion.chunk","model":"ibm/granite-4-h-small","choices":[{"index":0,"finish_reason":null,"delta":{"tool_calls":[{"index":0,"function":{"name":"","arguments":"\\"{\\\\\\"method\\\\\\":\\\\\\"GET\\\\\\"}"}}]}}]}',
            'data: {"id":"c1","object":"chat.completion.chunk","model":"ibm/granite-4-h-small","choices":[{"index":0,"finish_reason":null,"delta":{"tool_calls":[{"index":0,"function":{"name":"","arguments":"\\""}}]}}]}',
            'data: {"id":"c1","object":"chat.completion.chunk","model":"ibm/granite-4-h-small","choices":[{"index":0,"finish_reason":"tool_calls","delta":{"content":""}}]}',
        ]

        mock_http = MagicMock()
        mock_http.__enter__.return_value = mock_http
        mock_http.post.side_effect = [iam_resp, chat_resp]
        mock_http.stream.return_value = stream_cm

        with patch("app.services.watsonx_service.httpx.Client", return_value=mock_http):
            comp_resp = client.post(
                "/api/v1/agente/esp-claw/llm/v1/chat/completions",
                headers={"Authorization": "Bearer test-ibm-apikey-123456"},
                json={"model": "ibm/granite-4-h-small", "messages": [{"role": "user", "content": "Estado"}]},
            )
            assert comp_resp.status_code == 200
            comp_body = comp_resp.json()
            args_str = comp_body["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"]
            assert json.loads(args_str) == {"method": "GET", "url": "http://192.168.0.223:8000/health"}

            stream_resp = client.post(
                "/api/v1/agente/esp-claw/llm/v1/chat/completions",
                headers={"Authorization": f"Bearer {os.environ['CLEANSPACE_DEVICE_KEY']}"},
                json={"model": "ibm/granite-4-h-small", "stream": True, "messages": [{"role": "user", "content": "Estado"}]},
            )
            assert stream_resp.status_code == 200
            sse_text = stream_resp.text
            assert "data: [DONE]" in sse_text
            first_sse_line = [ln for ln in sse_text.splitlines() if ln.startswith("data: {")][0]
            first_chunk = json.loads(first_sse_line[6:])
            stream_args = first_chunk["choices"][0]["delta"]["tool_calls"][0]["function"]["arguments"]
            assert json.loads(stream_args) == {"method": "GET"}
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
        invalidate_iam_token("test-ibm-apikey-123456")


def test_improved_local_agent_intents_and_watsonx_provider(monkeypatch):
    from app.models import User
    from app.services.agent_service import WatsonxAgentProvider

    fx = _setup_supervisor_fixture()
    _ensure_test_employee()
    client = TestClient(app)

    insights = client.post(
        "/api/v1/agente/chat",
        headers=fx["sup_headers"],
        json={"message": "dime algo que no este notando en el cuarto limpio", "cleanroom_id": fx["room_id"]},
    )
    assert insights.status_code == 200
    assert insights.json()["agent_message"]["intent"] == "INSIGHTS_ANALYSIS"
    assert "Hallazgos" in insights.json()["agent_message"]["content"]

    admin_q = client.post(
        "/api/v1/agente/chat",
        headers=fx["sup_headers"],
        json={"message": "puedes agregar un nuevo administrador>?"},
    )
    assert admin_q.status_code == 200
    assert admin_q.json()["agent_message"]["intent"] == "ADMIN_GUIDANCE"
    assert "/admin/personas" in admin_q.json()["agent_message"]["content"]

    access_q = client.post(
        "/api/v1/agente/chat",
        headers=fx["sup_headers"],
        json={"message": "puedes dar acceso a un empleado?"},
    )
    assert access_q.status_code == 200
    assert access_q.json()["agent_message"]["intent"] == "ACCESS_GUIDANCE"
    assert "/admin/permisos" in access_q.json()["agent_message"]["content"]

    combined_facial = client.post(
        "/api/v1/agente/chat",
        headers=fx["sup_headers"],
        json={"message": "¿Qué empleados faltan de registrar en reconocimiento facial y cómo debo enrolarlos si usan cubrebocas?"},
    )
    assert combined_facial.status_code == 200
    facial_text = combined_facial.json()["agent_message"]["content"]
    assert "Sin registro biométrico" in facial_text
    assert "masked_cleanroom" in facial_text

    env_q = client.post(
        "/api/v1/agente/chat",
        headers=fx["sup_headers"],
        json={"message": "¿Hay anomalías ambientales o lecturas fuera de rango?", "cleanroom_id": fx["room_id"]},
    )
    assert env_q.status_code == 200
    assert env_q.json()["agent_message"]["intent"] == "ALERTS_STATUS"
    assert "ambientales" in env_q.json()["agent_message"]["content"].lower()

    monkeypatch.setenv("IBM_CLOUD_APIKEY", "test-ibm-apikey-123456")
    monkeypatch.setenv("WATSONX_PROJECT_ID", "proj-1234")
    get_settings.cache_clear()
    db = SessionLocal()
    try:
        sup_user = db.query(User).filter(User.email.like("%supervisor%")).first() or db.query(User).first()
        provider = WatsonxAgentProvider(use_llm=True)

        with patch(
            "app.services.watsonx_service.call_watsonx_chat",
            return_value={
                "choices": [
                    {"message": {"role": "assistant", "content": "Respuesta inteligente desde Granite con contexto en vivo."}}
                ]
            },
        ) as mock_wx:
            reply = provider.generate_reply(
                db=db,
                user=sup_user,
                message="dime algo que no este notando en el cuarto limpio",
                cleanroom_id=fx["room_id"],
            )
            assert mock_wx.called
            assert "Granite" in reply.content
            assert reply.intent == "INSIGHTS_ANALYSIS"

            cmd_reply = provider.generate_reply(
                db=db,
                user=sup_user,
                message=f"Bloquear {fx['room_code']}",
                cleanroom_id=fx["room_id"],
            )
            assert cmd_reply.pending_command is not None
            assert cmd_reply.pending_command["command"] == "bloquear"
            assert mock_wx.call_count == 1
    finally:
        db.close()
        monkeypatch.undo()
        get_settings.cache_clear()
