// BaoBid gateway firmware (the auctioneer's box).
//
// Board: ESP32-WROOM ("ESP32 Dev Module", esp32:esp32:esp32), USB via CH340.
//
// The gateway finds TAG 1 and TAG 2 over Bluetooth by their advertised
// names, connects to both at once, asks each "WHO" and checks the MAC in
// its HELLO. It runs the auction itself: the laptop opens a lot over USB,
// the gateway tells the TAGs, judges every BID in the order it arrives
// (ACK or NAK), tells the other TAG the new price, counts down and closes
// the lot. The OLED, the LEDs and the speaker show what is happening, and
// everything is reported to the laptop.
//
// USB lines (115200 baud), described in full in gateway/README.md.
// Laptop -> gateway:
//   open <price> <step> <seconds> <title>   open the next lot
//   close | cancel | idle | time <seconds>    hammer now, call off, clear result, set time left
//   status | beep | help
//   1 <line> / 2 <line> / * <line>            raw line to TAG 1 / TAG 2 / both (tests)
// Gateway -> laptop:
//   GW ...        the gateway's own messages (GW READY, GW LOT, GW BID, GW CLOSE, ...)
//   1< <line>     line from TAG 1;   1> <line>  line sent to TAG 1
//
// Opening the USB port restarts the gateway (the board's auto-reset
// circuit): an open lot is lost, the TAGs reconnect and go back to WAITING.

#include <esp_system.h>
#include <esp_mac.h>
#include <Preferences.h>
#include "config.h"
#include "auction.h"
#include "tag_link.h"
#include "oled.h"
#include "feedback.h"

using auction::Lot;

enum TagState : uint8_t { SEARCHING, LINKING, LINKED, READY, OFF };
const char *const STATE_WORD[] = { "searching", "linking", "linked", "ready", "off" };
const char *const STATE_SHOWN[] = { "searching...", "linking...", "linked", "READY", "switched OFF" };
const char *const STATE_SHORT[] = { "--", "..", "..", "ok", "OFF" };

struct TagView {
  bool linked = false;
  bool hello = false;
  int rssi = 0;
  uint32_t linkedAt = 0;
  uint32_t lastDabao = 0;    // last line from the Dabao (anything but HELLO)
  uint32_t lines = 0, links = 0, drops = 0, fails = 0, resyncs = 0;
  uint8_t mismatches = 0;    // heartbeats in a row that disagree with the auction
  char st[8] = "";           // Dabao screen state from HB / ST
  TagState state = SEARCHING;
};

TagView tv[cfg::NTAGS];
Lot lot;
Oled oled;
Speaker speaker;
Leds leds;
Preferences prefs;
String usbIn;
bool oledWasReady = false;
uint32_t lastDraw = 0, lastStatus = 0, lastLeftSync = 0;
uint32_t lastShownLeft = 0;
uint32_t resultAt = 0;     // when the lot closed
char payNote[22] = "";     // payment status from the laptop, shown under SOLD
char gatewayMac[18];

// ---------- helpers ----------

void usb(const char *fmt, ...) {
  char buf[256];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  Serial.println(buf);
}

const char *resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "power-on";
    case ESP_RST_EXT:      return "reset-pin";
    case ESP_RST_SW:       return "software";
    case ESP_RST_PANIC:    return "PANIC";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    default:               return "other";
  }
}

TagState computeState(const TagView &v, uint32_t now) {
  if (!v.linked) return SEARCHING;
  if (!v.hello) return LINKING;
  if (v.lastDabao && now - v.lastDabao < cfg::DABAO_SILENT_MS) return READY;
  if (now - v.linkedAt < cfg::DABAO_SILENT_MS) return LINKED;   // Dabao heartbeat not in yet
  return OFF;   // XIAO answers but its Dabao is silent: TAG switched off
}

// Value of "key=" in a line such as "HB 12 st=idle lot=0 ...".
bool field(const char *line, const char *key, char *out, size_t outLen) {
  size_t k = strlen(key);
  for (const char *p = line; (p = strstr(p, key)); p++) {
    if ((p == line || p[-1] == ' ') && p[k] == '=') {
      p += k + 1;
      size_t n = 0;
      while (p[n] && p[n] != ' ' && n + 1 < outLen) { out[n] = p[n]; n++; }
      out[n] = 0;
      return true;
    }
  }
  return false;
}

