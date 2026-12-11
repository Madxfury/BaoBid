// Bluetooth links from the gateway to TAG 1 and TAG 2.
//
// The gateway is a BLE central. It scans for the advertised names in
// config.h ("BaoBid TAG 1", "BaoBid TAG 2"), connects, subscribes to the
// Nordic UART Service TX characteristic and writes lines to RX. Lines are
// joined from notification chunks until "\n" (see tag/README.md).
//
// All Bluetooth work runs in its own tasks; the main loop only calls
// send() and poll(), which never block.
#pragma once
#include <Arduino.h>

namespace taglink {

enum Kind : uint8_t {
  LINE,          // text = one line from the TAG, without "\n"
  LINK_UP,       // connected and subscribed; rssi = signal at the last advert
  LINK_DOWN,     // connection lost
  CONNECT_FAIL,  // a connect attempt failed; text = which step
};

struct Event {
  uint8_t tag;   // 0 = TAG 1, 1 = TAG 2
  uint8_t kind;
  int16_t rssi;
  char text[202];
};

void begin();
bool poll(Event &e);                     // next event, false if none
bool send(int tag, const char *line);   // queue a line (no "\n"); false if not linked or queue full
bool linked(int tag);
void drop(int tag);                     // disconnect this TAG (wrong identity)
uint16_t mtu(int tag);
uint32_t writeFailures(int tag);
bool scanning();

}  // namespace taglink
