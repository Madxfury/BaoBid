// Bluetooth links from the gateway to the TAGs. See tag_link.h.
//
// Tasks:
//   ble-link    scans, connects and sets up each TAG (connects block, so
//               they never run on the main loop)
//   tag1-tx,    one writer per TAG, so a slow write to one TAG never
//   tag2-tx     delays an ACK to the other
// Notifications arrive on the Bluetooth stack's own task; they are only
// joined into lines there and handed to the main loop through a queue.
//
// A per-TAG mutex (io) is held while connecting and while writing, so a
// writer never uses a characteristic that a reconnect is replacing.

#include "tag_link.h"
#include "config.h"

#include <BLEDevice.h>
#include <BLEClient.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>

namespace taglink {
namespace {

const char *const NUS_SERVICE = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E";
const char *const NUS_RX      = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E";  // we write here
const char *const NUS_TX      = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E";  // TAG notifies here

const uint32_t SEEN_FRESH_MS = 3000;   // only connect to a TAG advertised this recently

struct OutLine {
  uint16_t len;
  char text[250];
};

struct Slot {
  BLEClient *client = nullptr;
  BLERemoteCharacteristic *rx = nullptr;
  SemaphoreHandle_t io = nullptr;
  QueueHandle_t txq = nullptr;
  volatile bool ready = false;
  volatile bool wantDrop = false;
  volatile uint32_t writeFails = 0;
  uint32_t failures = 0;
  uint32_t nextTry = 0;
  // last advert seen (written by the scan callback)
  bool seen = false;
  uint8_t addr[6] = {};
  uint8_t addrType = 0;
  int rssi = 0;
  uint32_t seenAt = 0;
  // notification bytes not yet ending in "\n" (Bluetooth task only)
  char buf[200];
  size_t len = 0;
};

Slot slots[cfg::NTAGS];
portMUX_TYPE seenLock = portMUX_INITIALIZER_UNLOCKED;
QueueHandle_t events = nullptr;
BLEScan *scanner = nullptr;
volatile bool scanOn = false;

void post(int tag, Kind kind, int rssi, const char *text, size_t n) {
  Event e;
  e.tag = (uint8_t)tag;
  e.kind = kind;
  e.rssi = (int16_t)rssi;
  if (n > sizeof(e.text) - 1) n = sizeof(e.text) - 1;
  memcpy(e.text, text, n);
  e.text[n] = 0;
  xQueueSend(events, &e, 0);   // never block the Bluetooth stack
}

void assemble(int t, const uint8_t *p, size_t n) {
  Slot &s = slots[t];
  for (size_t i = 0; i < n; i++) {
    char c = (char)p[i];
    if (c == '\r') continue;
    if (c == '\n') {
      if (s.len) post(t, LINE, 0, s.buf, s.len);
      s.len = 0;
      continue;
    }
    if (s.len < sizeof(s.buf) - 1) s.buf[s.len++] = c;
  }
}

class LinkEvents : public BLEClientCallbacks {
 public:
  explicit LinkEvents(int t) : t_(t) {}
  void onConnect(BLEClient *) override {}
  void onDisconnect(BLEClient *) override {
    bool was = slots[t_].ready;
    slots[t_].ready = false;
    if (was) post(t_, LINK_DOWN, 0, "", 0);
  }
 private:
  int t_;
};

class ScanEvents : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice d) override {
    if (!d.haveName()) return;
    String name = d.getName();
    for (int t = 0; t < cfg::NTAGS; t++) {
      if (name != cfg::TAGS[t].advName) continue;
      Slot &s = slots[t];
      portENTER_CRITICAL(&seenLock);
      memcpy(s.addr, d.getAddress().getNative(), 6);
      s.addrType = (uint8_t)d.getAddressType();
      s.rssi = d.getRSSI();
      s.seenAt = millis();
      s.seen = true;
      portEXIT_CRITICAL(&seenLock);
    }
  }
};
ScanEvents scanEvents;

void scanDone(BLEScanResults) { scanOn = false; }

void failed(int t, const char *why) {
  Slot &s = slots[t];
  s.failures++;
  uint32_t wait = 500u * s.failures;
  if (wait > 3000) wait = 3000;
  s.nextTry = millis() + wait;
  post(t, CONNECT_FAIL, 0, why, strlen(why));
}

void connectTag(int t, uint8_t addr[6], uint8_t type, int rssi) {
  Slot &s = slots[t];
  const char *why = nullptr;
  xSemaphoreTake(s.io, portMAX_DELAY);
  scanOn = false;   // connect() stops the scan
  if (s.client->isConnected()) s.client->disconnect();
  if (!s.client->connect(BLEAddress(addr, type), type, cfg::CONNECT_TIMEOUT_MS)) {
    why = "connect";
  } else {
    s.client->setMTU(247);   // lines usually fit one write; smaller MTUs are chunked
    s.client->getServices(); // drop handles cached from an earlier connection
    BLERemoteService *svc = s.client->getService(BLEUUID(NUS_SERVICE));
    BLERemoteCharacteristic *tx = svc ? svc->getCharacteristic(BLEUUID(NUS_TX)) : nullptr;
    BLERemoteCharacteristic *rx = svc ? svc->getCharacteristic(BLEUUID(NUS_RX)) : nullptr;
    if (!svc) {
      why = "no UART service";
    } else if (!tx || !rx || !tx->canNotify() || !rx->canWrite()) {
      why = "UART characteristics missing";
    } else {
      s.len = 0;
      tx->registerForNotify([t](BLERemoteCharacteristic *, uint8_t *d, size_t n, bool) { assemble(t, d, n); });
      s.client->updateConnParams(6, 12, 0, 200);   // 7.5-15 ms interval, 2 s timeout
      s.rx = rx;
      xQueueReset(s.txq);
      s.ready = s.client->isConnected();
      if (!s.ready) why = "lost during setup";
    }
    if (why && s.client->isConnected()) s.client->disconnect();
  }
  xSemaphoreGive(s.io);
  if (why) {
    failed(t, why);
  } else {
    s.failures = 0;
    post(t, LINK_UP, rssi, "", 0);
  }
}