bool fieldU32(const char *line, const char *key, uint32_t &out) {
  char v[12];
  return field(line, key, v, sizeof(v)) && auction::parseU32(v, 0xFFFFFFFFu, out);
}

bool sendTo(int t, const char *line) {
  if (taglink::send(t, line)) {
    Serial.printf("%d> %s\n", t + 1, line);
    return true;
  }
  usb("GW NOLINK %d %s", t + 1, line);
  return false;
}

void sendf(int t, const char *fmt, ...) {
  char buf[128];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  sendTo(t, buf);
}

// ---------- auction ----------

// Bring one TAG's screen in line with the auction (after it links, boots,
// or a heartbeat shows it missed a line).
void syncTag(int t, uint32_t now) {
  if (!taglink::linked(t)) return;
  tv[t].mismatches = 0;
  switch (lot.phase) {
    case auction::OPEN:
      sendf(t, "LOT %lu %lu %lu %s", lot.id, lot.price, lot.step, lot.title);
      if (lot.leader >= 0) sendf(t, "PRICE %lu %lu %d", lot.id, lot.price, lot.leader == t);
      sendf(t, "LEFT %lu %lu", lot.id, auction::secondsLeft(lot, now));
      break;
    case auction::SOLD:
      sendf(t, "LOT %lu %lu %lu %s", lot.id, lot.price, lot.step, lot.title);
      sendf(t, "CLOSE %lu %s %lu", lot.id, lot.leader == t ? "WON" : "LOST", lot.price);
      break;
    default:
      sendTo(t, "IDLE");
      break;
  }
}

void sendLeftAll(uint32_t now) {
  for (int t = 0; t < cfg::NTAGS; t++)
    if (taglink::linked(t)) sendf(t, "LEFT %lu %lu", lot.id, auction::secondsLeft(lot, now));
  lastLeftSync = now;
}

void openLot(uint32_t price, uint32_t step, uint32_t secs, const String &title, uint32_t now) {
  if (lot.phase == auction::OPEN) {
    usb("GW ERR lot %lu is still open: close or cancel it first", lot.id);
    return;
  }
  uint32_t id = prefs.getUInt("lot", 0) + 1;   // lot numbers keep counting across restarts
  prefs.putUInt("lot", id);
  lot = Lot();
  lot.phase = auction::OPEN;
  lot.id = id;
  lot.start = lot.price = price;
  lot.step = step;
  lot.endsAt = now + secs * 1000u;
  snprintf(lot.title, sizeof(lot.title), "%s", title.c_str());
  lastShownLeft = secs;
  usb("GW LOT %lu open price=%lu step=%lu secs=%lu title=%s", lot.id, lot.price, lot.step, secs, lot.title);
  for (int t = 0; t < cfg::NTAGS; t++) syncTag(t, now);
  lastLeftSync = now;
  speaker.play(TUNE(tunes::LOT_OPEN));
  leds.flashGreen(now, 400);
}

void closeLot(uint32_t now) {
  resultAt = now;
  payNote[0] = 0;
  if (lot.leader >= 0) {
    lot.phase = auction::SOLD;
    usb("GW CLOSE %lu SOLD %d %lu", lot.id, lot.leader + 1, lot.price);
    speaker.play(TUNE(tunes::SOLD));
  } else {
    lot.phase = auction::UNSOLD;
    usb("GW CLOSE %lu UNSOLD %lu", lot.id, lot.price);
    speaker.play(TUNE(tunes::UNSOLD));
  }
  for (int t = 0; t < cfg::NTAGS; t++) syncTag(t, now);
}

void clearLot(const char *why, uint32_t now) {
  usb("GW %s %lu", why, lot.id);
  lot.phase = auction::NONE;
  for (int t = 0; t < cfg::NTAGS; t++) syncTag(t, now);
}

