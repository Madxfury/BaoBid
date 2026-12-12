// BaoBid TAG firmware, XIAO ESP32-C3 side.
//
// Relays lines between the gateway and the Dabao.
//
// Gateway link (step 3): Bluetooth LE. The XIAO is a peripheral that
// advertises as "BaoBid TAG 1" (or 2) with the Nordic UART Service UUIDs,
// so the gateway (and phone apps such as nRF Connect, for testing) can
// find and talk to it:
//   service 6E400001-B5A3-F393-E0A9-E50E24DCCA9E
//   RX      6E400002-...  gateway writes lines here (write / write without response)
//   TX      6E400003-...  TAG sends lines here as notifications
// Lines end with "\n" and may be split across several writes or
// notifications; both sides join bytes until "\n". The gateway sends
// "WHO" after subscribing to TX and the XIAO answers "HELLO <name> <mac>"
// (it also sends HELLO once, shortly after connecting), so the gateway
// knows which TAG it reached. WHO is answered by the XIAO itself.
//
// The XIAO's USB port works as a second gateway link at the same time
// (tools/fake_gateway.py uses it): Dabao lines are printed there with
// "D> ", the XIAO's own messages with "X> ".
//
//   gateway -> XIAO -> Dabao   LOT / PRICE / LEFT / ACK / NAK / CLOSE / IDLE / PING / T / ADDR / PAY / PAID / CLAIM
//   Dabao -> XIAO -> gateway   every Dabao line
//
// The XIAO forwards only those gateway commands, so nothing it sends can
// ever be a Dabao boot1 console command (boot1 listens on the same pins).
// It never makes up a BID: BID lines only come from the Dabao, after a
// physical BID press.
//
// The XIAO tells the Dabao which TAG it is ("NAME TAG 1") from its own
// MAC address, every 2 s and whenever the Dabao boots. The same sketch
// runs on both TAGs.
//
// A reboot when the TAG's slide switch is turned on (brownout or power-on)
// is normal for this hardware. Nothing important lives only in RAM, and
// the sketch starts again from scratch: it advertises again and the
// gateway reconnects.
//
// Power: the slide switch only cuts the Dabao (and its screen); the XIAO
// stays on the battery. So when the Dabao has been silent for 10 s and no
// USB host is attached, the XIAO goes into deep sleep (BLE off, a few uA,
// cold) and wakes every second just long enough to see whether the
// Dabao's TX line is up again. When it is, it starts normally. While the
// switch is ON nothing changes: full speed, BLE always on.
//
// Wiring: XIAO D6 (TX) -> 1k -> Dabao PB13, XIAO D7 (RX) <- 1k <- Dabao PB14.
// Board: XIAO_ESP32C3, USB CDC On Boot: Enabled.

#include <esp_system.h>
#include <esp_mac.h>
#include <esp_sleep.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <freertos/queue.h>

const int DABAO_RX = D7;
const int DABAO_TX = D6;
const uint32_t LINK_BAUD = 115200;
const size_t MAX_LINE = 200;   // Dabao heartbeats with diagnostics run past 100
const uint32_t SLEEP_AFTER_SILENT_MS = 10000;   // Dabao heartbeats every 2 s
const uint64_t SLEEP_CHECK_US = 1000000;        // wake once a second to look

#define NUS_SERVICE "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define NUS_RX      "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define NUS_TX      "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
const size_t BLE_CHUNK = 20;            // safe notification size at the default MTU

struct TagId { const char *mac; const char *name; };
const TagId TAGS[] = {
  { "14:63:93:BE:F0:BC", "TAG 1" },
  { "14:63:93:BE:F5:94", "TAG 2" },
};

String myMac;
const char *myName = "TAG ?";
String fromDabao, fromUsb, fromBle;
uint32_t lastName = 0;
uint32_t lastDabaoByte = 0;
uint32_t refused = 0;

BLEServer *bleServer = nullptr;
BLECharacteristic *bleTx = nullptr;
volatile bool bleConnected = false;
volatile bool bleJustConnected = false;
volatile bool bleJustDisconnected = false;

