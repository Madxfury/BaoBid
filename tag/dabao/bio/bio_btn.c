/*
 * bio_btn.c: a BIO core watches the BID button as a second witness.
 *
 * #included by main.c after the Timer0 button code.
 *
 * The Baochip has four small RISC-V cores of its own for I/O, the BIO.
 * Core 0 runs the program below. It reads the BID pin (PB4 is BIO pin 4)
 * on its own clock, debounces it with the same press and release times as
 * the CPU (2 ms low makes a press, 30 ms high a release) and pushes a press
 * count into FIFO 0 at every press.
 *
 * The CPU's 1 ms Timer0 interrupt still decides what a press is: nothing a
 * bid or a payment needs waits on the BIO. The main loop compares the two
 * counts. They agree when both saw every press; a gap that lasts 500 ms is
 * a disagreement. Three disagreements and the BIO watcher is stopped and the
 * pin handed back to GPIO, so a fault here can never cost the TAG its button.
 *
 * The pin never becomes an output: the program clears its direction bit
 * first, and the BIO drives nothing while its direction is clear. The GPIO
 * input register reads the pad directly (iox.sv), so the CPU's own reads of
 * the pin work the same with the pin handed to the BIO. PB4's AF1 is a
 * camera data input, which marks itself connected, so the pad keeps its
 * pull-up (soc_ifsub.sv, ifsub1_intf.sv).
 *
 * Source of the program (assembled for rv32i, x16 to x31 are the BIO's
 * I/O registers: x16 pushes FIFO 0, x17 pops FIFO 1, x21 reads the pins,
 * x25 clears direction bits, x26 is the pin mask, x31 the clock count).
 * Simulated against a bouncing waveform before it went in: 5 presses in,
 * 5 counts out, a 0.5 ms glitch ignored.
 */

#include "hardware/bio.h"

#define BIOB_PIN        4u            /* PB4 = BIO pin 4 = the BID button */
#define BIOB_FCLK       350000000u    /* the BIO clock boot1 hands over */
#define BIOB_PRESS_MS   2u            /* same as the ISR's PRESS_TICKS */
#define BIOB_RELEASE_MS 30u           /* same as the ISR's RELEASE_TICKS */
#define BIOB_GAP_MS     500u          /* counts may differ this long */
#define BIOB_MAX_DISAGREE 3u

static const uint32_t biob_code[] = {
    0x01000793,  /* 000: addi x15, x0, 16         pin 4                          */
    0x00078D33,  /* 004: add x26, x15, x0         mask: pin 4 only               */
    0x00078CB3,  /* 008: add x25, x15, x0         pin 4 is an input              */
    0x00088533,  /* 00C: add x10, x17, x0         press clocks, from the CPU     */
    0x00088433,  /* 010: add x8, x17, x0          release clocks, from the CPU   */
    0xFFF00593,  /* 014: addi x11, x0, -1                                        */
    0x0025D593,  /* 018: srli x11, x11, 2         30-bit clock mask              */
    0x00078633,  /* 01C: add x12, x15, x0         stable level: released         */
    0x000786B3,  /* 020: add x13, x15, x0         level being timed              */
    0x00BFF733,  /* 024: and x14, x31, x11        since                          */
    0x00000493,  /* 028: addi x9, x0, 0           presses                        */
    0x00FAF2B3,  /* 02C: and x5, x21, x15     loop: sample pin 4                 */
    0x00D28863,  /* 030: beq x5, x13, same                                       */
    0x000286B3,  /* 034: add x13, x5, x0          changed: time it again         */
    0x00BFF733,  /* 038: and x14, x31, x11                                       */
    0xFF1FF06F,  /* 03C: jal x0, loop                                            */
    0xFEC686E3,  /* 040: beq x13, x12, loop   same: already stable               */
    0x00BFF333,  /* 044: and x6, x31, x11                                        */
    0x40E30333,  /* 048: sub x6, x6, x14                                         */
    0x00B37333,  /* 04C: and x6, x6, x11          clocks at this level           */
    0x000403B3,  /* 050: add x7, x8, x0           high: release time             */
    0x00069463,  /* 054: bne x13, x0, check                                      */
    0x000503B3,  /* 058: add x7, x10, x0          low: press time                */
    0xFC7368E3,  /* 05C: bltu x6, x7, loop    check                              */
    0x00068633,  /* 060: add x12, x13, x0         it held: new stable level      */
    0xFC0614E3,  /* 064: bne x12, x0, loop        a release is not reported      */
    0x00148493,  /* 068: addi x9, x9, 1                                          */
    0x00048833,  /* 06C: add x16, x9, x0          push the press count           */
    0xFBDFF06F,  /* 070: jal x0, loop                                            */
};