// "BID <lot> <amount> <nonce>" from TAG t.
void onBid(int t, const char *text, uint32_t now) {
  char a[12] = "", b[12] = "", c[12] = "";
  sscanf(text + 4, "%11s %11s %11s", a, b, c);
  uint32_t lotId, amount;
  if (!auction::parseU32(a, auction::MAX_PRICE, lotId) || !auction::parseU32(b, auction::MAX_PRICE, amount)) {
    usb("GW ERR bad BID from TAG %d: %s", t + 1, text);
    return;
  }
  int n = t + 1;
  switch (auction::judge(lot, t, lotId, amount, now)) {
    case auction::ACCEPT:
      lot.price = amount;
      lot.leader = t;
      lot.accepted++;
      sendf(t, "ACK %lu %lu", lot.id, amount);
      for (int o = 0; o < cfg::NTAGS; o++)
        if (o != t && taglink::linked(o)) sendf(o, "PRICE %lu %lu 0", lot.id, lot.price);
      usb("GW BID %lu %d %lu ACK", lot.id, n, amount);
      usb("GW PRICE %lu %lu leader=%d", lot.id, lot.price, n);
      if (t == 0) speaker.play(TUNE(tunes::BID_TAG1));
      else speaker.play(TUNE(tunes::BID_TAG2));
      leds.flashGreen(now, 250);
      break;
    case auction::REPEAT:
      sendf(t, "ACK %lu %lu", lot.id, amount);
      usb("GW BID %lu %d %lu ACK repeat", lot.id, n, amount);
      break;
    case auction::LEADING:
      sendf(t, "PRICE %lu %lu 1", lot.id, lot.price);
      lot.refused++;
      usb("GW BID %lu %d %lu NAK leading %lu", lot.id, n, amount, lot.price);
      break;
    case auction::STALE:
      sendf(t, "NAK %lu stale %lu", lot.id, lot.price);
      lot.refused++;
      usb("GW BID %lu %d %lu NAK stale %lu", lot.id, n, amount, lot.price);
      speaker.play(TUNE(tunes::REFUSED));
      leds.flashRed(now, 250);
      break;
    case auction::CLOSED:
      sendf(t, "NAK %lu closed", lotId);
      usb("GW BID %lu %d %lu NAK closed", lotId, n, amount);
      break;
  }
}

// Does TAG t's heartbeat agree with the auction? Two disagreeing heartbeats
// in a row (one can cross an ACK or PRICE in flight) and it gets synced.
void checkHeartbeat(int t, const char *text, uint32_t now) {
  char st[8] = "";
  uint32_t hbLot = 0, hbPrice = 0, hbLead = 0, hbLeft = 0;
  field(text, "st", st, sizeof(st));
  fieldU32(text, "lot", hbLot);
  fieldU32(text, "price", hbPrice);
  fieldU32(text, "lead", hbLead);
  fieldU32(text, "left", hbLeft);
  bool ok;
  switch (lot.phase) {
    case auction::OPEN: {
      if (!strcmp(st, "pending")) { ok = true; break; }   // a bid of its own is on the way
      int32_t drift = (int32_t)hbLeft - (int32_t)auction::secondsLeft(lot, now);
      ok = !strcmp(st, "open") && hbLot == lot.id && hbPrice == lot.price &&
           hbLead == (uint32_t)(lot.leader == t) && drift >= -2 && drift <= 2;
      break;
    }
    case auction::SOLD:
      ok = hbLot == lot.id && !strcmp(st, lot.leader == t ? "won" : "lost");
      break;
    default:
      ok = !strcmp(st, "idle");
      break;
  }
  TagView &v = tv[t];
  if (ok) { v.mismatches = 0; return; }
  if (++v.mismatches < 2) return;
  v.resyncs++;
  usb("GW RESYNC %d (%s)", t + 1, text);
  syncTag(t, now);
}

// ---------- TAG events ----------

