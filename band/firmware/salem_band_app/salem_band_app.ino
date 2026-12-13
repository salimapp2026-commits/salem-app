// =====================================================================
//  Salem Band — main firmware v0.1.1 (prototype)
//  Board: ESP32 Dev Module   |   Serial Monitor: 115200
//
//  What it does
//    - Heart rate + SpO2 (MAX30102), skin temperature (MAX30205)
//    - Fall detection (MPU6050): free-fall -> impact -> lying still
//    - SOS button: hold 1.5 s
//    - GPS position (NEO-6M style, 9600 baud)
//    - Sends everything to the Salem phone app over Bluetooth Low Energy
//      (band v1 talks to the elder's phone; the phone does the rest)
//
//  Library to install (Arduino IDE -> Library Manager):
//    "SparkFun MAX3010x Pulse and Proximity Sensor Library"
//    GPS is parsed in this file and BLE comes with the ESP32 board package.
//
//  Wiring (same as the Salem band map)
//    I2C   SDA = G21, SCL = G22  -> MAX30102, MAX30205, MPU6050 (all on 3V3)
//    GPS   GPS TX -> G16, GPS RX -> G17
//    SOS   L1 -> G27, L2 -> GND
//    Power: USB / power bank only until a regulator is added for the 18650.
// =====================================================================

#include <Wire.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <math.h>

#define FW_VERSION   "0.1.1"
#define DEVICE_NAME  "Salem Band"

// ---------- pins ----------
#define SDA_PIN 21
#define SCL_PIN 22
#define GPS_RX  16   // ESP32 receives on G16 (from GPS TX)
#define GPS_TX  17   // ESP32 sends on G17 (to GPS RX)
#define SOS_PIN 27

// ---------- timing / thresholds ----------
#define SOS_HOLD_MS        1500   // hold the button this long to send SOS
#define VITALS_EVERY_MS    2000
#define LOCATION_EVERY_MS  10000
#define STATUS_EVERY_MS    10000
#define EVENT_RESEND_MS    2000   // resend SOS/FALL until the app answers ACK
#define FINGER_IR_MIN      50000  // below this = band not on skin

// Fall detection, in units of the gravity measured at start-up (1.0 = resting)
#define FALL_FREEFALL      0.45f  // magnitude drops below this ...
#define FALL_IMPACT        2.50f  // ... then spikes above this within 1 s ...
#define FALL_STILL_DEV     0.25f  // ... then stays near 1.0 (lying still)
#define FALL_CHECK_MS      2500   // how long after impact we watch for stillness

// ---------- BLE UUIDs (Salem band service) ----------
#define SVC_UUID      "5a1e0000-c0de-4b1a-9e57-2f6a8d3c1b00"
#define VITALS_UUID   "5a1e0001-c0de-4b1a-9e57-2f6a8d3c1b00"  // read + notify, JSON
#define LOCATION_UUID "5a1e0002-c0de-4b1a-9e57-2f6a8d3c1b00"  // read + notify, JSON
#define EVENT_UUID    "5a1e0003-c0de-4b1a-9e57-2f6a8d3c1b00"  // read + notify, JSON (SOS / FALL)
#define STATUS_UUID   "5a1e0004-c0de-4b1a-9e57-2f6a8d3c1b00"  // read + notify, JSON
#define CONTROL_UUID  "5a1e0005-c0de-4b1a-9e57-2f6a8d3c1b00"  // write: "ACK"

// =====================================================================
//  State
// =====================================================================
MAX30105 pox;

// ---------- tiny GPS reader (GGA sentences, no library) ----------
struct GpsState {
  double lat = 0, lng = 0;
  int sats = 0;
  bool hasFix = false;
  unsigned long fixAt = 0;      // millis() of the last good fix
  unsigned long chars = 0;
} gps;
char nmea[100];
int nmeaLen = 0;

bool gpsValid()           { return gps.hasFix; }
unsigned long gpsAge()    { return millis() - gps.fixAt; }

