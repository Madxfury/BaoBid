// BaoBid gateway: pins, TAG identities and timings.
#pragma once
#include <Arduino.h>

#define GATEWAY_VERSION "3"

namespace cfg {

// Hardware of the gateway box (same wiring as the old Bid3 gateway).
constexpr int SDA_PIN = 21, SCL_PIN = 22;        // OLED, SH1106 at 0x3C
constexpr int GREEN_PIN = 25, RED_PIN = 26;      // LEDs through 330 ohm
constexpr int BUZZER_PIN = 27;                   // passive buzzer module
constexpr uint8_t GREEN_MAX = 38, RED_MAX = 26;  // PWM duty caps of 255: the LEDs are bright
constexpr uint32_t I2C_HZ = 400000;
constexpr uint32_t USB_BAUD = 115200;

// The TAGs, found by their advertised name and checked by the MAC in HELLO.
constexpr int NTAGS = 2;
struct TagInfo {
  const char *name;      // as the TAG calls itself in HELLO
  const char *advName;   // Bluetooth advertised name
  const char *mac;       // the TAG's XIAO MAC, as sent in HELLO
};
constexpr TagInfo TAGS[NTAGS] = {
  { "TAG 1", "BaoBid TAG 1", "14:63:93:BE:F0:BC" },
  { "TAG 2", "BaoBid TAG 2", "14:63:93:BE:F5:94" },
};

constexpr uint32_t DABAO_SILENT_MS = 5000;     // no Dabao line for this long: TAG switched off
constexpr uint32_t CONNECT_TIMEOUT_MS = 4000;  // one Bluetooth connect attempt
constexpr uint32_t STATUS_EVERY_MS = 10000;    // "GW STATUS" line on USB

}  // namespace cfg
