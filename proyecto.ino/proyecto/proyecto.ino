#include <SPI.h>
#include <MFRC522.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include "BluetoothSerial.h"

// ==================== PINES SEGUN DIAGRAMA 2D FINAL ====================
// RFID MFRC522 (SPI - 3.3V)
#define PIN_RFID_SDA   5
#define PIN_RFID_SCK   18
#define PIN_RFID_MOSI  23
#define PIN_RFID_MISO  19
#define PIN_RFID_RST   22

// Sensores conectados (DHT11 y PIR)
#define PIN_DHT        4
#define PIN_PIR        34

// Actuadores, LEDs, Zumbador pasivo y Boton de salida
#define PIN_SERVO      13
#define PIN_LED_VERDE  26
#define PIN_LED_ROJO   27
#define PIN_LED_AMBAR  14
#define PIN_BUZZER     33
#define PIN_BOTON      21

// Configuracion Bluetooth y tiempos
#define BT_DEVICE_NAME "CleanSpace-ESP32"
#define TELEMETRY_INTERVAL_MS 2000
#define PIR_LOITER_ALERT_MS   15000

// Objetos
MFRC522 rfid(PIN_RFID_SDA, PIN_RFID_RST);
DHT dht(PIN_DHT, DHT11);
Servo puertaServo;
BluetoothSerial SerialBT;

bool rfidConectado = false;
unsigned long ultimaLecturaMs = 0;
unsigned long ultimoBotonMs = 0;
unsigned long pirInicioMs = 0;
bool pirActivo = false;
bool pirAlertaEnviada = false;
bool puertaAbierta = false;
unsigned long puertaAbiertaDesdeMs = 0;

void abrirPuerta() {
  digitalWrite(PIN_LED_VERDE, HIGH);
  tone(PIN_BUZZER, 2200, 150);
  puertaServo.write(90);
  puertaAbierta = true;
  puertaAbiertaDesdeMs = millis();
}

void denegarAcceso() {
  digitalWrite(PIN_LED_ROJO, HIGH);
  tone(PIN_BUZZER, 900, 180);
  delay(250);
  tone(PIN_BUZZER, 700, 220);
  delay(400);
  digitalWrite(PIN_LED_ROJO, LOW);
  noTone(PIN_BUZZER);
}

void alertaAmbar() {
  for (int i = 0; i < 2; i++) {
    digitalWrite(PIN_LED_AMBAR, HIGH);
    tone(PIN_BUZZER, 1600, 120);
    delay(200);
    digitalWrite(PIN_LED_AMBAR, LOW);
    delay(150);
  }
  noTone(PIN_BUZZER);
  if (pirAlertaEnviada) {
    digitalWrite(PIN_LED_AMBAR, HIGH);
  }
}

void probarSalidas() {
  Serial.println("\n[PRUEBA SALIDAS] Probando LEDs (Verde -> Ambar -> Rojo), Buzzer y Servo...");
  digitalWrite(PIN_LED_VERDE, HIGH); delay(300); digitalWrite(PIN_LED_VERDE, LOW);
  digitalWrite(PIN_LED_AMBAR, HIGH); delay(300); digitalWrite(PIN_LED_AMBAR, LOW);
  digitalWrite(PIN_LED_ROJO, HIGH);  delay(300); digitalWrite(PIN_LED_ROJO, LOW);

  tone(PIN_BUZZER, 2000, 180);
  delay(250);
  tone(PIN_BUZZER, 2600, 180);
  delay(250);
  noTone(PIN_BUZZER);

  puertaServo.write(90);
  delay(500);
  puertaServo.write(0);
  delay(300);
  Serial.println("[PRUEBA SALIDAS] Completada.\n");
}