// BLE writes arrive on the BLE task; hand them to loop() through a queue.
struct BleChunk { uint8_t len; char data[124]; };
QueueHandle_t bleInQueue;

const char *resetReasonText() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "power-on";
    case ESP_RST_BROWNOUT: return "brownout (normal at switch-on)";
    case ESP_RST_PANIC:    return "PANIC";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog";
    case ESP_RST_SW:       return "software";
    case ESP_RST_USB:      return "usb";
    case ESP_RST_EXT:      return "reset-pin";
    default:               return "other";
  }
}

void logLine(const String &s) {
  Serial.print("X> ");
  Serial.println(s);
}

// ---------- BLE ----------

class ServerEvents : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { bleConnected = true; bleJustConnected = true; }
  void onDisconnect(BLEServer *) override { bleConnected = false; bleJustDisconnected = true; }
};

class RxEvents : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    String v = c->getValue();
    for (size_t off = 0; off < v.length(); off += sizeof(BleChunk::data)) {
      BleChunk ch;
      size_t n = v.length() - off;
      if (n > sizeof(ch.data)) n = sizeof(ch.data);
      ch.len = (uint8_t)n;
      memcpy(ch.data, v.c_str() + off, n);
      xQueueSend(bleInQueue, &ch, 0);   // drop if loop() is far behind
    }
  }
};

void bleSendLine(const String &line) {
  if (!bleConnected || !bleTx) return;
  String s = line + "\n";
  for (size_t off = 0; off < s.length(); off += BLE_CHUNK) {
    size_t n = s.length() - off;
    if (n > BLE_CHUNK) n = BLE_CHUNK;
    bleTx->setValue((uint8_t *)s.c_str() + off, n);
    bleTx->notify();
    delay(3);
  }
}

void startBle() {
  String advName = String("BaoBid ") + myName;
  BLEDevice::init(advName.c_str());
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerEvents());

  BLEService *svc = bleServer->createService(NUS_SERVICE);
  bleTx = svc->createCharacteristic(NUS_TX, BLECharacteristic::PROPERTY_NOTIFY);
  bleTx->addDescriptor(new BLE2902());
  BLECharacteristic *rx = svc->createCharacteristic(
      NUS_RX, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new RxEvents());
  svc->start();

  // Advert: flags + service UUID. Scan response: the name.
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  BLEAdvertisementData advData, scanData;
  advData.setFlags(0x06);
  advData.setCompleteServices(BLEUUID(NUS_SERVICE));
  scanData.setName(advName);
  adv->setAdvertisementData(advData);
  adv->setScanResponseData(scanData);
  adv->start();
  logLine("BLE advertising as \"" + advName + "\"");
}

// ---------- gateway side (BLE and USB) ----------

void gatewaySend(const String &line) {
  Serial.print("D> ");
  Serial.println(line);
  bleSendLine(line);
}

// ---------- Dabao side ----------

void sendName() {
  Serial1.print("NAME ");
  Serial1.print(myName);
  Serial1.print("\n");
  lastName = millis();
}

bool allowedToDabao(const String &line) {
  static const char *const CMDS[] = { "LOT", "PRICE", "LEFT", "ACK", "NAK", "CLOSE", "IDLE", "PING", "T", "ADDR", "PAY", "PAID", "CLAIM" };
  int sp = line.indexOf(' ');
  String cmd = sp < 0 ? line : line.substring(0, sp);
  for (const char *c : CMDS)
    if (cmd == c) return true;
  return false;
}

void sendHello() {
  bleSendLine(String("HELLO ") + myName + " " + myMac);
}

void handleGatewayLine(const String &line, const char *via) {
  if (line == "WHO") {
    if (String(via) == "ble") sendHello();
    else logLine(String("HELLO ") + myName + " " + myMac);
    return;
  }
  for (size_t i = 0; i < line.length(); i++) {
    char c = line[i];
    if (c < 32 || c > 126) { refused++; logLine(String("refused (") + via + "): not printable"); return; }
  }
  if (!allowedToDabao(line)) {
    refused++;
    logLine(String("refused (") + via + "): " + line);
    return;
  }
  Serial1.print(line);
  Serial1.print("\n");
}