void onTagLine(int t, const char *text, uint32_t now) {
  TagView &v = tv[t];
  v.lines++;
  Serial.printf("%d< %s\n", t + 1, text);

  if (!strncmp(text, "HELLO ", 6)) {          // "HELLO TAG 1 14:63:93:BE:F0:BC", from the XIAO
    const char *mac = strrchr(text, ' ') + 1;
    String name(text + 6);
    name = name.substring(0, mac - 1 - (text + 6));
    if (name == cfg::TAGS[t].name && !strcasecmp(mac, cfg::TAGS[t].mac)) {
      bool first = !v.hello;
      v.hello = true;
      if (first) {
        usb("GW HELLO %d %s", t + 1, mac);
        syncTag(t, now);
      }
    } else {
      usb("GW WRONG %d got \"%s\", expected %s %s; dropping it", t + 1, text + 6, cfg::TAGS[t].name, cfg::TAGS[t].mac);
      taglink::drop(t);
    }
    return;
  }

  v.lastDabao = now;
  if (!v.hello) return;   // nothing from an unchecked TAG counts
  if (!strncmp(text, "BID ", 4)) {
    onBid(t, text, now);
  } else if (!strncmp(text, "HB ", 3)) {
    field(text, "st", v.st, sizeof(v.st));
    checkHeartbeat(t, text, now);
  } else if (!strncmp(text, "ST ", 3)) {
    const char *s = text + 3;
    size_t n = 0;
    while (s[n] && s[n] != ' ' && n + 1 < sizeof(v.st)) { v.st[n] = s[n]; n++; }
    v.st[n] = 0;
  } else if (!strncmp(text, "BOOT ", 5)) {
    syncTag(t, now);    // the Dabao just started (TAG switched on)
  }
}

void onTagEvent(const taglink::Event &e, uint32_t now) {
  int t = e.tag;
  TagView &v = tv[t];
  switch (e.kind) {
    case taglink::LINE:
      onTagLine(t, e.text, now);
      break;
    case taglink::LINK_UP:
      v.linked = true;
      v.hello = false;
      v.linkedAt = now;
      v.lastDabao = 0;
      v.mismatches = 0;
      v.st[0] = 0;
      v.rssi = e.rssi;
      v.links++;
      usb("GW LINK %d up rssi=%d", t + 1, e.rssi);
      sendTo(t, "WHO");
      if (t == 0) speaker.play(TUNE(tunes::LINK_TAG1));
      else speaker.play(TUNE(tunes::LINK_TAG2));
      break;
    case taglink::LINK_DOWN:
      v.linked = false;
      v.hello = false;
      v.drops++;
      usb("GW LINK %d down", t + 1);
      speaker.play(TUNE(tunes::LINK_DOWN));
      leds.flashRed(now, 600);
      break;
    case taglink::CONNECT_FAIL:
      v.fails++;
      usb("GW LINK %d fail %s", t + 1, e.text);
      break;
  }
}

// ---------- laptop (USB) ----------

const char *phaseWord() {
  switch (lot.phase) {
    case auction::OPEN: return "open";
    case auction::SOLD: return "sold";
    case auction::UNSOLD: return "unsold";
    default: return "none";
  }
}

void printLot(uint32_t now) {
  usb("GW LOT %lu %s price=%lu step=%lu leader=%d left=%lu accepted=%lu refused=%lu title=%s", lot.id, phaseWord(),
      lot.price, lot.step, lot.leader + 1, auction::secondsLeft(lot, now), lot.accepted, lot.refused, lot.title);
}

void printStatus(uint32_t now) {
  for (int t = 0; t < cfg::NTAGS; t++) {
    const TagView &v = tv[t];
    usb("GW TAG %d %s hello=%d st=%s rssi=%d mtu=%u lines=%lu links=%lu drops=%lu fails=%lu resyncs=%lu wfail=%lu",
        t + 1, STATE_WORD[v.state], v.hello, v.st[0] ? v.st : "-", v.rssi, taglink::mtu(t),
        (unsigned long)v.lines, (unsigned long)v.links, (unsigned long)v.drops, (unsigned long)v.fails,
        (unsigned long)v.resyncs, (unsigned long)taglink::writeFailures(t));
  }
  printLot(now);
  usb("GW STATUS up=%lu oled=%d tag1=%s tag2=%s lot=%s heap=%lu scan=%d", (unsigned long)(now / 1000), oled.ready,
      STATE_WORD[tv[0].state], STATE_WORD[tv[1].state], phaseWord(), (unsigned long)ESP.getFreeHeap(),
      taglink::scanning());
}