void procesarComandoBT(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;

  Serial.print("[BT CMD] Recibido: ");
  Serial.println(cmd);

  if (cmd == "ALLOW") {
    abrirPuerta();
  } else if (cmd == "DENY") {
    denegarAcceso();
  } else if (cmd == "WARN") {
    alertaAmbar();
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================");
  Serial.println("  CLEANSPACE - ESP32 BLUETOOTH BRIDGE   ");
  Serial.println("========================================");

  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_LED_VERDE, OUTPUT);
  pinMode(PIN_LED_ROJO, OUTPUT);
  pinMode(PIN_LED_AMBAR, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BOTON, INPUT_PULLUP);

  // Reservar timer propio para el Servo y evitar conflicto con tone() del buzzer
  ESP32PWM::allocateTimer(0);
  puertaServo.setPeriodHertz(50);
  puertaServo.attach(PIN_SERVO, 500, 2400);
  puertaServo.write(0);

  dht.begin();

  SPI.begin(PIN_RFID_SCK, PIN_RFID_MISO, PIN_RFID_MOSI, PIN_RFID_SDA);
  rfid.PCD_Init();
  byte versionRfid = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  if (versionRfid == 0x00 || versionRfid == 0xFF) {
    rfidConectado = false;
    Serial.println("[RFID MFRC522] Aun no conectado (se omite sin bloquear).");
  } else {
    rfidConectado = true;
    Serial.print("[RFID MFRC522] OK - Version chip: 0x");
    Serial.println(versionRfid, HEX);
  }

  SerialBT.begin(BT_DEVICE_NAME);
  SerialBT.setTimeout(100);
  Serial.print("[BLUETOOTH] Iniciado como: ");
  Serial.println(BT_DEVICE_NAME);

  probarSalidas();

  Serial.println("Tip: Envia 't' en el Monitor Serial para repetir prueba de LEDs/Buzzer/Servo.");
  Serial.println("Enviando telemetria por Bluetooth cada 2 segundos...\n");
}

void loop() {
  // Cierre automatico no bloqueante de puerta tras 2.5 segundos
  if (puertaAbierta && (millis() - puertaAbiertaDesdeMs >= 2500)) {
    puertaServo.write(0);
    digitalWrite(PIN_LED_VERDE, LOW);
    noTone(PIN_BUZZER);
    puertaAbierta = false;
  }

  // Comandos desde Monitor Serial (debug local)
  if (Serial.available()) {
    char c = Serial.read();
    if (c == 't' || c == 'T') {
      probarSalidas();
    }
  }

  // Comandos desde el puente Python por Bluetooth (ALLOW, DENY, WARN)
  if (SerialBT.available()) {
    String cmd = SerialBT.readStringUntil('\n');
    procesarComandoBT(cmd);
  }

  // Control de permanencia en pasillo con PIR (LED Ambar si > 15s)
  int pirActual = digitalRead(PIN_PIR);
  if (pirActual == HIGH) {
    if (!pirActivo) {
      pirActivo = true;
      pirInicioMs = millis();
      pirAlertaEnviada = false;
    } else if (!pirAlertaEnviada && (millis() - pirInicioMs >= PIR_LOITER_ALERT_MS)) {
      pirAlertaEnviada = true;
      digitalWrite(PIN_LED_AMBAR, HIGH);
      SerialBT.println("{\"type\":\"pir_alert\",\"duration_s\":15}");
      Serial.println(">>> [PIR] Permanencia prolongada en pasillo (>15s)");
    }
  } else {
    if (pirActivo) {
      pirActivo = false;
      pirAlertaEnviada = false;
      digitalWrite(PIN_LED_AMBAR, LOW);
    }
  }

  // Boton fisico de salida (4 patas en diagonal -> D21 y GND)
  if (digitalRead(PIN_BOTON) == LOW && (millis() - ultimoBotonMs > 500)) {
    ultimoBotonMs = millis();
    Serial.println(">>> [BOTON SALIDA] Presionado! Abriendo puerta...");
    SerialBT.println("{\"type\":\"exit_button\"}");
    abrirPuerta();
  }

  // Lectura RFID automatica
  if (rfidConectado && rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    String uidStr = "";
    for (byte i = 0; i < rfid.uid.size; i++) {
      if (rfid.uid.uidByte[i] < 0x10) uidStr += "0";
      uidStr += String(rfid.uid.uidByte[i], HEX);
      if (i < rfid.uid.size - 1) uidStr += "-";
    }
    uidStr.toUpperCase();

    Serial.print(">>> [RFID] Tarjeta leida UID: ");
    Serial.println(uidStr);

    String payload = "{\"type\":\"rfid\",\"uid\":\"" + uidStr + "\"}";
    SerialBT.println(payload);

    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }

  // Reporte cada 2 segundos de DHT11 y PIR por Bluetooth
  if (millis() - ultimaLecturaMs >= TELEMETRY_INTERVAL_MS) {
    ultimaLecturaMs = millis();

    float temp = dht.readTemperature();
    float hum = dht.readHumidity();

    if (isnan(temp) || isnan(hum)) {
      Serial.println("DHT11: NO detectado (revisar pin D4, 3.3V o resistencia 10k)");
      String payload = "{\"type\":\"telemetry\",\"temp\":null,\"hum\":null,\"pir\":" + String(pirActual) + "}";
      SerialBT.println(payload);
    } else {
      String payload = "{\"type\":\"telemetry\",\"temp\":" + String(temp, 1) + ",\"hum\":" + String(hum, 1) + ",\"pir\":" + String(pirActual) + "}";
      SerialBT.println(payload);
      Serial.println(payload);
    }
  }
}