enum biob_status { BIOB_OFF, BIOB_ON, BIOB_NOSTART, BIOB_STOPPED };
static enum biob_status biob_status = BIOB_OFF;
static uint32_t biob_presses;         /* presses the BIO core reported */
static uint32_t biob_cpu_base;        /* CPU count when the BIO started */
static uint32_t biob_bio_base;        /* BIO count matched to that */
static uint32_t biob_disagree;
static uint64_t biob_apart_since;     /* 0 = counts agree */

static const char *biob_name(void)
{
    switch (biob_status) {
    case BIOB_ON:      return "on";
    case BIOB_NOSTART: return "nostart";
    case BIOB_STOPPED: return "stopped";
    default:           return "off";
    }
}

static void biob_stop(void)
{
    bio_stop_cores(0x1);
    bio_unmap_pin(BIOB_PIN);
    biob_status = BIOB_STOPPED;
}

/* Call once at boot, BEFORE interrupts are on. bio_init runs a memory test
 * on each core that stores a zero at 0x611FFFFC, the top word of the trap
 * stack (bao1x.ld), which an interrupt taken at that moment would be using. */
static void biob_start(void)
{
    if (bio_init(BIOB_FCLK) != 0) { biob_status = BIOB_NOSTART; return; }
    if (bio_load_code_words(0, biob_code, sizeof(biob_code) / 4u) != 0) { biob_status = BIOB_NOSTART; return; }
    bio_push_fifo1(BIOB_FCLK / 1000u * BIOB_PRESS_MS);
    bio_push_fifo1(BIOB_FCLK / 1000u * BIOB_RELEASE_MS);
    bio_map_pin(BIOB_PIN);
    bio_start_cores(0x1);
    delay_us(20);
    /* running, not trapped, and past its setup: it has read both FIFO 1 words */
    uint32_t pc = bio_core_pc(0);
    if (bio_core_trapped(0) || pc < 0x2Cu || pc > 0x70u || bio_fifo_level(1) != 0) {
        bio_stop_cores(0x1);
        bio_unmap_pin(BIOB_PIN);
        biob_status = BIOB_NOSTART;
        return;
    }
    biob_cpu_base = 0;                /* the Timer0 interrupt is not counting yet */
    biob_bio_base = 0;
    biob_status = BIOB_ON;
}

/* Call from the main loop. */
static void biob_poll(uint64_t now)
{
    if (biob_status != BIOB_ON) return;
    while (bio_fifo_level(0) > 0) biob_presses = bio_pop_fifo0();
    uint32_t cpu = btn_presses_isr - biob_cpu_base;
    uint32_t bio = biob_presses - biob_bio_base;
    if (cpu == bio) {
        biob_apart_since = 0;
        return;
    }
    if (!biob_apart_since) { biob_apart_since = now; return; }
    if (now - biob_apart_since < BIOB_GAP_MS) return;
    /* a real disagreement: count it, then line the counts up again */
    biob_disagree++;
    biob_cpu_base = btn_presses_isr;
    biob_bio_base = biob_presses;
    biob_apart_since = 0;
    if (biob_disagree >= BIOB_MAX_DISAGREE) biob_stop();
}
