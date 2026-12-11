// Speaker tunes and the two LEDs, both driven from the main loop without
// blocking it.
//
// The speaker is a passive buzzer module on GPIO27, powered through the
// slide switch together with the OLED, so it only plays while the OLED
// answers. It runs on LEDC channel 8 (the other timer group), so changing
// its pitch never changes the LEDs' 5 kHz PWM on channels 0 and 1.
#pragma once
#include <Arduino.h>
#include "config.h"

struct Note {
  uint16_t hz;   // 0 = rest
  uint16_t ms;
};

namespace tunes {
const Note START[]     = { {1047, 80}, {1319, 80}, {1568, 140} };
const Note LINK_TAG1[] = { {1568, 60}, {0, 50}, {2093, 90} };
const Note LINK_TAG2[] = { {1568, 60}, {0, 50}, {2093, 60}, {0, 50}, {2093, 60} };
const Note LINK_DOWN[] = { {784, 90}, {0, 40}, {523, 160} };
const Note TEST[]      = { {523, 120}, {659, 120}, {784, 120}, {1047, 240} };
const Note LOT_OPEN[]  = { {1047, 90}, {0, 40}, {1319, 90}, {0, 40}, {1568, 160} };
const Note BID_TAG1[]  = { {1319, 45}, {1760, 80} };            // TAG 1 and TAG 2 sound different,
const Note BID_TAG2[]  = { {1568, 45}, {2093, 80} };            // so the auctioneer hears who bid
const Note REFUSED[]   = { {330, 110} };
const Note TICK[]      = { {2000, 20} };                        // each of the last 5 seconds
const Note SOLD[]      = { {784, 110}, {1047, 110}, {1319, 110}, {1568, 320} };
const Note UNSOLD[]    = { {523, 200}, {0, 40}, {392, 320} };
}  // namespace tunes

#define TUNE(t) (t), (uint8_t)(sizeof(t) / sizeof((t)[0]))

class Speaker {
 public:
  void begin() {
    attached_ = ledcAttachChannel(cfg::BUZZER_PIN, 2000, 10, 8);
    if (attached_) ledcWrite(cfg::BUZZER_PIN, 0);
  }

  // Queue a tune; up to 4 wait their turn, more are dropped.
  void play(const Note *notes, uint8_t count) {
    if (queued_ >= 4) return;
    queue_[(head_ + queued_) % 4] = { notes, count };
    queued_++;
  }

  void stop() {
    queued_ = 0;
    cur_ = { nullptr, 0 };
    tone(0);
  }

  void tick(uint32_t now, bool powered) {
    if (!powered) { if (cur_.notes || queued_) stop(); return; }
    if (cur_.notes && (int32_t)(now - noteEnd_) < 0) return;
    if (cur_.notes && ++index_ < cur_.count) {
      startNote(now);
      return;
    }
    cur_ = { nullptr, 0 };
    if (!queued_) { tone(0); return; }
    cur_ = queue_[head_];
    head_ = (head_ + 1) % 4;
    queued_--;
    index_ = 0;
    startNote(now);
  }

  bool busy() const { return cur_.notes != nullptr; }

 private:
  struct Tune { const Note *notes; uint8_t count; };
  Tune queue_[4];
  Tune cur_ = { nullptr, 0 };
  uint8_t head_ = 0, queued_ = 0, index_ = 0;
  uint32_t noteEnd_ = 0;
  uint16_t hz_ = 0;
  bool attached_ = false;

  void startNote(uint32_t now) {
    const Note &n = cur_.notes[index_];
    tone(n.hz);
    noteEnd_ = now + n.ms;
  }

  void tone(uint16_t hz) {
    if (!attached_ || hz == hz_) return;
    hz_ = hz;
    if (hz) ledcWriteTone(cfg::BUZZER_PIN, hz);
    else ledcWrite(cfg::BUZZER_PIN, 0);
  }
};

class Leds {
 public:
  void begin() {
    ok_ = ledcAttachChannel(cfg::GREEN_PIN, 5000, 8, 0) && ledcAttachChannel(cfg::RED_PIN, 5000, 8, 1);
    set(0, 0);
  }

  // Brightness 0..255 of each LED's (already dimmed) maximum.
  void set(uint8_t green, uint8_t red) {
    if (!ok_) return;
    uint8_t g = (uint16_t)green * cfg::GREEN_MAX / 255;
    uint8_t r = (uint16_t)red * cfg::RED_MAX / 255;
    if (g != g_) { ledcWrite(cfg::GREEN_PIN, g); g_ = g; }
    if (r != r_) { ledcWrite(cfg::RED_PIN, r); r_ = r; }
  }

  void flashGreen(uint32_t now, uint32_t ms) { greenUntil_ = now + ms; }
  void flashRed(uint32_t now, uint32_t ms) { redUntil_ = now + ms; }
  bool greenFlash(uint32_t now) const { return (int32_t)(greenUntil_ - now) > 0; }
  bool redFlash(uint32_t now) const { return (int32_t)(redUntil_ - now) > 0; }

 private:
  bool ok_ = false;
  uint8_t g_ = 255, r_ = 255;
  uint32_t greenUntil_ = 0, redUntil_ = 0;
};