// "open <price> <step> <seconds> <title...>"
void cmdOpen(const String &args, uint32_t now) {
  char p[12] = "", s[12] = "", d[12] = "";
  int used = 0;
  sscanf(args.c_str(), "%11s %11s %11s %n", p, s, d, &used);
  uint32_t price, step, secs;
  String title = used ? args.substring(used) : String();
  title.trim();
  bool ok = auction::parseU32(p, auction::MAX_PRICE, price) && auction::parseU32(s, auction::MAX_PRICE, step) &&
            step > 0 && price <= auction::MAX_PRICE - step && auction::parseU32(d, auction::MAX_SECONDS, secs) &&
            secs >= 5 && title.length() > 0;
  for (size_t i = 0; ok && i < title.length(); i++)
    if (title[i] < 32 || title[i] > 126) ok = false;
  if (!ok) {
    usb("GW ERR usage: open <price> <step> <seconds 5..86400> <title>");
    return;
  }
  if (title.length() > auction::TITLE_MAX) title = title.substring(0, auction::TITLE_MAX);
  openLot(price, step, secs, title, now);
}

void onUsbLine(String line, uint32_t now) {
  line.trim();
  if (!line.length()) return;
  if (line.length() >= 2 && line[1] == ' ' && (line[0] == '1' || line[0] == '2' || line[0] == '*')) {
    String body = line.substring(2);
    for (int t = 0; t < cfg::NTAGS; t++)
      if (line[0] == '*' || line[0] - '1' == t) sendTo(t, body.c_str());
    return;
  }
  int sp = line.indexOf(' ');
  String cmd = sp < 0 ? line : line.substring(0, sp);
  String args = sp < 0 ? String() : line.substring(sp + 1);
  args.trim();

  if (cmd == "open") { cmdOpen(args, now); return; }
  if (cmd == "close") {
    if (lot.phase == auction::OPEN) closeLot(now);
    else usb("GW ERR no lot open");
    return;
  }
  if (cmd == "cancel") {
    if (lot.phase == auction::OPEN) clearLot("CANCEL", now);
    else usb("GW ERR no lot open");
    return;
  }
  if (cmd == "idle") {
    if (lot.phase == auction::OPEN) usb("GW ERR lot %lu is open: close or cancel it", lot.id);
    else clearLot("IDLE", now);
    return;
  }
  if (cmd == "time") {
    uint32_t secs;
    if (lot.phase != auction::OPEN) { usb("GW ERR no lot open"); return; }
    if (!auction::parseU32(args.c_str(), auction::MAX_SECONDS, secs) || secs < 1) { usb("GW ERR usage: time <seconds>"); return; }
    lot.endsAt = now + secs * 1000u;
    usb("GW LEFT %lu %lu", lot.id, secs);
    sendLeftAll(now);
    return;
  }
  if (cmd == "award") {         // "award <tag> <price>": the winner did not pay; the lot goes to the runner-up
    uint32_t n, price;
    int sp2 = args.indexOf(' ');
    if (lot.phase != auction::SOLD || sp2 < 0 || !auction::parseU32(args.substring(0, sp2).c_str(), cfg::NTAGS, n) || n < 1 ||
        !auction::parseU32(args.substring(sp2 + 1).c_str(), auction::MAX_PRICE, price)) {
      usb("GW ERR usage: award <tag> <price>, after a lot is SOLD");
      return;
    }
    lot.leader = (int)n - 1;
    lot.price = price;
    payNote[0] = 0;
    usb("GW AWARD %lu %lu %lu", lot.id, n, price);
    for (int t = 0; t < cfg::NTAGS; t++) syncTag(t, now);
    return;
  }
  if (cmd == "paynote") {       // "paynote <text>": the laptop's payment status for the gateway screen
    snprintf(payNote, sizeof(payNote), "%s", args.c_str());
    return;
  }
  if (cmd == "status") { printStatus(now); return; }
  if (cmd == "beep") {
    speaker.play(TUNE(tunes::TEST));
    leds.flashGreen(now, 500);
    leds.flashRed(now, 250);
    if (!oled.ready) usb("GW NOTE speaker is off: slide switch OFF");
    return;
  }
  if (cmd == "help") {
    usb("GW HELP open <price> <step> <seconds> <title> | close | cancel | idle | time <seconds> | award <tag> <price> | paynote <text> | status | beep | 1|2|* <line>");
    return;
  }
  usb("GW ERR unknown command: %s", line.c_str());
}

