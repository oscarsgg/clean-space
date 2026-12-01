"""
Puente Bluetooth (COM10) -> FastAPI (/api/v1/iot/...) para CleanSpace ESP32.
Uso:
    python backend/scripts/bluetooth_bridge.py
"""

import json
import os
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


def get_device_token(session: requests.Session) -> str | None:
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
            token = resp.json().get("access_token")
            print(f"[AUTH] Dispositivo {DEVICE_CODE} autenticado correctamente.")
            return token
        print(f"[AUTH] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[AUTH] Error de conexion: {exc}")
    return None


def send_telemetry(session: requests.Session, headers: dict, data: dict) -> None:
    readings = []
    if data.get("temp") is not None:
        readings.append({
            "device_id": DEVICE_ID,
            "cleanroom_id": CLEANROOM_ID,
            "metric": "temperature",
            "value": float(data["temp"]),
            "unit": "C",
        })
    if data.get("hum") is not None:
        readings.append({
            "device_id": DEVICE_ID,
            "cleanroom_id": CLEANROOM_ID,
            "metric": "humidity",
            "value": float(data["hum"]),
            "unit": "%",
        })
    if data.get("pir") is not None:
        readings.append({
            "device_id": DEVICE_ID,
            "cleanroom_id": CLEANROOM_ID,
            "metric": "motion",
            "value": float(data["pir"]),
            "unit": "bool",
        })

    if not readings:
        return

    try:
        resp = session.post(
            f"{API_BASE}/iot/telemetria",
            json={"device_id": DEVICE_ID, "readings": readings},
            headers=headers,
            timeout=5,
        )
        if resp.ok:
            print(f"[TELEMETRIA] OK -> temp={data.get('temp')} hum={data.get('hum')} pir={data.get('pir')}")
        else:
            print(f"[TELEMETRIA] Error {resp.status_code}: {resp.text}")
    except requests.RequestException as exc:
        print(f"[TELEMETRIA] Error de conexion: {exc}")


def validate_rfid(session: requests.Session, headers: dict, uid: str) -> str:
    try:
        resp = session.post(
            f"{API_BASE}/iot/acceso/validar",
            json={"device_id": DEVICE_ID, "uid": uid, "direction": "ENTRY"},
            headers=headers,
            timeout=5,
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


def main() -> None:
    session = requests.Session()
    token = get_device_token(session)
    headers = {"Authorization": f"Bearer {token}"} if token else {}

    print(f"[BT] Conectando a {BT_PORT} ({BT_BAUD} baud)...")
    while True:
        try:
            with serial.Serial(BT_PORT, BT_BAUD, timeout=1) as ser:
                print(f"[BT] Conectado a {BT_PORT}. Esperando datos del ESP32...")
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
                        send_telemetry(session, headers, msg)
                    elif msg_type == "rfid":
                        uid = msg.get("uid", "")
                        decision = validate_rfid(session, headers, uid)
                        ser.write(f"{decision}\n".encode("utf-8"))
                    elif msg_type == "pir_alert":
                        print(f"[ALERTA PIR] Permanencia prolongada en pasillo ({msg.get('duration_s')}s)")
                    elif msg_type == "exit_button":
                        print("[BOTON SALIDA] Puerta abierta desde boton fisico.")
        except serial.SerialException as exc:
            print(f"[BT] Desconectado ({exc}). Reintentando en 3s...")
            time.sleep(3)
        except KeyboardInterrupt:
            print("\n[BT] Puente detenido por el usuario.")
            break


if __name__ == "__main__":
    main()
