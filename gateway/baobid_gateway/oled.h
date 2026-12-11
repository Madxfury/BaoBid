// SH1106 128x64 OLED on I2C, without blocking the main loop.
//
// The gateway's slide switch powers the OLED (and the speaker), so the
// display can vanish and come back at any time. While it does not answer
// on I2C the gateway probes it twice a second and treats the switch as
// OFF; once it answers steadily it is set up again and redrawn.
//
// Drawing goes into a framebuffer (8 pages of 128 columns). service()
// sends at most one changed page per call (about 3 ms at 400 kHz), so a
// full redraw never stalls the loop that answers bids.
#pragma once
#include <Arduino.h>
#include <Wire.h>
#include <driver/gpio.h>
#include "config.h"
#include "font5x7.h"

class Oled {
 public:
  uint8_t fb[8][128];
  bool ready = false;
  uint8_t address = 0;
  uint32_t lost = 0;      // times the display went away (switch OFF or fault)

  void begin() {
    memset(fb, 0, sizeof(fb));
    startBus();
  }

  // Call every loop pass. Returns true when the display just (re)appeared.
  bool service(uint32_t now) {
    if (!ready) return probe(now);
    for (int i = 0; i < 8; i++) {
      int page = (nextPage_ + i) & 7;
      if (sentOk_[page] && !memcmp(fb[page], sent_[page], 128)) continue;
      nextPage_ = (page + 1) & 7;
      if (!sendPage(page)) {
        ready = false;
        lost++;
        return false;
      }
      memcpy(sent_[page], fb[page], 128);
      sentOk_[page] = true;
      if (!displayOn_ && allSent()) {
        uint8_t on = 0xAF;
        if (!command(&on, 1)) { ready = false; lost++; return false; }
        displayOn_ = true;
      }
      return false;
    }
    return false;
  }

  // ---- drawing ----
  void clear() { memset(fb, 0, sizeof(fb)); }

  // 5x7 text on one page (text row 0..7); returns the x after the text.
  int text(int page, int x, const char *s, bool invert = false) {
    for (; *s && x < 128; s++) {
      uint8_t ch = (uint8_t)*s;
      if (ch < 32 || ch > 126) ch = '?';
      for (int i = 0; i < 6 && x < 128; i++, x++) {
        uint8_t col = i < 5 ? FONT5X7[ch - 32][i] : 0;
        fb[page][x] = invert ? (uint8_t)~col : col;
      }
    }
    return x;
  }

  // Twice-size text over two pages (page and page + 1), 12 px per character.
  int big(int page, int x, const char *s) {
    for (; *s && x < 128; s++) {
      uint8_t ch = (uint8_t)*s;
      if (ch < 32 || ch > 126) ch = '?';
      for (int i = 0; i < 6; i++) {
        uint8_t col = i < 5 ? FONT5X7[ch - 32][i] : 0;
        uint16_t v = 0;
        for (int b = 0; b < 8; b++)
          if (col & (1 << b)) v |= 3u << (2 * b);
        for (int k = 0; k < 2 && x < 128; k++, x++) {
          fb[page][x] = v & 0xFF;
          fb[page + 1][x] = v >> 8;
        }
      }
    }
    return x;
  }

  static int width(const char *s) { return 6 * (int)strlen(s); }

  void fillPage(int page, uint8_t v) { memset(fb[page], v, 128); }
  void hline(int page, uint8_t bits) { for (int x = 0; x < 128; x++) fb[page][x] |= bits; }

 private:
  uint8_t sent_[8][128];
  bool sentOk_[8] = {};
  bool displayOn_ = false;
  int nextPage_ = 0;
  bool busUp_ = false;
  bool candidate_ = false;
  uint32_t lastProbe_ = 0, stableSince_ = 0, lastRestart_ = 0;

  void startBus() {
    busUp_ = Wire.begin(cfg::SDA_PIN, cfg::SCL_PIN, cfg::I2C_HZ);
    // The OLED module has its own pull-ups on the switched supply. The
    // ESP32's must stay off so they never feed the OLED while switched OFF.
    gpio_pullup_dis((gpio_num_t)cfg::SDA_PIN);
    gpio_pullup_dis((gpio_num_t)cfg::SCL_PIN);
    if (busUp_) Wire.setTimeOut(12);
  }

  bool ping(uint8_t a) {
    Wire.beginTransmission(a);
    return Wire.endTransmission() == 0;
  }

  bool send(uint8_t control, const uint8_t *bytes, size_t n) {
    Wire.beginTransmission(address);
    Wire.write(control);
    Wire.write(bytes, n);
    return Wire.endTransmission() == 0;
  }
  bool command(const uint8_t *c, size_t n) { return send(0x00, c, n); }

  bool sendPage(int page) {
    const uint8_t cursor[] = { (uint8_t)(0xB0 | page), 0x02, 0x10 };   // SH1106 RAM starts at column 2
    if (!command(cursor, sizeof(cursor))) return false;
    for (int x = 0; x < 128; x += 32)
      if (!send(0x40, fb[page] + x, 32)) return false;
    return true;
  }

  bool allSent() {
    for (bool ok : sentOk_) if (!ok) return false;
    return true;
  }

  bool probe(uint32_t now) {
    if (now - lastProbe_ < 250) return false;
    lastProbe_ = now;
    if (!busUp_) startBus();
    uint8_t found = ping(0x3C) ? 0x3C : ping(0x3D) ? 0x3D : 0;
    if (!found) {
      candidate_ = false;
      if (now - lastRestart_ >= 2000) {     // free a stuck bus now and then
        lastRestart_ = now;
        Wire.end();
        busUp_ = false;
        startBus();
      }
      return false;
    }
    // Wait until it has answered steadily for 0.5 s: the supply is settling
    // right after the switch is turned ON.
    if (!candidate_ || found != address) {
      candidate_ = true;
      address = found;
      stableSince_ = now;
      return false;
    }
    if (now - stableSince_ < 500) return false;
    // Display off while set up; turned on after the first full frame.
    const uint8_t init[] = { 0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0xA1, 0xC8,
                             0xDA, 0x12, 0x81, 0x70, 0xA4, 0xA6, 0xAD, 0x8B, 0xD9, 0x22, 0xDB, 0x35 };
    if (!command(init, sizeof(init))) { candidate_ = false; return false; }
    for (bool &ok : sentOk_) ok = false;
    displayOn_ = false;
    ready = true;
    return true;
  }
};
