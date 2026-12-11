// The auction rules, kept apart from Bluetooth, USB and the screen.
//
// One lot at a time. A lot opens at a start price with a fixed step; the
// next bid is always price + step (the TAG shows exactly that amount, and
// only a BID press sends it). The gateway is the only judge: bids are
// taken in the order they reach it, and when the time is up the lot is
// sold to the leader, or unsold if nobody bid.
#pragma once
#include <Arduino.h>

namespace auction {

constexpr uint32_t MAX_PRICE = 1000000000u;   // same limit as the TAG
constexpr uint32_t MAX_SECONDS = 86400u;      // same limit as the TAG's countdown
constexpr size_t TITLE_MAX = 42;              // what fits on the TAG's two title rows

enum Phase : uint8_t {
  NONE,     // no lot: TAGs show WAITING
  OPEN,     // bidding
  SOLD,     // closed with a winner; result stays on the screens until the next lot or "idle"
  UNSOLD,   // closed without bids
};

struct Lot {
  Phase phase = NONE;
  uint32_t id = 0;
  uint32_t start = 0, step = 0;
  uint32_t price = 0;          // highest accepted bid, or the start price
  int leader = -1;             // TAG index holding the highest bid, -1 = none yet
  uint32_t endsAt = 0;         // millis() when bidding ends
  uint32_t accepted = 0, refused = 0;
  char title[TITLE_MAX + 1] = "";
};

enum Verdict : uint8_t {
  ACCEPT,    // amount = price + step from a TAG that is not leading
  REPEAT,    // the leader sent its winning amount again (it missed our ACK): ACK again
  LEADING,   // the leader bid above itself; refused, it is told it leads
  STALE,     // another bid got in first; refused with the current price
  CLOSED,    // no such lot open, or its time is up
};

inline bool timeUp(const Lot &lot, uint32_t now) { return (int32_t)(now - lot.endsAt) >= 0; }

inline uint32_t secondsLeft(const Lot &lot, uint32_t now) {
  if (lot.phase != OPEN || timeUp(lot, now)) return 0;
  return (lot.endsAt - now + 999u) / 1000u;
}

inline Verdict judge(const Lot &lot, int tag, uint32_t lotId, uint32_t amount, uint32_t now) {
  if (lot.phase != OPEN || lotId != lot.id || timeUp(lot, now)) return CLOSED;
  if (lot.leader == tag) return amount == lot.price ? REPEAT : LEADING;
  if (amount == lot.price + lot.step) return ACCEPT;
  return STALE;
}

// Parse a decimal number with no sign, at most `max`.
inline bool parseU32(const char *s, uint32_t max, uint32_t &out) {
  if (!s || !*s) return false;
  uint64_t v = 0;
  for (; *s; s++) {
    if (*s < '0' || *s > '9') return false;
    v = v * 10 + (uint32_t)(*s - '0');
    if (v > max) return false;
  }
  out = (uint32_t)v;
  return true;
}

}  // namespace auction