double nmeaToDeg(const char *v, const char *hemi) {
  if (!v[0]) return 0;
  double raw = atof(v);
  int deg = (int)(raw / 100);
  double d = deg + (raw - deg * 100) / 60.0;
  if (hemi[0] == 'S' || hemi[0] == 'W') d = -d;
  return d;
}

void parseNmea(char *line) {
  // checksum: XOR of everything between '$' and '*'
  char *star = strchr(line, '*');
  if (line[0] != '$' || !star) return;
  uint8_t sum = 0;
  for (char *p = line + 1; p < star; p++) sum ^= (uint8_t)*p;
  if (strtol(star + 1, nullptr, 16) != sum) return;
  *star = 0;
  if (strncmp(line + 3, "GGA", 3) != 0) return;

  char *f[15]; int n = 0;
  f[n++] = line;
  for (char *p = line; *p && n < 15; p++) if (*p == ',') { *p = 0; f[n++] = p + 1; }
  if (n < 8) return;
  int quality = atoi(f[6]);
  gps.sats = atoi(f[7]);
  if (quality > 0 && f[2][0] && f[4][0]) {
    gps.lat = nmeaToDeg(f[2], f[3]);
    gps.lng = nmeaToDeg(f[4], f[5]);
    gps.hasFix = true;
    gps.fixAt = millis();
  }
}

bool hasPOX = false, hasTemp = false, hasMPU = false, fallEnabled = false;
uint8_t tempAddr = 0, mpuAddr = 0;

// pulse oximeter: 100 samples at 25 samples/s = 4 s window
uint32_t irBuf[100], redBuf[100];
int  bufIdx = 0;
int32_t heartRate = -1, spo2 = -1;
bool onSkin = false;

float skinTemp = NAN;

// fall detection
float baseG = 1.0f;
int   fallState = 0;            // 0 normal, 1 free-fall seen, 2 impact seen
unsigned long fallT = 0;
float devSum = 0; int devN = 0;

// SOS button
unsigned long sosDownAt = 0;
bool sosFired = false;

// BLE
BLEServer *server = nullptr;
BLECharacteristic *chVitals, *chLocation, *chEvent, *chStatus, *chControl;
volatile bool bleConnected = false;
volatile bool ackReceived  = false;

// pending alert (kept until the phone ACKs it)
char pendingEvent[160];
char eventType[8];
bool eventHasLoc = false;
double eventLat = 0, eventLng = 0;
unsigned long eventRaisedAt = 0;

// heart-rate filter: last 3 algorithm results
int32_t hrHist[3] = {-1, -1, -1};
int hrHistIdx = 0;
bool eventPending = false;
unsigned long lastEventSend = 0;
uint32_t eventId = 0;

unsigned long tVitals = 0, tLocation = 0, tStatus = 0, tMPU = 0;

bool readMagnitude(float &g);
void buildEventJson();

// =====================================================================
//  BLE protocol (for the app side)
//    Device name "Salem Band", service SVC_UUID. Ask for MTU 185 after connecting.
//    VITALS   {"hr":72,"spo2":97,"skin":33.4,"onSkin":1,"up":120}   every 2 s (null = no reading)
//    LOCATION {"lat":30.08,"lng":31.28,"sats":7,"age":900}         every 10 s, only with a GPS fix
//    EVENT    {"id":3,"type":"SOS"|"FALL","ago":12,"lat":..,"lng":..}  resent every 2 s until ACK
//             "ago" = seconds since the button was pressed / the fall happened
//    STATUS   {"fw":"0.1.1","pox":1,"temp":1,"mpu":1,"fall":1,"gps":1,"sats":0}  every 10 s
//    CONTROL  app writes "ACK" after it has handled an EVENT
//  Heart rate is only sent when 3 readings in a row agree (within 15 bpm, 40-180 bpm).
//  Skin temperature on the wrist reads lower than body temperature.
// =====================================================================

// =====================================================================
//  Small I2C helpers (MAX30205 + MPU6050 don't need libraries)
// =====================================================================
bool readRegs(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)addr, (int)n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}
bool writeReg(uint8_t addr, uint8_t reg, uint8_t val) {
  Wire.beginTransmission(addr);
  Wire.write(reg); Wire.write(val);
  return Wire.endTransmission() == 0;
}
bool i2cPresent(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// =====================================================================
//  BLE
// =====================================================================
class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer *s) override {
    bleConnected = true;
    Serial.println("[BLE] phone connected");
  }
  void onDisconnect(BLEServer *s) override {
    bleConnected = false;
    Serial.println("[BLE] phone disconnected, advertising again");
    BLEDevice::startAdvertising();
  }
};

class ControlCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    auto v = c->getValue();               // String on core 3.x, std::string on 2.x
    if (v == "ACK") ackReceived = true;
  }
};

BLECharacteristic *makeNotifyChar(BLEService *svc, const char *uuid) {
  BLECharacteristic *c = svc->createCharacteristic(
      uuid, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  c->addDescriptor(new BLE2902());
  return c;
}

void publish(BLECharacteristic *c, const char *json) {
  c->setValue((uint8_t *)json, strlen(json));
  if (bleConnected) c->notify();
}

void setupBLE() {
  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setMTU(185);                 // JSON messages are longer than 20 bytes
  server = BLEDevice::createServer();
  server->setCallbacks(new ServerCB());

  BLEService *svc = server->createService(BLEUUID(SVC_UUID), 30, 0);
  chVitals   = makeNotifyChar(svc, VITALS_UUID);
  chLocation = makeNotifyChar(svc, LOCATION_UUID);
  chEvent    = makeNotifyChar(svc, EVENT_UUID);
  chStatus   = makeNotifyChar(svc, STATUS_UUID);
  chControl  = svc->createCharacteristic(
      CONTROL_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  chControl->setCallbacks(new ControlCB());
  svc->start();

  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SVC_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
  Serial.println("[BLE] advertising as \"" DEVICE_NAME "\"");
}

// =====================================================================
//  Alerts (SOS / FALL)
// =====================================================================
void raiseEvent(const char *type) {
  eventId++;
  strncpy(eventType, type, sizeof(eventType) - 1);
  eventType[sizeof(eventType) - 1] = 0;
  eventHasLoc = gpsValid() && gpsAge() < 120000;
  eventLat = gps.lat; eventLng = gps.lng;
  eventRaisedAt = millis();
  buildEventJson();
  eventPending  = true;
  ackReceived   = false;
  lastEventSend = 0;                       // send right away
  Serial.printf("[ALERT] %s\n", pendingEvent);
}

void buildEventJson() {
  unsigned long ago = (millis() - eventRaisedAt) / 1000;
  if (eventHasLoc) {
    snprintf(pendingEvent, sizeof(pendingEvent),
             "{\"id\":%lu,\"type\":\"%s\",\"ago\":%lu,\"lat\":%.6f,\"lng\":%.6f}",
             (unsigned long)eventId, eventType, ago, eventLat, eventLng);
  } else {
    snprintf(pendingEvent, sizeof(pendingEvent),
             "{\"id\":%lu,\"type\":\"%s\",\"ago\":%lu}", (unsigned long)eventId, eventType, ago);
  }
}

void serviceEvents() {
  if (ackReceived) {
    if (eventPending) Serial.println("[ALERT] phone confirmed (ACK)");
    eventPending = false;
    ackReceived = false;
  }
  if (!eventPending || !bleConnected) return;   // kept until the phone is back
  if (millis() - lastEventSend >= EVENT_RESEND_MS || lastEventSend == 0) {
    buildEventJson();                      // refresh "ago"
    publish(chEvent, pendingEvent);
    lastEventSend = millis();
  }
}

// =====================================================================
//  Sensors
// =====================================================================
void setupSensors() {
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);                   // slow + safe for hand-soldered wires

  // MAX30102
  hasPOX = pox.begin(Wire, I2C_SPEED_STANDARD);
  if (hasPOX) {
    // brightness 60, average 4, red+IR, 100 Hz, 411 us, 4096 range -> 25 samples/s
    pox.setup(60, 4, 2, 100, 411, 4096);
  }

  // MAX30205 (0x48..0x4F depending on A0..A2)
  for (uint8_t a = 0x48; a <= 0x4F; a++) {
    if (i2cPresent(a)) { tempAddr = a; hasTemp = true; break; }
  }

  // MPU6050
  if (i2cPresent(0x68)) mpuAddr = 0x68; else if (i2cPresent(0x69)) mpuAddr = 0x69;
  if (mpuAddr) {
    writeReg(mpuAddr, 0x6B, 0x00);        // wake up
    delay(50);
    writeReg(mpuAddr, 0x1C, 0x10);        // accelerometer +-8 g (4096 LSB/g)
    hasMPU = true;
    // measure resting gravity (keep the band still for 1 s at start-up)
    float sum = 0; int n = 0;
    for (int i = 0; i < 50; i++) {
      float g;
      if (readMagnitude(g)) { sum += g; n++; }
      delay(20);
    }
    if (n > 40) {
      baseG = sum / n;
      fallEnabled = (baseG > 0.5f && baseG < 2.5f);
    }
  }

  Serial.printf("[SENSORS] MAX30102:%s  MAX30205:%s  MPU6050:%s  fall detection:%s (rest = %.2f)\n",
                hasPOX ? "ok" : "MISSING", hasTemp ? "ok" : "MISSING",
                hasMPU ? "ok" : "MISSING", fallEnabled ? "on" : "OFF", baseG);
  if (hasMPU && fabs(baseG - 1.0f) > 0.2f)
    Serial.println("[SENSORS] warning: MPU6050 rest value is not ~1.00 g, check its wiring");
}

bool readMagnitude(float &g) {
  uint8_t d[6];
  if (!readRegs(mpuAddr, 0x3B, d, 6)) return false;
  float ax = (int16_t)(d[0] << 8 | d[1]) / 4096.0f;
  float ay = (int16_t)(d[2] << 8 | d[3]) / 4096.0f;
  float az = (int16_t)(d[4] << 8 | d[5]) / 4096.0f;
  g = sqrtf(ax * ax + ay * ay + az * az);
  return true;
}

void servicePulseOx() {
  if (!hasPOX) return;
  pox.check();
  while (pox.available()) {
    redBuf[bufIdx] = pox.getFIFORed();
    irBuf[bufIdx]  = pox.getFIFOIR();
    pox.nextSample();
    if (++bufIdx >= 100) {
      bufIdx = 0;
      uint64_t irSum = 0;
      for (int i = 0; i < 100; i++) irSum += irBuf[i];
      onSkin = (irSum / 100) > FINGER_IR_MIN;
      if (!onSkin) {
        heartRate = -1; spo2 = -1;
        hrHist[0] = hrHist[1] = hrHist[2] = -1;
        continue;
      }

      int32_t s, h; int8_t sValid, hValid;
      maxim_heart_rate_and_oxygen_saturation(irBuf, 100, redBuf, &s, &sValid, &h, &hValid);
      // keep the last 3 results; publish only when all 3 are plausible and agree
      hrHist[hrHistIdx] = (hValid && h >= 40 && h <= 180) ? h : -1;
      hrHistIdx = (hrHistIdx + 1) % 3;
      int32_t a = hrHist[0], b = hrHist[1], c = hrHist[2];
      if (a > 0 && b > 0 && c > 0) {
        int32_t lo = min(a, min(b, c)), hi = max(a, max(b, c));
        heartRate = (hi - lo <= 15) ? (a + b + c - lo - hi) : -1;   // median
      } else {
        heartRate = -1;
      }
      spo2      = (sValid && s >= 70 && s <= 100) ? s : -1;
    }
  }
}

void readSkinTemp() {
  if (!hasTemp) return;
  uint8_t b[2];
  if (readRegs(tempAddr, 0x00, b, 2)) skinTemp = (int16_t)((b[0] << 8) | b[1]) * 0.00390625f;
}

void serviceFall() {
  if (!fallEnabled || millis() - tMPU < 20) return;   // 50 Hz
  tMPU = millis();
  float g;
  if (!readMagnitude(g)) return;
  float n = g / baseG;
  unsigned long now = millis();

  switch (fallState) {
    case 0:
      if (n < FALL_FREEFALL) { fallState = 1; fallT = now; }
      break;
    case 1:
      if (n > FALL_IMPACT) { fallState = 2; fallT = now; devSum = 0; devN = 0; }
      else if (now - fallT > 1000) fallState = 0;
      break;
    case 2:
      if (now - fallT > 500) { devSum += fabsf(n - 1.0f); devN++; }   // ignore the bounce
      if (now - fallT > FALL_CHECK_MS) {
        if (devN > 0 && devSum / devN < FALL_STILL_DEV) raiseEvent("FALL");
        fallState = 0;
      }
      break;
  }
}

void serviceSOS() {
  bool down = digitalRead(SOS_PIN) == LOW;
  if (down) {
    if (sosDownAt == 0) sosDownAt = millis();
    if (!sosFired && millis() - sosDownAt >= SOS_HOLD_MS) {
      sosFired = true;
      raiseEvent("SOS");
    }
  } else {
    sosDownAt = 0;
    sosFired = false;
  }
}

void serviceGPS() {
  while (Serial2.available()) {
    char c = Serial2.read();
    gps.chars++;
    if (c == '$') nmeaLen = 0;
    if (c == '\n' || c == '\r') {
      if (nmeaLen > 0) { nmea[nmeaLen] = 0; parseNmea(nmea); }
      nmeaLen = 0;
    } else if (nmeaLen < (int)sizeof(nmea) - 1) {
      nmea[nmeaLen++] = c;
    }
  }
}

// =====================================================================
//  Periodic messages
// =====================================================================
void sendVitals() {
  char hr[8], sp[8], tp[10];
  if (heartRate > 0) snprintf(hr, sizeof(hr), "%ld", (long)heartRate); else strcpy(hr, "null");
  if (spo2 > 0)      snprintf(sp, sizeof(sp), "%ld", (long)spo2);      else strcpy(sp, "null");
  if (!isnan(skinTemp)) snprintf(tp, sizeof(tp), "%.1f", skinTemp);    else strcpy(tp, "null");

  char json[120];
  snprintf(json, sizeof(json), "{\"hr\":%s,\"spo2\":%s,\"skin\":%s,\"onSkin\":%d,\"up\":%lu}",
           hr, sp, tp, onSkin ? 1 : 0, millis() / 1000);
  publish(chVitals, json);
  Serial.printf("[VITALS] %s  ble:%s\n", json, bleConnected ? "connected" : "waiting");
}

void sendLocation() {
  if (!gpsValid()) return;
  char json[120];
  snprintf(json, sizeof(json), "{\"lat\":%.6f,\"lng\":%.6f,\"sats\":%lu,\"age\":%lu}",
           gps.lat, gps.lng, (unsigned long)gps.sats, gpsAge());
  publish(chLocation, json);
  Serial.printf("[GPS] %s\n", json);
}

void sendStatus() {
  char json[160];
  snprintf(json, sizeof(json),
           "{\"fw\":\"%s\",\"pox\":%d,\"temp\":%d,\"mpu\":%d,\"fall\":%d,\"gps\":%d,\"sats\":%lu}",
           FW_VERSION, hasPOX, hasTemp, hasMPU, fallEnabled,
           gps.chars > 0 ? 1 : 0, (unsigned long)gps.sats);
  publish(chStatus, json);
}

// =====================================================================
void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println("\n===== SALEM BAND " FW_VERSION " =====");
  Serial.println("Keep the band still for 2 seconds...");

  pinMode(SOS_PIN, INPUT_PULLUP);
  Serial2.begin(9600, SERIAL_8N1, GPS_RX, GPS_TX);
  setupSensors();
  setupBLE();
  Serial.println("Ready. Hold SOS for 1.5 s to test an alert.");
}

void loop() {
  serviceSOS();
  serviceGPS();
  servicePulseOx();
  serviceFall();
  serviceEvents();

  unsigned long now = millis();
  if (now - tVitals >= VITALS_EVERY_MS)     { tVitals = now;   readSkinTemp(); sendVitals(); }
  if (now - tLocation >= LOCATION_EVERY_MS) { tLocation = now; sendLocation(); }
  if (now - tStatus >= STATUS_EVERY_MS)     { tStatus = now;   sendStatus(); }
}