void linkTask(void *) {
  for (;;) {
    bool allReady = true;
    for (int t = 0; t < cfg::NTAGS; t++) {
      Slot &s = slots[t];
      if (s.wantDrop) {
        s.wantDrop = false;
        xSemaphoreTake(s.io, portMAX_DELAY);
        if (s.client->isConnected()) s.client->disconnect();
        xSemaphoreGive(s.io);
        s.nextTry = millis() + 5000;
      }
      if (s.ready) continue;
      allReady = false;

      uint8_t addr[6];
      uint8_t type;
      int rssi;
      uint32_t at;
      bool seen;
      portENTER_CRITICAL(&seenLock);
      seen = s.seen;
      memcpy(addr, s.addr, 6);
      type = s.addrType;
      rssi = s.rssi;
      at = s.seenAt;
      portEXIT_CRITICAL(&seenLock);
      uint32_t now = millis();
      if (!seen || now - at > SEEN_FRESH_MS || (int32_t)(now - s.nextTry) < 0) continue;
      connectTag(t, addr, type, rssi);
    }
    if (!allReady && !scanOn) {
      scanOn = scanner->start(0, scanDone, false);
    } else if (allReady && scanOn) {
      scanner->stop();
      scanOn = false;
    }
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

void writerTask(void *arg) {
  int t = (int)(intptr_t)arg;
  Slot &s = slots[t];
  OutLine l;
  for (;;) {
    if (xQueueReceive(s.txq, &l, portMAX_DELAY) != pdTRUE) continue;
    xSemaphoreTake(s.io, portMAX_DELAY);
    if (s.ready && s.rx) {
      uint16_t m = s.client->getMTU();
      size_t chunk = m > 23 ? m - 3 : 20;
      bool ok = true;
      for (size_t off = 0; ok && off < l.len; off += chunk) {
        size_t n = l.len - off;
        if (n > chunk) n = chunk;
        ok = s.rx->writeValue((uint8_t *)l.text + off, n, true);
      }
      if (!ok) s.writeFails = s.writeFails + 1;
    }
    xSemaphoreGive(s.io);
  }
}

}  // namespace

void begin() {
  events = xQueueCreate(40, sizeof(Event));
  BLEDevice::init("BaoBid Gateway");
  BLEDevice::setMTU(247);
  BLEDevice::setPower(ESP_PWR_LVL_P9);
  for (int t = 0; t < cfg::NTAGS; t++) {
    Slot &s = slots[t];
    s.io = xSemaphoreCreateMutex();
    s.txq = xQueueCreate(16, sizeof(OutLine));
    s.client = BLEDevice::createClient();
    s.client->setClientCallbacks(new LinkEvents(t));
  }
  scanner = BLEDevice::getScan();
  scanner->setAdvertisedDeviceCallbacks(&scanEvents, true, true);
  scanner->setActiveScan(true);    // the TAG's name is in its scan response
  scanner->setInterval(100);
  scanner->setWindow(60);
  xTaskCreatePinnedToCore(linkTask, "ble-link", 8192, nullptr, 1, nullptr, 0);
  xTaskCreatePinnedToCore(writerTask, "tag1-tx", 4096, (void *)0, 3, nullptr, 1);
  xTaskCreatePinnedToCore(writerTask, "tag2-tx", 4096, (void *)1, 3, nullptr, 1);
}

bool poll(Event &e) { return events && xQueueReceive(events, &e, 0) == pdTRUE; }

bool send(int t, const char *line) {
  if (t < 0 || t >= cfg::NTAGS || !slots[t].ready) return false;
  OutLine l;
  size_t n = strlen(line);
  if (n > sizeof(l.text) - 1) n = sizeof(l.text) - 1;
  memcpy(l.text, line, n);
  l.text[n++] = '\n';
  l.len = (uint16_t)n;
  return xQueueSend(slots[t].txq, &l, 0) == pdTRUE;
}

bool linked(int t) { return t >= 0 && t < cfg::NTAGS && slots[t].ready; }
void drop(int t) { if (t >= 0 && t < cfg::NTAGS) slots[t].wantDrop = true; }
uint16_t mtu(int t) { return slots[t].ready ? slots[t].client->getMTU() : 0; }
uint32_t writeFailures(int t) { return slots[t].writeFails; }
bool scanning() { return scanOn; }

}  // namespace taglink