void handleDabaoLine(const String &line) {
  if (line.startsWith("BOOT ")) sendName();
  gatewaySend(line);
}

// Add one byte to a line buffer; returns true (and fills `out`) at "\n".
bool addByte(char c, String &buf, String &out) {
  if (c == '\r') return false;
  if (c == '\n') {
    if (buf.length() == 0) return false;
    out = buf;
    buf = "";
    return true;
  }
  if (buf.length() < MAX_LINE) buf += c;
  return false;
}

// The Dabao is powered when its TX line idles high; switched off, the
// pull-down wins.
bool dabaoPowered() {
  pinMode(DABAO_RX, INPUT_PULLDOWN);
  delayMicroseconds(200);
  return digitalRead(DABAO_RX) == HIGH;
}

void sleepUntilDabao() {
  esp_deep_sleep_disable_rom_logging();   // nothing on the Dabao's RX at each wake
  esp_sleep_enable_timer_wakeup(SLEEP_CHECK_US);
  esp_deep_sleep_start();
}

void setup() {
  // Woken from deep sleep with the switch still OFF: straight back to sleep,
  // before USB, UART or BLE start (a few ms awake per second).
  if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_TIMER && !dabaoPowered())
    sleepUntilDabao();

  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);       // never stall when no one reads USB
  Serial1.setRxBufferSize(4096);
  Serial1.begin(LINK_BAUD, SERIAL_8N1, DABAO_RX, DABAO_TX);
  bleInQueue = xQueueCreate(32, sizeof(BleChunk));

  uint8_t mac[6];
  esp_efuse_mac_get_default(mac);
  char buf[18];
  snprintf(buf, sizeof(buf), "%02X:%02X:%02X:%02X:%02X:%02X",
           mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  myMac = buf;
  for (const TagId &t : TAGS)
    if (myMac == t.mac) myName = t.name;

  delay(200);
  logLine(String("BaoBid TAG XIAO, ") + myName + " (" + myMac + "), reset: " + resetReasonText());
  sendName();
  startBle();
}

void loop() {
  String line;

  while (Serial1.available()) {
    lastDabaoByte = millis();
    if (addByte((char)Serial1.read(), fromDabao, line)) handleDabaoLine(line);
  }

  // Switch OFF (Dabao silent) on battery: sleep instead of running BLE.
  if (millis() - lastDabaoByte >= SLEEP_AFTER_SILENT_MS && !HWCDC::isPlugged()) {
    logLine("Dabao silent: TAG switched off, XIAO sleeping");
    delay(50);
    sleepUntilDabao();
  }

  while (Serial.available())
    if (addByte((char)Serial.read(), fromUsb, line)) handleGatewayLine(line, "usb");

  // Rest here until the gateway sends something over BLE, for at most one
  // 1 ms tick, instead of spinning: the CPU idles between bytes and runs
  // much cooler. BLE data wakes it at once; UART bytes wait in the driver's
  // buffer, so a line from the Dabao or USB is at most 1 ms later.
  BleChunk ch;
  TickType_t wait = (Serial1.available() || Serial.available()) ? 0 : 1;
  while (xQueueReceive(bleInQueue, &ch, wait) == pdTRUE) {
    wait = 0;
    for (uint8_t i = 0; i < ch.len; i++)
      if (addByte(ch.data[i], fromBle, line)) handleGatewayLine(line, "ble");
  }

  if (bleJustConnected) {
    bleJustConnected = false;
    fromBle = "";
    logLine("BLE gateway connected");
    delay(300);                    // let the gateway subscribe to TX
    sendHello();
  }
  if (bleJustDisconnected) {
    bleJustDisconnected = false;
    logLine("BLE gateway disconnected, advertising again");
    delay(100);
    BLEDevice::startAdvertising();
  }

  if (millis() - lastName >= 2000) sendName();   // also the keepalive
}
