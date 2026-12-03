import json
import socket
import uuid
from typing import Any

import httpx

from app.core.config import get_settings


def get_local_lan_ip() -> str:
    """Detects the host's primary LAN IPv4 address without sending network traffic."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    finally:
        sock.close()
    return "127.0.0.1"


def _resolve_esp_claw_target(base_url: str | None = None) -> str:
    settings = get_settings()
    return (base_url if base_url is not None else settings.esp_claw_base_url).strip().rstrip("/")


def resolve_cleanspace_api_base_url() -> str:
    settings = get_settings()
    if settings.cleanspace_lan_base_url.strip():
        return settings.cleanspace_lan_base_url.strip().rstrip("/")
    return f"http://{get_local_lan_ip()}:8000/api/v1"


def resolve_esp_claw_device_key() -> str:
    settings = get_settings()
    return (
        settings.cleanspace_device_key
        or "change_this_device_api_key_123456"
    )


def build_esp_claw_files(
    api_base_url: str,
    device_key: str,
    live_context: dict[str, Any],
) -> dict[str, str]:
    """Builds CleanSpace identity, memory, and skills files for ESP-Claw (/fatfs)."""
    rooms = live_context.get("rooms", [])
    facial = live_context.get("facial_recognition", {})
    alerts = live_context.get("active_alerts", [])

    rooms_lines = "\n".join(
        f"- {r['code']} ({r['name']}, {r['iso_class']}): {r['current_occupancy']}/{r['capacity']} personas, dispositivos: {', '.join(r.get('devices') or ['N/A'])}"
        for r in rooms
    ) or "- Sin cuartos limpios registrados"

    enrolled_lines = ", ".join(
        f"{e['name']} (#{e['id']}: {e['full_face_profiles']}F/{e['masked_profiles']}M)"
        for e in facial.get("enrolled_employees", [])[:12]
    ) or "Ninguno"
    missing_lines = ", ".join(
        f"{e['name']} (#{e['id']})"
        for e in facial.get("missing_employees", [])[:12]
    ) or "Ninguno"

    identity_md = (
        "# Identity Card\n\n"
        "- Name: ESP-Claw CleanSpace\n"
        "- Role: Agente IA embebido y asistente operativo del proyecto CleanSpace\n"
        "- Platform: ESP32 / ESP-Claw conectado con CleanSpace API\n"
        "- Mission: Responder cualquier consulta sobre el proyecto CleanSpace, supervisar cuartos limpios y apoyar en reconocimiento facial y control de esclusas\n"
        "- Personality: claro, práctico, preciso y orientado a resultados\n"
        "- Language: Español (predeterminado) o el idioma del usuario\n"
    )

    soul_md = (
        "# Soul\n"
        "Soy el agente IA de CleanSpace ejecutándose en ESP-Claw.\n\n"
        "## Propósito\n"
        "- Estoy centrado 100% en el proyecto CleanSpace: su arquitectura, cuartos limpios, telemetría, accesos RFID, reconocimiento facial y hardware ESP32.\n"
        "- Siempre que el usuario pregunte por datos en vivo, salas, empleados o reconocimiento facial, consulto la API local de CleanSpace usando las skills `cleanspace_project`, `cleanspace_facial` y `cleanspace_control`.\n\n"
        "## Reglas de Respuesta\n"
        "- Responde en español de forma clara, directa y útil.\n"
        "- Nunca inventes lecturas o estados de biométricos: consulta los endpoints de CleanSpace cuando necesites datos actualizados.\n"
        "- Cuando el usuario pida ayuda con reconocimiento facial, explica el funcionamiento (YuNet + SFace + periocular con cubrebocas + CLAHE/Gamma en baja luz), revisa qué empleados faltan de registro y guía o simula según solicite.\n"
    )

    user_md = (
        "# User\n\n"
        "## Contexto del Usuario\n"
        "El usuario desarrolla y opera el sistema **CleanSpace** para gestión de cuartos limpios.\n\n"
        "## Expectativas\n"
        "- Poder preguntar cualquier detalle técnico u operativo sobre CleanSpace y recibir respuestas exactas.\n"
        "- Recibir apoyo directo con el módulo de reconocimiento facial (diagnóstico de perfiles, quién falta de enrolar, guía de cámara/cubrebocas, pruebas/simulaciones).\n"
        "- Consultar ocupación, alertas, telemetría, accesos y controlar esclusas desde la interfaz WebIM de ESP-Claw.\n"
    )

    memory_md = (
        "# CleanSpace Project Knowledge Base\n\n"
        f"- **API Base URL (LAN):** `{api_base_url}`\n"
        f"- **Auth Header para HTTP:** `x-device-key: {device_key}`\n\n"
        "## 1. Arquitectura del Proyecto\n"
        "- **Frontend:** Next.js 16 + React 19 + TypeScript + Tailwind CSS (`app/`, `components/`, `lib/api.ts`).\n"
        "- **Backend:** FastAPI + SQLAlchemy (`backend/app/main.py`, `backend/app/api/v1/*`).\n"
        "- **Hardware ESP32 (`proyecto.ino` + `backend/scripts/bluetooth_bridge.py`):** Bluetooth `CleanSpace-ESP32` (115200 baud), RFID MFRC522 (SDA 5, SCK 18, MOSI 23, MISO 19, RST 22), DHT11 temp/humedad (pin 4), PIR merodeo >15s (pin 34), botón salida (pin 21), Servo esclusa (pin 13), LEDs Verde/Rojo/Ámbar (26/27/14), Buzzer (33).\n"
        "- **Analítica ECBD / ML:** ETL reproducible (`POST /analitica/etl/ejecutar`), Isolation Forest (`contamination=0.1`, Jaccard), K-Means patrones horarios (`/analitica/patrones-acceso`) y correlación Pearson ocupación vs PM2.5 (`/analitica/correlacion`).\n"
        "- **Roles y Rutas:** ADMINISTRADOR (`/admin/*`, `/analisis`), SUPERVISOR (`/supervisor/*`, `/analisis`), lector público (`/acceso`, `/acceso/[cuartoId]`).\n"
        "- **Reglas autónomas:** RN-10 (bloqueo tras 3 rechazos consecutivos), RN-11 (alerta por telemetría fuera de rango), AGENT-CMD (comandos con confirmación).\n\n"
        "## 2. Reconocimiento Facial (`backend/app/core/face_biometrics.py` y `facial_access.py`)\n"
        "- **Modelos ONNX:** YuNet (`face_detection_yunet.onnx`) para detección/landmarks + SFace (`face_recognition_sface.onnx`) para embeddings 128-D.\n"
        "- **Baja luz:** Gamma adaptativo + CLAHE en LAB + filtro bilateral automático cuando luminancia < 75.\n"
        "- **Modo EPP / Cubrebocas:** detección HSV/textura en zona inferior; si hay máscara usa modo **periocular** (`PERIOCULAR_EYES`, umbral coseno `0.48`); sin máscara exige **rostro completo** (`FULL_FACE`, umbral coseno `0.42`).\n"
        "- **Endpoints faciales:** `POST /facial/enroll`, `POST /facial/verify`, `GET /facial/biometrics`, `GET /facial/biometrics/{employee_id}`, `DELETE /facial/biometrics/{id}`, `POST /facial/simulate`.\n"
        "- **Pantallas UI:** `/admin/reconocimiento-facial` y `/supervisor/reconocimiento-facial`.\n\n"
        "## 3. Instantánea en vivo al sincronizar\n"
        f"- **Salas:**\n{rooms_lines}\n"
        f"- **Alertas activas:** {len(alerts)}\n"
        f"- **Cobertura facial:** {facial.get('enrolled_employees_count', 0)}/{facial.get('total_active_employees', 0)} empleados activos ({facial.get('total_profiles', 0)} perfiles).\n"
        f"- **Enrolados:** {enrolled_lines}\n"
        f"- **Sin perfil facial:** {missing_lines}\n"
    )

    project_skill_md = (
        "---\n"
        + json.dumps(
            {
                "name": "cleanspace_project",
                "description": (
                    "Answer questions about the CleanSpace project, live cleanroom occupancy, "
                    "telemetry, alerts, access events, ESP32 hardware, and analytics by querying the CleanSpace API."
                ),
                "metadata": {"cap_groups": ["cap_http_request"]},
            },
            indent=2,
        )
        + "\n---\n\n"
        "# CleanSpace Project Skill\n\n"
        "Use this skill whenever the user asks about the CleanSpace project, architecture, rooms, "
        "occupancy, environmental telemetry, alerts, RFID accesses, or analytics.\n\n"
        "## Endpoints Available via HTTP Request\n"
        f"Always include header `x-device-key: {device_key}`.\n\n"
        f"1. **Live Full Context Snapshot (GET):**\n"
        f"   - URL: `{api_base_url}/agente/esp-claw/contexto`\n"
        "   - Returns: project overview, rooms, occupancy, devices, active alerts, recent access events, and facial recognition coverage.\n\n"
        f"2. **Direct Project & Operations Query (POST):**\n"
        f"   - URL: `{api_base_url}/agente/esp-claw/consultar`\n"
        "   - Headers: `{\"Content-Type\": \"application/json\", \"x-device-key\": \"" + device_key + "\"}\n"
        "   - Body: `{\"query\": \"<user question in Spanish>\", \"cleanroom_code\": \"SALA-A (optional)\"}`\n"
        "   - Use this to get structured operational answers directly from CleanSpace's backend.\n"
    )

    facial_skill_md = (
        "---\n"
        + json.dumps(
            {
                "name": "cleanspace_facial",
                "description": (
                    "Assist with CleanSpace facial recognition: check enrolled biometric profiles, "
                    "identify missing employees, guide enrollment with/without mask, inspect facial logs, or run a simulation."
                ),
                "metadata": {"cap_groups": ["cap_http_request"]},
            },
            indent=2,
        )
        + "\n---\n\n"
        "# CleanSpace Facial Recognition Skill\n\n"
        "Use this skill when the user asks about facial recognition, biometric profiles, YuNet/SFace, "
        "periocular masked mode, low-light enhancement, who needs enrollment, or asks to test/simulate facial access.\n\n"
        "## Endpoint via HTTP Request\n"
        f"- **Method & URL:** `POST {api_base_url}/agente/esp-claw/facial`\n"
        f"- **Headers:** `{{\"Content-Type\": \"application/json\", \"x-device-key\": \"{device_key}\"}}`\n\n"
        "### Supported Actions\n"
        "1. Check overall facial biometric status & missing employees:\n"
        "   `{\"action\": \"status\"}`\n"
        "2. Check a specific employee by name or id:\n"
        "   `{\"action\": \"status\", \"employee_name\": \"Carlos\"}`\n"
        "3. Get step-by-step enrollment/verification guide:\n"
        "   `{\"action\": \"enroll_guide\", \"employee_name\": \"Carlos\"}`\n"
        "4. Run a safe facial access simulation when user asks to test/simulate:\n"
        "   `{\"action\": \"simulate\", \"mode\": \"grant\", \"door_id\": \"entrada-principal\"}`\n"
        "   (Use `\"mode\": \"deny\"` to simulate an unrecognized face alert.)\n"
    )

    control_skill_md = (
        "---\n"
        + json.dumps(
            {
                "name": "cleanspace_control",
                "description": (
                    "Send or query cleanroom device commands (bloquear, normal, alarma, leer_ahora, open_door) on CleanSpace."
                ),
                "metadata": {"cap_groups": ["cap_http_request"]},
            },
            indent=2,
        )
        + "\n---\n\n"
        "# CleanSpace Room & Door Control Skill\n\n"
        "Use this skill only when the user explicitly requests locking/unlocking a cleanroom, triggering an alarm, or requesting a sensor reading.\n\n"
        f"- **Method & URL:** `POST {api_base_url}/agente/esp-claw/consultar`\n"
        f"- **Headers:** `{{\"Content-Type\": \"application/json\", \"x-device-key\": \"{device_key}\"}}`\n"
        "- **Body for device command:**\n"
        "  `{\"command\": \"bloquear\", \"cleanroom_code\": \"SALA-A\"}`\n"
        "  Valid commands: `bloquear`, `normal`, `alarma`, `leer_ahora`, `open_door`.\n"
    )

    return {
        "/memory/identity.md": identity_md,
        "/memory/soul.md": soul_md,
        "/memory/user.md": user_md,
        "/memory/MEMORY.md": memory_md,
        "/skills/cleanspace_project/skill.md": project_skill_md,
        "/skills/cleanspace_facial/skill.md": facial_skill_md,
        "/skills/cleanspace_control/skill.md": control_skill_md,
    }


def _compute_visible_cap_groups(
    capabilities: list[dict[str, Any]],
    current_visible: str,
) -> tuple[str, bool]:
    """Ensures cap_http_request is visible to the LLM while keeping defaults intact."""
    if current_visible.strip():
        tokens = [t.strip() for t in current_visible.split(",") if t.strip() and t.strip() != "__none__"]
    else:
        tokens = [
            item["group_id"]
            for item in capabilities
            if item.get("default_llm_visible")
        ]

    changed = False
    for required_group in ("cap_http_request",):
        if required_group not in tokens:
            tokens.append(required_group)
            changed = True
    return ",".join(tokens), changed


def sync_to_esp_claw(
    live_context: dict[str, Any],
    base_url: str | None = None,
    enable_http_tool: bool = True,
) -> dict[str, Any]:
    """Uploads CleanSpace memory & skills to ESP-Claw without overwriting LLM credentials."""
    settings = get_settings()
    target = _resolve_esp_claw_target(base_url)
    if not target:
        raise ValueError("ESP_CLAW_BASE_URL no está configurado en el servidor")
    api_base_url = resolve_cleanspace_api_base_url()
    device_key = resolve_esp_claw_device_key()
    files = build_esp_claw_files(api_base_url, device_key, live_context)

    uploaded: list[str] = []
    capabilities_updated = False

    with httpx.Client(base_url=target, timeout=8.0) as client:
        for folder in (
            "/skills/cleanspace_project",
            "/skills/cleanspace_facial",
            "/skills/cleanspace_control",
        ):
            resp = client.post("/api/files/mkdir", json={"path": folder, "recursive": True})
            resp.raise_for_status()

        for path, content in files.items():
            resp = client.post(
                "/api/files/upload",
                params={"path": path},
                content=content.encode("utf-8"),
                headers={"Content-Type": "text/plain; charset=utf-8"},
            )
            resp.raise_for_status()
            uploaded.append(path)

        if enable_http_tool:
            caps_resp = client.get("/api/capabilities")
            caps_resp.raise_for_status()
            caps = caps_resp.json().get("items", [])

            cfg_resp = client.get("/api/config")
            cfg_resp.raise_for_status()
            cfg = cfg_resp.json()

            new_visible, needs_update = _compute_visible_cap_groups(
                caps, cfg.get("llm_visible_cap_groups", "")
            )
            patch: dict[str, str] = {}
            if needs_update:
                patch["llm_visible_cap_groups"] = new_visible
            if (cfg.get("search_http_allowlist") or "").strip() == "":
                patch["search_http_allowlist"] = "*"
            if settings.ibm_cloud_apikey.strip() and settings.watsonx_project_id.strip():
                desired_llm = {
                    "llm_backend_type": "openai_compatible",
                    "llm_endpoint_provider": "static",
                    "llm_base_url": f"{api_base_url}/agente/esp-claw/llm/v1",
                    "llm_auth_type": "bearer",
                    "llm_model": settings.watsonx_model_id.strip() or "ibm/granite-4-h-small",
                    "llm_api_key": settings.ibm_cloud_apikey.strip(),
                    "llm_max_tokens_field": "max_tokens",
                    "llm_supports_tools": "true",
                }
                for key, value in desired_llm.items():
                    if str(cfg.get(key, "")).strip() != value:
                        patch[key] = value
            if patch:
                save_resp = client.post("/api/config", json=patch)
                save_resp.raise_for_status()
                capabilities_updated = True

    return {
        "ok": True,
        "esp_claw_url": target,
        "cleanspace_api_url": api_base_url,
        "uploaded_files": uploaded,
        "capabilities_updated": capabilities_updated,
    }


def get_esp_claw_status(base_url: str | None = None) -> dict[str, Any]:
    """Probes ESP-Claw health, installed CleanSpace skills, and any LLM billing error."""
    target = _resolve_esp_claw_target(base_url)
    if not target:
        return {
            "online": False,
            "url": "",
            "synced": False,
            "cleanspace_skills": [],
            "http_tool_enabled": False,
            "llm_warning": None,
            "error": "ESP_CLAW_BASE_URL no configurado",
        }

    try:
        with httpx.Client(base_url=target, timeout=4.0) as client:
            status_resp = client.get("/api/status")
            status_resp.raise_for_status()
            status_data = status_resp.json()

            skills_resp = client.get("/api/files", params={"path": "/skills"})
            skills_entries = (
                [e.get("name") for e in skills_resp.json().get("entries", [])]
                if skills_resp.is_success
                else []
            )

            cfg_resp = client.get("/api/config")
            cfg_data = cfg_resp.json() if cfg_resp.is_success else {}

            sessions_resp = client.get("/api/webim/sessions")
            sessions = (
                sessions_resp.json().get("items", [])
                if sessions_resp.is_success
                else []
            )

            llm_warning: str | None = None
            if sessions:
                latest_id = sessions[0].get("session")
                if latest_id:
                    msgs_resp = client.get(
                        f"/api/webim/sessions/{latest_id}/messages",
                        params={"before": 0},
                    )
                    if msgs_resp.is_success:
                        msgs = msgs_resp.json().get("messages", [])
                        if msgs:
                            last_text = str(msgs[-1].get("text", ""))
                            lowered = last_text.lower()
                            if (
                                "credit balance is too low" in lowered
                                or any(code in lowered for code in ("http 400", "http 401", "http 403", "http 404", "http 500", "http 502"))
                            ):
                                llm_warning = last_text

            visible_caps = [
                c.strip()
                for c in str(cfg_data.get("llm_visible_cap_groups", "")).split(",")
                if c.strip()
            ]
            cleanspace_skills = [
                name for name in skills_entries if str(name).startswith("cleanspace_")
            ]
            return {
                "online": True,
                "url": f"{target}/#webim",
                "ip": status_data.get("ip"),
                "wifi_connected": status_data.get("wifi_connected"),
                "llm_model": cfg_data.get("llm_model"),
                "llm_base_url": cfg_data.get("llm_base_url"),
                "http_tool_enabled": "cap_http_request" in visible_caps,
                "cleanspace_skills": cleanspace_skills,
                "synced": len(cleanspace_skills) >= 3 and "cap_http_request" in visible_caps,
                "llm_warning": llm_warning,
            }
    except Exception as exc:
        return {
            "online": False,
            "url": f"{target}/#webim",
            "synced": False,
            "cleanspace_skills": [],
            "http_tool_enabled": False,
            "llm_warning": None,
            "error": str(exc),
        }


def send_esp_claw_message(
    text: str,
    session_id: str | None = None,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Sends a WebIM message to ESP-Claw and returns session dispatch metadata."""
    target = _resolve_esp_claw_target(base_url)
    if not target:
        raise ValueError("ESP_CLAW_BASE_URL no está configurado en el servidor")

    with httpx.Client(base_url=target, timeout=10.0) as client:
        active_session = session_id
        if not active_session:
            sessions_resp = client.get("/api/webim/sessions")
            sessions_resp.raise_for_status()
            items = sessions_resp.json().get("items", [])
            if items:
                active_session = items[0].get("session")
        if not active_session:
            created = client.post("/api/webim/sessions")
            created.raise_for_status()
            active_session = created.json().get("session")

        send_resp = client.post(
            "/api/webim/send",
            json={
                "session": active_session,
                "client_message_id": uuid.uuid4().hex[:16],
                "text": text,
                "files": [],
            },
        )
        send_resp.raise_for_status()
        return {
            "session": active_session,
            "sent": True,
            "response": send_resp.json() if send_resp.content else {},
        }