void readUsb(uint32_t now) {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') { onUsbLine(usbIn, now); usbIn = ""; continue; }
    if (usbIn.length() < 250) usbIn += c;
  }
}

// ---------- screen, LEDs ----------

void header(const char *left, const char *right) {
  oled.fillPage(0, 0xFF);
  oled.text(0, 2, left, true);
  if (right) oled.text(0, 126 - Oled::width(right), right, true);
}

void centeredBig(int page, const char *s) {
  int w = 12 * (int)strlen(s);
  oled.big(page, w < 128 ? (128 - w) / 2 : 0, s);
}

void centered(int page, const char *s, bool invert = false) {
  int w = Oled::width(s);
  oled.text(page, w < 128 ? (128 - w) / 2 : 0, s, invert);
}

// The lot title's first 21 characters (one OLED row).
void titleRow(int page) {
  char row[22];
  size_t n = 0;
  while (n < 21 && lot.title[n]) { row[n] = lot.title[n]; n++; }
  row[n] = 0;
  oled.text(page, 0, row);
}

void drawIdle(uint32_t now) {
  header("BaoBid GATEWAY", "v" GATEWAY_VERSION);
  for (int t = 0; t < cfg::NTAGS; t++) {
    const TagView &v = tv[t];
    int page = 2 + 2 * t;
    int x = oled.text(page, 0, cfg::TAGS[t].name) + 6;
    oled.text(page, x, STATE_SHOWN[v.state], v.state == READY);
    if (v.state == OFF) oled.text(page + 1, 0, "  slide switch ON?");
  }
  centered(7, "waiting for a lot");
}

void drawOpen(uint32_t now) {
  char l[24], r[12];
  uint32_t left = auction::secondsLeft(lot, now);
  snprintf(l, sizeof(l), "LOT %lu", lot.id);
  if (left) snprintf(r, sizeof(r), "%lu:%02lu", left / 60, left % 60);
  else snprintf(r, sizeof(r), "closing");
  header(l, r);
  titleRow(1);
  snprintf(l, sizeof(l), "%lu", lot.price);
  centeredBig(3, l);
  if (lot.leader >= 0) {
    snprintf(l, sizeof(l), " %s LEADS ", cfg::TAGS[lot.leader].name);
    centered(5, l, true);
  } else {
    centered(5, "no bids yet");
  }
  snprintf(l, sizeof(l), "next %lu", lot.price + lot.step);
  oled.text(7, 0, l);
  snprintf(l, sizeof(l), "T1 %s T2 %s", STATE_SHORT[tv[0].state], STATE_SHORT[tv[1].state]);
  oled.text(7, 128 - Oled::width(l), l);
}

void drawResult(uint32_t now) {
  char l[24];
  snprintf(l, sizeof(l), "LOT %lu", lot.id);
  header(l, lot.phase == auction::SOLD ? "SOLD" : "UNSOLD");
  titleRow(1);
  if (lot.phase == auction::SOLD) {
    snprintf(l, sizeof(l), "%lu", lot.price);
    centeredBig(2, l);
    centered(4, "to");
    centeredBig(5, cfg::TAGS[lot.leader].name);
    if (payNote[0]) centered(7, payNote);
  } else {
    centeredBig(3, "UNSOLD");
    snprintf(l, sizeof(l), "no bids at %lu", lot.price);
    centered(6, l);
  }
}

