"""
Puente Bluetooth (COM10) -> FastAPI (/api/v1/iot/...) para CleanSpace ESP32.
Uso:
    python backend/scripts/bluetooth_bridge.py
"""

from concurrent.futures import ThreadPoolExecutor
import json
import os
import threading
import time
import requests
import serial

BT_PORT = os.getenv("BT_PORT", "COM10")
BT_BAUD = int(os.getenv("BT_BAUD", "115200"))
API_BASE = os.getenv("API_BASE", "http://localhost:8000/api/v1")

DEVICE_ID = int(os.getenv("DEVICE_ID", "1"))
CLEANROOM_ID = int(os.getenv("CLEANROOM_ID", "1"))
DEVICE_CODE = os.getenv("DEVICE_CODE", "DEV-1")
DEVICE_API_KEY = os.getenv("DEVICE_API_KEY", "cleanspace-esp32-key-2026")


class BridgeAuth:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.token: str | None = None
        self.expires_at: float = 0.0
        self.device_id: int = DEVICE_ID
        self.cleanroom_id: int = CLEANROOM_ID

    def _authenticate(self, session: requests.Session) -> str | None:
        if not DEVICE_API_KEY:
            print("[AUTH] DEVICE_API_KEY vacia: se enviara sin token IoT (configurala si el endpoint la requiere).")
            return None
        try:
            resp = session.post(
                f"{API_BASE}/iot/auth",
                json={"code": DEVICE_CODE, "api_key": DEVICE_API_KEY},
                timeout=5,
            )
            if resp.ok:
                data = resp.json()
                self.token = data.get("access_token")
                expires_in = int(data.get("expires_in") or 3600)
                self.expires_at = time.monotonic() + max(60, expires_in)
                if data.get("device_id") is not None:
                    self.device_id = int(data["device_id"])
                if data.get("cleanroom_id") is not None:
                    self.cleanroom_id = int(data["cleanroom_id"])
                print(
                    f"[AUTH] Dispositivo {DEVICE_CODE} autenticado (device_id={self.device_id}, cleanroom_id={self.cleanroom_id})."
                )
                return self.token
            print(f"[AUTH] Error {resp.status_code}: {resp.text}")
        except requests.RequestException as exc:
            print(f"[AUTH] Error de conexion: {exc}")
        return None

    def get_headers(self, session: requests.Session, force_refresh: bool = False) -> dict:
        if not DEVICE_API_KEY:
            return {}
        with self._lock:
            needs_refresh = force_refresh or not self.token or time.monotonic() >= (self.expires_at - 300)
            if needs_refresh:
                self._authenticate(session)
            return {"Authorization": f"Bearer {self.token}"} if self.token else {}


def request_with_auth(
    session: requests.Session,
    auth: BridgeAuth,
    method: str,
    url: str,
    json_payload: dict | None = None,
    timeout: int = 5,
) -> requests.Response:
    headers = auth.get_headers(session)
    resp = session.request(method, url, json=json_payload, headers=headers, timeout=timeout)
    if resp.status_code == 401 and DEVICE_API_KEY:
        headers = auth.get_headers(session, force_refresh=True)
        if headers:
            resp = session.request(method, url, json=json_payload, headers=headers, timeout=timeout)
    return resp


def send_telemetry(session: requests.Session, auth: BridgeAuth, data: dict) -> None:
    device_id = auth.device_id
    cleanroom_id = auth.cleanroom_id
    readings = []
    if data.get("temp") is not None:
        readings.append({
            "device_id": device_id,
            "cleanroom_id": cleanroom_id,
            "metric": "temperature",
            "value": float(data["temp"]),
            "unit": "°C",
        })
    if data.get("hum") is not None:
        readings.append({
            "device_id": device_id,
            "cleanroom_id": cleanroom_id,
            "metric": "humidity",
            "value": float(data["hum"]),
            "unit": "%",
        })
    if data.get("pir") is not None:
        readings.append({
            "device_id": device_id,
            "cleanroom_id": cleanroom_id,
            "metric": "motion",
            "value": float(data["pir"]),
            "unit": "bool",
        })

    if not readings:
        return

    try:
        resp = request_with_auth(
            session,
            auth,
            "POST",
            f"{API_BASE}/iot/telemetria",
            {"device_id": device_id, "readings": readings},
        )
        if resp.ok:
            print(f"[TELEMETRIA] OK -> temp={data.get('temp')} hum={data.get('hum')} pir={data.get('pir')}")
        else:
            print(f"[TELEMETRIA] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[TELEMETRIA] Error de conexion: {exc}")


def send_pir_alert(session: requests.Session, auth: BridgeAuth, duration_s: int) -> None:
    try:
        resp = request_with_auth(
            session,
            auth,
            "POST",
            f"{API_BASE}/iot/eventos/pir",
            {"device_id": auth.device_id, "duration_s": duration_s},
        )
        if not resp.ok:
            print(f"[ALERTA PIR] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[ALERTA PIR] Error de conexion: {exc}")


