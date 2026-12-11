// BaoBid TAG firmware, XIAO ESP32-C3 side. Step 1: link test.
//
// Sends numbered test lines to the Dabao and checks that each echo comes
// back byte for byte. Pairs with tag/dabao/main.c (step 1).
//
//   XIAO -> Dabao   "T <seq> <payload>"   10 per second, payload 8..60 chars
//   Dabao -> XIAO   "E T <seq> <payload>" echo
//                   "HB ..." / "BTN n" / "BOOT ..." are printed as "D> ..."
//
// USB serial (115200) prints a status line every 2 s and "PASS" once 100
// echoes in a row have come back intact.
//
// A reboot when the TAG's slide switch is turned on (brownout or power-on)
// is normal for this hardware: nothing important lives only in RAM, and
// the sketch simply starts again from scratch.
//
// Wiring: XIAO D6 (TX) -> 1k -> Dabao PB13, XIAO D7 (RX) <- 1k <- Dabao PB14.
// Board: XIAO_ESP32C3, USB CDC On Boot: Enabled.

#include <esp_system.h>

const int DABAO_RX = D7;
const int DABAO_TX = D6;
const uint32_t LINK_BAUD = 115200;
const uint32_t SEND_EVERY_MS = 100;
const uint32_t PASS_AFTER = 100;

uint32_t nextSeq = 1;        // next test line to send
uint32_t expectSeq = 1;      // next echo we expect
uint32_t okCount = 0, badCount = 0, missCount = 0, streak = 0, bestStreak = 0;
uint32_t otherLines = 0;
bool passed = false;
String rxLine;
uint32_t lastSend = 0, lastStatus = 0, lastFromDabao = 0;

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

// Deterministic payload for a sequence number: length 8..60, printable
// characters that walk through the whole ASCII range so a stuck or
// repeated byte shows up as a mismatch.
String payloadFor(uint32_t seq) {
  uint32_t len = 8 + (seq * 7) % 53;
  String p;
  p.reserve(len);
  for (uint32_t i = 0; i < len; i++) {
    char c = (char)(33 + (seq * 13 + i * 31) % 94);   // '!'..'~'
    p += c;
  }
  return p;
}

void sendTest() {
  String line = "T " + String(nextSeq) + " " + payloadFor(nextSeq) + "\n";
  Serial1.print(line);
  nextSeq++;
}

void handleEcho(const String &line) {
  // line = "E T <seq> <payload>"
  int sp1 = line.indexOf(' ', 4);
  if (!line.startsWith("E T ") || sp1 < 0) {
    badCount++; streak = 0;
    Serial.printf("BAD (format): %s\n", line.c_str());
    return;
  }
  uint32_t seq = line.substring(4, sp1).toInt();
  String body = line.substring(sp1 + 1);

  if (seq > expectSeq) {               // echoes that never came back
    missCount += seq - expectSeq;
    streak = 0;
    Serial.printf("MISSING %lu..%lu\n", (unsigned long)expectSeq, (unsigned long)(seq - 1));
  }
  if (seq >= expectSeq) expectSeq = seq + 1;

  if (body == payloadFor(seq)) {
    okCount++; streak++;
    if (streak > bestStreak) bestStreak = streak;
    if (!passed && streak >= PASS_AFTER) {
      passed = true;
      Serial.printf("PASS: %lu echoes in a row came back intact\n", (unsigned long)streak);
    }
  } else {
    badCount++; streak = 0;
    Serial.printf("BAD seq %lu\n  sent: %s\n  got:  %s\n", (unsigned long)seq,
                  payloadFor(seq).c_str(), body.c_str());
  }
}

void setup() {
  Serial.begin(115200);
  Serial1.setRxBufferSize(4096);
  Serial1.begin(LINK_BAUD, SERIAL_8N1, DABAO_RX, DABAO_TX);
  delay(300);
  Serial.printf("\nBaoBid TAG link test (step 1). Reset: %s\n", resetReasonText());
}

void loop() {
  uint32_t now = millis();

  while (Serial1.available()) {
    char c = (char)Serial1.read();
    lastFromDabao = now;
    if (c == '\r') continue;
    if (c != '\n') {
      if (rxLine.length() < 200) rxLine += c;
      continue;
    }
    if (rxLine.length()) {
      if (rxLine.startsWith("E ")) handleEcho(rxLine);
      else { otherLines++; Serial.printf("D> %s\n", rxLine.c_str()); }
    }
    rxLine = "";
  }

  if (now - lastSend >= SEND_EVERY_MS) {
    lastSend = now;
    sendTest();
  }

  if (now - lastStatus >= 2000) {
    lastStatus = now;
    Serial.printf("STATUS sent=%lu ok=%lu bad=%lu missing=%lu streak=%lu best=%lu %s%s\n",
                  (unsigned long)(nextSeq - 1), (unsigned long)okCount,
                  (unsigned long)badCount, (unsigned long)missCount,
                  (unsigned long)streak, (unsigned long)bestStreak,
                  passed ? "PASS" : "running",
                  (now - lastFromDabao > 3000) ? "  (Dabao silent)" : "");
  }
}