void draw(uint32_t now) {
  oled.clear();
  if (lot.phase == auction::OPEN) drawOpen(now);
  else if (lot.phase == auction::NONE) drawIdle(now);
  else drawResult(now);
}

void updateLeds(uint32_t now) {
  if (!oled.ready) { leds.set(0, 0); return; }   // switch OFF: the box looks off
  int ready = 0;
  for (const TagView &v : tv) ready += v.state == READY;
  uint8_t g = 0, r = 0;
  switch (lot.phase) {
    case auction::OPEN: {
      uint32_t left = auction::secondsLeft(lot, now);
      g = (now % 1000) < 120 ? 255 : 40;                        // heartbeat while bidding
      if (left <= 10) r = ((lot.endsAt - now) % 1000) < 200 ? 255 : 0;   // last 10 seconds
      break;
    }
    case auction::SOLD:
      g = 255;
      break;
    case auction::UNSOLD:
      r = now - resultAt < 3000 ? 255 : 0;
      break;
    default:
      if (ready == cfg::NTAGS) g = 255;
      else if (ready) g = (now / 500) % 2 ? 255 : 0;
      break;
  }
  if (lot.phase != auction::SOLD && ready < cfg::NTAGS && (now % 2000) < 150) r = 255;   // a TAG missing
  if (leds.greenFlash(now)) g = 255;
  if (leds.redFlash(now)) r = 255;
  leds.set(g, r);
}

// ---------- setup / loop ----------

void setup() {
  Serial.setRxBufferSize(1024);
  Serial.setTxBufferSize(4096);
  Serial.begin(cfg::USB_BAUD);
  prefs.begin("baobid", false);
  leds.begin();
  speaker.begin();
  oled.begin();

  uint8_t mac[6];
  esp_efuse_mac_get_default(mac);
  snprintf(gatewayMac, sizeof(gatewayMac), "%02X:%02X:%02X:%02X:%02X:%02X", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  Serial.println();
  usb("GW READY baobid-gateway %s mac=%s reset=%s last_lot=%lu", GATEWAY_VERSION, gatewayMac, resetReason(),
      (unsigned long)prefs.getUInt("lot", 0));
  taglink::begin();
}

void loop() {
  uint32_t now = millis();

  // Close first, so no bid is taken after the time is up.
  if (lot.phase == auction::OPEN && auction::timeUp(lot, now)) closeLot(now);

  taglink::Event e;
  for (int i = 0; i < 10 && taglink::poll(e); i++) onTagEvent(e, now);
  readUsb(now);

  for (int t = 0; t < cfg::NTAGS; t++) {
    TagState s = computeState(tv[t], now);
    if (s != tv[t].state) {
      tv[t].state = s;
      usb("GW TAG %d %s", t + 1, STATE_WORD[s]);
    }
  }

  if (lot.phase == auction::OPEN) {
    uint32_t left = auction::secondsLeft(lot, now);
    if (left != lastShownLeft) {
      lastShownLeft = left;
      if (left && left <= 5) speaker.play(TUNE(tunes::TICK));
      if (left && (left % 10 == 0 || left <= 5)) usb("GW LEFT %lu %lu", lot.id, left);
    }
    if (now - lastLeftSync >= 10000) sendLeftAll(now);   // keep the TAG countdowns in step
  }

  if (oled.service(now)) {
    speaker.play(TUNE(tunes::START));
    lastDraw = 0;
  }
  if (oled.ready != oledWasReady) {
    oledWasReady = oled.ready;
    usb("GW OLED %s", oled.ready ? "on" : "off");
  }
  if (now - lastDraw >= 100) {
    lastDraw = now;
    draw(now);
  }
  speaker.tick(now, oled.ready);
  updateLeds(now);

  if (now - lastStatus >= cfg::STATUS_EVERY_MS) {
    lastStatus = now;
    usb("GW STATUS up=%lu oled=%d tag1=%s tag2=%s lot=%s", (unsigned long)(now / 1000), oled.ready,
        STATE_WORD[tv[0].state], STATE_WORD[tv[1].state], phaseWord());
  }
  delay(1);
}