def send_exit_button(session: requests.Session, auth: BridgeAuth) -> None:
    try:
        resp = request_with_auth(
            session,
            auth,
            "POST",
            f"{API_BASE}/iot/eventos/salida-manual",
            {"device_id": auth.device_id},
        )
        if not resp.ok:
            print(f"[BOTON SALIDA] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[BOTON SALIDA] Error de conexion: {exc}")


def validate_rfid(session: requests.Session, auth: BridgeAuth, uid: str) -> str:
    try:
        resp = request_with_auth(
            session,
            auth,
            "POST",
            f"{API_BASE}/iot/acceso/validar",
            {"device_id": auth.device_id, "uid": uid, "direction": "ENTRY"},
        )
        if resp.ok:
            body = resp.json()
            allowed = body.get("allowed", False) or body.get("decision") == "ALLOW"
            print(f"[RFID] UID={uid} -> {'ALLOW' if allowed else 'DENY'} ({body.get('reason', '')})")
            return "ALLOW" if allowed else "DENY"
        print(f"[RFID] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[RFID] Error de conexion: {exc}")
    return "DENY"


def poll_commands_loop(
    ser: serial.Serial,
    ser_lock: threading.Lock,
    auth: BridgeAuth,
    stop_event: threading.Event,
) -> None:
    cmd_session = requests.Session()
    last_warn_sent_at = 0.0
    while not stop_event.wait(2.5):
        try:
            resp = request_with_auth(
                cmd_session,
                auth,
                "GET",
                f"{API_BASE}/iot/comandos/pendientes",
            )
            if not resp.ok:
                continue
            commands = resp.json()
            if not isinstance(commands, list):
                continue
            sent_in_batch: set[str] = set()
            for cmd in commands:
                cmd_id = cmd.get("id")
                cmd_name = cmd.get("command")
                bt_cmd: str | None = None
                if cmd_name in ("alarma", "bloquear"):
                    bt_cmd = "WARN"
                elif cmd_name == "open_door":
                    bt_cmd = "ALLOW"
                if bt_cmd and bt_cmd not in sent_in_batch:
                    now_mono = time.monotonic()
                    if bt_cmd != "WARN" or (now_mono - last_warn_sent_at) >= 30.0:
                        with ser_lock:
                            ser.write(f"{bt_cmd}\n".encode("utf-8"))
                        sent_in_batch.add(bt_cmd)
                        if bt_cmd == "WARN":
                            last_warn_sent_at = now_mono
                        print(f"[CMD] {cmd_name} -> ESP32 ({bt_cmd})")
                if cmd_id is not None:
                    request_with_auth(
                        cmd_session,
                        auth,
                        "POST",
                        f"{API_BASE}/iot/comandos/{cmd_id}/ack",
                        {"status": "ACKNOWLEDGED"},
                    )
        except (requests.RequestException, serial.SerialException) as exc:
            print(f"[CMD] Error consultando comandos: {exc}")


def main() -> None:
    session = requests.Session()
    telemetry_session = requests.Session()
    auth = BridgeAuth()
    auth.get_headers(session)

    print(f"[BT] Conectando a {BT_PORT} ({BT_BAUD} baud)...")
    with ThreadPoolExecutor(max_workers=2) as executor:
        while True:
            stop_event = threading.Event()
            ser_lock = threading.Lock()
            try:
                with serial.Serial(BT_PORT, BT_BAUD, timeout=1) as ser:
                    print(f"[BT] Conectado a {BT_PORT}. Esperando datos del ESP32...")
                    poller = threading.Thread(
                        target=poll_commands_loop,
                        args=(ser, ser_lock, auth, stop_event),
                        daemon=True,
                    )
                    poller.start()
                    while True:
                        raw = ser.readline().decode("utf-8", errors="ignore").strip()
                        if not raw or not raw.startswith("{"):
                            continue
                        try:
                            msg = json.loads(raw)
                        except json.JSONDecodeError:
                            print(f"[BT] JSON invalido: {raw}")
                            continue

                        msg_type = msg.get("type")
                        if msg_type == "telemetry":
                            executor.submit(send_telemetry, telemetry_session, auth, msg)
                        elif msg_type == "rfid":
                            uid = msg.get("uid", "")
                            decision = validate_rfid(session, auth, uid)
                            with ser_lock:
                                ser.write(f"{decision}\n".encode("utf-8"))
                        elif msg_type == "pir_alert":
                            duration_s = int(msg.get("duration_s") or 15)
                            print(f"[ALERTA PIR] Permanencia prolongada en pasillo ({duration_s}s)")
                            executor.submit(send_pir_alert, telemetry_session, auth, duration_s)
                        elif msg_type == "exit_button":
                            print("[BOTON SALIDA] Puerta abierta desde boton fisico.")
                            executor.submit(send_exit_button, telemetry_session, auth)
            except serial.SerialException as exc:
                print(f"[BT] Desconectado ({exc}). Reintentando en 3s...")
                time.sleep(3)
            except KeyboardInterrupt:
                print("\n[BT] Puente detenido por el usuario.")
                break
            finally:
                stop_event.set()


if __name__ == "__main__":
    main()
