/*
 * BaoBid TAG firmware, Dabao side.
 *
 * Step 4: the TAG's own Ethereum wallet (eth/wallet.c, eth/ethcore.c). Each BID
 * is signed by the Dabao (EIP-712, Sepolia, BaoBidAuction) for exactly
 * the amount on the screen, and never above the spend cap.
 *
 * Step 2: auction screens and messages. The Dabao owns the BID button,
 * the LED and the OLED, and is the only part of the TAG that decides
 * what a bid is: the XIAO and the gateway can tell it about a lot, but a
 * BID line only ever leaves the Dabao after a physical button press,
 * for exactly the price + step shown on the screen.
 *
 * Wiring (see bid3-dabao/paddle-wiring.png):
 *   LED     PB1  -> 330R -> LED -> GND
 *   BUTTON  PB4  -> button -> GND          internal pull-up
 *   OLED    PB11 SCL, PB12 SDA             SSD1306/SH1106 128x64, I2C0, 0x3C/0x3D
 *   UART2   PB14 TX -> 1k -> XIAO D7       115200 8N1
 *           PB13 RX <- 1k <- XIAO D6
 *
 * Receive goes through the UDMA engine into a ring buffer, because the
 * SDK's polled uart_getc() repeats the first byte (see step 1).
 *
 * Lines (each ends with \n; full table in tag/README.md):
 *   in   NAME <text>                       name to show, e.g. "TAG 1"
 *   in   LOT <lot> <price> <step> <title>  a lot opens
 *   in   PRICE <lot> <price> <lead>        new price; lead 1 = this TAG leads
 *   in   ACK <lot> <amount>                our bid was accepted, we lead
 *   in   NAK <lot> <reason> [<price>]      our bid was refused; price = highest bid now
 *   in   LEFT <lot> <seconds>              time left on the lot (countdown)
 *   in   CLOSE <lot> WON|LOST <price>      the lot is over
 *   in   IDLE                              no lot open
 *   in   PING                              answered with PONG
 *   in   T <anything>                      link test, echoed as "E T ..."
 *   in   ADDR                              answered with the ADDR line
 *   in   PAY <lot> <amount> <nonce> <gas> <maxFeeWei> <tipWei>
 *                                          the lot this TAG WON can now be paid: the screen
 *                                          asks for a BID press, which signs the payment
 *   in   PAID <lot> ok|fail                the payment landed on Sepolia, or failed
 *   out  PAYTX <lot> <nonce> <sig>         after the BID press: sig (128 hex, low s) over the
 *                                          EIP-1559 Sepolia transaction from this TAG's wallet
 *                                          to BaoBidAuction, value = amount * 1e12 wei,
 *                                          data = pay(lot), with the nonce, gas and fees of PAY
 *   in   CLAIM <nonce> <limit> <name>      someone asks to own this TAG (only with no lot open):
 *                                          the screen asks for a BID press within 30 s; name is
 *                                          1-12 of A-Z a-z 0-9 . _ -, limit 100..cap units per
 *                                          bid; name "-" with limit 0 releases the TAG. nonce
 *                                          must be above the last claim's (no replays)
 *   out  CLAIMED <nonce> <limit> <sig> <name>   after the BID press: sig (128 hex, low s) over
 *                                          the EIP-712 digest of Claim(name, limitWei =
 *                                          limit * 1e12, nonce); saved in RRAM, so the owner
 *                                          and limit survive power-off and reflashing
 *   out  CLAIMNO <nonce> timeout|lot       the claim was not confirmed
 *   out  BOOT baobid-tag 13               (12 for the build without the MMU vault)
 *   out  ADDR <0x address> new=<0/1> sign=<ms> cap=<units> limit=<units> claim=<nonce>
 *                                          at boot, on ADDR and after a claim; limit = the
 *                                          owner's per-bid limit (cap when unclaimed). The
 *                                          owner's name never leaves the TAG this way: it
 *                                          is only for the TAG's own screen (anonymous
 *                                          bidding); CLAIMED repeats the name the claim
 *                                          brought in, nothing more
 *   out  CHIP keccak=<hw|sw|sw-mismatch|sw-timeout> checks=<ok>/<n> keccak_us=<hw>/<sw>
 *        pke_sign_ms=<ms> bio=<on|off|nostart|stopped> mmu=<vault|off>
 *                                          right after ADDR: which parts of the chip are
 *                                          doing the work. keccak = where Keccak-256 runs
 *                                          (hw: the hash engine, after its boot self-test);
 *                                          keccak_us = one 64-byte hash, engine/software,
 *                                          averaged over 50;
 *                                          bio = the BIO core that double-checks BID presses;
 *                                          mmu=vault: the BAO_MMU build, key in the vault
 *   out  BID <lot> <amount> <nonce> <sig>  only after a BID press; sig = 128 hex
 *                                          (r || s, low s) over the EIP-712 digest of
 *                                          Bid(lotId, amountWei = amount * 1e12)
 *   out  HB <s> st=<state> lot=<lot> price=<n> lead=<0/1> left=<s> btn=<n> bad=<n> i2c=<kHz> loop=<ms> tick=<n>
 *        ... bio=<status> biop=<presses the BIO core saw> bioff=<times its count disagreed>
 *   out  ST <state> lot=<lot> price=<n> lead=<0/1>   whenever what the screen shows changes
 *   out  BTN <n> st=<state> lead=<0/1> lag=<ms>       every press: state when pressed, ms from press to handling
 *   out  RUN <ms> c=<0/1> h=<0/1>                    button diagnostics: each time the pin was low,
 *                                                    for how long, whether it counted as a press, and
 *                                                    whether the button was still "held" when it began
 *
 * The BID button is read by a 1 ms timer interrupt, not the main loop, so
 * a press is never missed while the OLED is being redrawn. A press counts
 * as soon as the pin reads low twice in a row (2 ms). Release uses an
 * integrator: each high sample counts down, each low sample counts back
 * up, and the button is released at zero (30 ms net high). Stray low
 * samples during release therefore only delay it by 1 ms each instead of
 * restarting it.
 *   out  BTN <n>, PONG, ERR <what>
 *
 * The Dabao boot1 console shares these pins, so no line we send may ever
 * equal a boot1 command (lockdown, self_destruct, paranoid, ...). Every
 * line here is a short tag followed by a space, or PONG.
 *
 * Build:  ln -sfn "$PWD/tag/dabao" "$DABAO_SDK/examples/baobid_tag"
 *         cd "$DABAO_SDK" && ./bao_flash.sh build baobid_tag
 *
 * Screens and animations live in screen/screen.c, which is plain C so the
 * same code renders the previews in docs/screens (tag/dabao/preview).
 * The OLED driver grew out of the TAG's first hardware test (paddle_test).
 */

#include "bao.h"
#include "hardware/i2c.h"
#include "hardware/regs/addressmap.h"
#include "hardware/regs/udma.h"
#include "hardware/irq.h"
#include "hardware/timer.h"
/* bao_flash.sh compiles one .c file per example, so the wallet code is
 * pulled in here. */
#include "eth/ethcore.h"
#include "eth/wallet.h"
#include "eth/ethcore.c"
#ifdef BAO_MMU
#include "bao_mmu_app.h"              /* the vault: key and owner record in machine mode */
#endif
#include "eth/wallet.c"
#include "eth/keccak_hw.c"       /* Keccak-f on the hash engine, self-tested */

#ifdef BAO_MMU
#define FW_VERSION "13"                  /* the MMU vault build */
#else
#define FW_VERSION "12"
#endif

#define LED_PORT   GPIO_PORT_B
#define LED_PIN    1
#define BTN_PORT   GPIO_PORT_B
#define BTN_PIN    4
#define I2C_BUS    0
#define LINK_UART  2
#define LINK_BAUD  115200u

#define BID_TIMEOUT_MS   5000u   /* no ACK/NAK/PRICE by then: give up */
#define LINK_LOST_MS     5000u   /* nothing from the XIAO for this long */
#define NOTICE_MS        2500u   /* how long a one-line notice stays */
#define BTN_TICK_MS      1u      /* button sampled by Timer0 this often */
#define PRESS_TICKS      2u      /* low this many samples in a row = a press */
#define RELEASE_TICKS    30u     /* high this many samples in a row = released */
#define PRESS_FLASH_MS   150u    /* LED stays on this long after each press */
#define DRAW_GAP_MS      33u     /* at most one OLED frame per this long (30 fps) */
#define MAX_PRICE        1000000000u
#define MAX_LEFT_S       86400u  /* longest countdown accepted: one day */
#define SPEND_CAP        50000u  /* never sign a bid above this: 50000 units = 0.05 ETH */
#define CLAIM_MS         30000u  /* a claim waits this long for the BID press */
#define CLAIM_MIN        100u    /* smallest per-bid limit an owner may set (0.0001 ETH) */
#define CLAIM_ADDR       (RRAM_USER_BASE + 0x100u)   /* owner record, apart from the key's pages */
#define PAY_MAX_GAS      400000u                  /* gas limit a payment may ask for */
#define PAY_MAX_FEE      200000000000ULL          /* 200 gwei per gas, at most */
#define PAY_MAX_GAS_COST 4000000000000000ULL      /* gas x fee: at most 0.004 ETH on top of the price */

/* ================= UART2 receive through UDMA ================= */

#define RX_RING_SIZE 4096u

static uint8_t rx_ring[RX_RING_SIZE] __attribute__((section(".dma_buffers"), aligned(4)));
static uint32_t rx_tail;

static inline volatile uint32_t *link_reg(uint32_t offset)
{
    return (volatile uint32_t *)(UDMA_UART2_BASE + offset);
}

/* SETUP: [2:1]=3 (8 bits), bit 8 TX on, bit 9 RX on, bit 4 (poll mode) off
 * so received bytes go to the RX DMA channel. */
#define LINK_SETUP_DMA_8N1  0x0306u

static void link_rx_start(void)
{
    uint32_t div = (uart_get_perclk() + LINK_BAUD / 2u) / LINK_BAUD;

    *link_reg(UDMA_RX_CFG_OFFSET) = UDMA_CFG_CLR;
    memory_fence();
    for (uint32_t i = 0; i < RX_RING_SIZE; i++) rx_ring[i] = 0;
    rx_tail = 0;

    *link_reg(UDMA_UART_SETUP_OFFSET) = LINK_SETUP_DMA_8N1 | (div << 16);
    memory_fence();
    *link_reg(UDMA_RX_SADDR_OFFSET) = (uint32_t)(uintptr_t)rx_ring;
    *link_reg(UDMA_RX_SIZE_OFFSET)  = RX_RING_SIZE;
    *link_reg(UDMA_RX_CFG_OFFSET)   = UDMA_CFG_EN | UDMA_CFG_CONTINUOUS | UDMA_CFG_SIZE_8;
    memory_fence();
}

/* Next index the UDMA writes: RX_SIZE reads back the bytes left in this
 * pass (0 or the full size at the instant of a wrap both mean index 0). */
static uint32_t link_rx_head(void)
{
    uint32_t left = *link_reg(UDMA_RX_SIZE_OFFSET);
    if (left == 0u || left > RX_RING_SIZE) return 0u;
    return (RX_RING_SIZE - left) % RX_RING_SIZE;
}

static uint32_t link_read(uint8_t *dst, uint32_t max)
{
    uint32_t head = link_rx_head();
    uint32_t n = 0;
    memory_fence();
    while (rx_tail != head && n < max) {
        dst[n++] = rx_ring[rx_tail];
        rx_tail = (rx_tail + 1u) % RX_RING_SIZE;
    }
    return n;
}

static void link_send(const char *s)
{
    uint32_t n = 0;
    while (s[n]) n++;
    uart_write(LINK_UART, (const uint8_t *)s, n);
}

/* ===================== OLED (from paddle_test) ===================== */

#include "screen/screen.c"         /* fb[][], the font and every screen */

static uint8_t oled_addr = 0;
static uint32_t i2c_khz = 0;
static uint8_t fb_sent[8][128];        /* what the panel shows now */
static bool    fb_sent_valid = false;

static int oled_cmds(const uint8_t *cmds, uint32_t n)
{
    uint8_t buf[32];
    buf[0] = 0x00;
    for (uint32_t i = 0; i < n; i++) buf[i + 1] = cmds[i];
    return i2c_write_blocking(I2C_BUS, oled_addr, buf, n + 1);
}

static bool oled_probe(uint8_t addr)
{
    uint8_t off[2] = {0x00, 0xAE};
    return i2c_write_blocking(I2C_BUS, addr, off, 2) == I2C_OK;
}

static void oled_find(void)
{
    oled_addr = 0;
    if (oled_probe(0x3C)) oled_addr = 0x3C;
    else if (oled_probe(0x3D)) oled_addr = 0x3D;
}

static void oled_flush(void);

/* Try 400 kHz I2C first (a full redraw takes ~25 ms instead of ~95 ms);
 * fall back to 100 kHz if the screen does not answer at that speed. */
static void oled_init(void)
{
    i2c_init(I2C_BUS, 400000);
    i2c_khz = 400;
    oled_find();
    if (!oled_addr) {
        i2c_init(I2C_BUS, 100000);
        i2c_khz = 100;
        oled_find();
    }
    if (!oled_addr) return;
    static const uint8_t init[] = {
        0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0x8D, 0x14,
        0x20, 0x02, 0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xCF, 0xD9, 0xF1,
        0xDB, 0x40, 0xA4, 0xA6,
    };
    oled_cmds(init, sizeof(init));
    /* Wipe the panel's RAM while it is still off, then switch it on. At
     * power-on its RAM holds random dots, after a reset the last frame;
     * either would flash up for the moment the boot takes (hash engine
     * self-test, wallet) before the first frame is drawn. */
    for (int p = 0; p < 8; p++)
        for (int c = 0; c < 128; c++) fb[p][c] = 0;
    fb_sent_valid = false;
    oled_flush();                      /* every column of every page, dark */
    static const uint8_t on[] = {0xAF};
    oled_cmds(on, sizeof(on));
}

/* Send only what changed since the last flush: for each 8-pixel row
 * (page), the span from its first to its last changed column. An
 * animation that moves a few pixels costs a few bytes, not a whole frame,
 * so the main loop stays quick to answer a press. */
static void oled_flush(void)
{
    if (!oled_addr) return;
    uint8_t buf[129];
    buf[0] = 0x40;
    for (int page = 0; page < 8; page++) {
        int c0 = 0, c1 = 127;
        if (fb_sent_valid) {
            while (c0 < 128 && fb[page][c0] == fb_sent[page][c0]) c0++;
            if (c0 == 128) continue;
            while (fb[page][c1] == fb_sent[page][c1]) c1--;
        }
        uint8_t pos[3] = {(uint8_t)(0xB0 | page), (uint8_t)(c0 & 0x0F), (uint8_t)(0x10 | (c0 >> 4))};
        oled_cmds(pos, 3);
        int n = c1 - c0 + 1;
        for (int i = 0; i < n; i++) {
            buf[i + 1] = fb[page][c0 + i];
            fb_sent[page][c0 + i] = fb[page][c0 + i];
        }
        i2c_write_blocking(I2C_BUS, oled_addr, buf, (uint32_t)n + 1);
    }
    fb_sent_valid = true;
}

static uint32_t str_len(const char *s)
{
    uint32_t n = 0;
    while (s[n]) n++;
    return n;
}

/* ===================== small string helpers ===================== */

static char *cat(char *dst, const char *src)
{
    while (*dst) dst++;
    while (*src) *dst++ = *src++;
    *dst = 0;
    return dst;
}

static void cat_hex(char *dst, uint32_t v)
{
    static const char hx[] = "0123456789abcdef";
    char b[9];
    for (int i = 7; i >= 0; i--) { b[i] = hx[v & 15u]; v >>= 4; }
    b[8] = 0;
    cat(dst, b);
}

static void cat_uint(char *dst, uint32_t v)
{
    char tmp[11];
    int n = 0;
    while (*dst) dst++;
    do { tmp[n++] = (char)('0' + v % 10u); v /= 10u; } while (v);
    while (n) *dst++ = tmp[--n];
    *dst = 0;
}

static void copy_max(char *dst, const char *src, uint32_t max)
{
    uint32_t i = 0;
    for (; i < max && src[i]; i++) {
        char c = src[i];
        dst[i] = (c >= 32 && c <= 126) ? c : '?';
    }
    dst[i] = 0;
}

static bool str_eq(const char *a, const char *b)
{
    while (*a && *a == *b) { a++; b++; }
    return *a == *b;
}

/* Split off the next space-separated word. Returns the word (NUL-ended
 * in place) and moves *p past it; the rest of the line stays in *p. */
static char *next_word(char **p)
{
    char *s = *p;
    while (*s == ' ') s++;
    char *w = s;
    while (*s && *s != ' ') s++;
    if (*s) *s++ = 0;
    *p = s;
    return w;
}

/* Strict decimal parse: digits only, no overflow, at most max. */
static bool parse_u64(const char *s, uint64_t max, uint64_t *out)
{
    uint64_t v = 0;
    if (!*s) return false;
    for (; *s; s++) {
        if (*s < '0' || *s > '9') return false;
        uint64_t d = (uint64_t)(*s - '0');
        if (v > (max - d) / 10u) return false;
        v = v * 10u + d;
    }
    *out = v;
    return true;
}

static bool parse_u32(const char *s, uint32_t max, uint32_t *out)
{
    uint32_t v = 0;
    if (!*s) return false;
    for (; *s; s++) {
        if (*s < '0' || *s > '9') return false;
        uint32_t d = (uint32_t)(*s - '0');
        if (v > (max - d) / 10u) return false;
        v = v * 10u + d;
    }
    *out = v;
    return true;
}

/* ===================== BID button (Timer0 interrupt) ===================== */

#define PRESS_RING 8u
static volatile uint32_t btn_presses_isr;          /* presses counted in the ISR */
static volatile uint64_t btn_press_ms[PRESS_RING]; /* when each press counted */
static volatile bool     btn_held_isr;
#define IOX_REG(off)        (*(volatile uint32_t *)(IOX_BASE + (off)))
#define IOX_BIOSEL_OFFSET   0x200u
#define IOX_PB(off)         IOX_REG((off) + 4u)       /* port B = port index 1 */

static volatile uint32_t isr_ticks;
static volatile bool     btn_raw_low;              /* pin level at the last sample */
static uint32_t          btn_integ;                /* press: lows in a row; held: release counter */

/* Diagnostics: every stretch of time the pin read low ("run"). */
#define RUN_RING 32u
struct btn_run_rec { uint16_t ms; uint8_t counted; uint8_t held_before; };
static volatile struct btn_run_rec run_ring[RUN_RING];
static volatile uint32_t run_head;                 /* runs recorded by the ISR */
static bool     run_low;
static uint32_t run_ms;
static uint8_t  run_counted, run_held_before;

static void on_timer0(uint32_t pending)
{
    (void)pending;
    isr_ticks++;
    bool low = !gpio_get(BTN_PORT, BTN_PIN);       /* low = pressed */
    btn_raw_low = low;

    if (low && !run_low) { run_ms = 0; run_counted = 0; run_held_before = btn_held_isr; }
    if (low && run_ms < 65535u) run_ms++;
    if (!low && run_low) {
        volatile struct btn_run_rec *r = &run_ring[run_head % RUN_RING];
        r->ms = (uint16_t)run_ms;
        r->counted = run_counted;
        r->held_before = run_held_before;
        run_head++;
    }
    run_low = low;

    if (!btn_held_isr) {
        if (!low) { btn_integ = 0; return; }
        if (++btn_integ >= PRESS_TICKS) {          /* press: 2 ms low */
            btn_held_isr = true;
            btn_integ = RELEASE_TICKS;
            run_counted = 1;
            btn_press_ms[btn_presses_isr % PRESS_RING] = millis();
            btn_presses_isr++;
        }
    } else if (low) {
        if (btn_integ < RELEASE_TICKS) btn_integ++;
    } else if (--btn_integ == 0) {                 /* release: 30 ms net high */
        btn_held_isr = false;
    }
}

#include "bio/bio_btn.c"

/* ===================== auction state ===================== */

enum tag_state { ST_IDLE, ST_OPEN, ST_PENDING, ST_WON, ST_LOST };
static const char *const state_name[] = { "idle", "open", "pending", "won", "lost" };

static enum tag_state state = ST_IDLE;
static char     tag_name[11] = "TAG";
static uint32_t lot_id;
static char     lot_title[43];        /* two OLED rows */
static uint32_t price;                /* current highest bid */
static uint32_t step;                 /* minimum raise */
static bool     leading;              /* this TAG holds the highest bid */
static uint32_t my_bid;               /* amount of our last BID */
static uint32_t bid_nonce;            /* counts every BID this boot */
static uint64_t bid_sent_at;
static char     notice[22];
static uint64_t notice_until;
static uint32_t presses, bad_lines;
static uint64_t last_rx_at;
static uint64_t ends_at;              /* 0 = no countdown for this lot */
static uint32_t lot_total_ms;         /* longest countdown seen for this lot, for the bar */
static bool     dirty = true;
/* paying for a lot this TAG won */
enum pay_state { PAY_NONE, PAY_ASKED, PAY_SENT, PAY_DONE, PAY_FAILED };
static enum pay_state pay_state = PAY_NONE;
static uint64_t pay_nonce, pay_gas, pay_fee, pay_tip;
static int      wallet_rc = 1;        /* 1 = not started, 0 = ready, < 0 = error */
static int      wallet_new;
static uint32_t wallet_sign_ms;

/* ===================== owner (tap-to-claim) ===================== */

/* The owner record in RRAM: magic, last claim nonce, per-bid limit, name,
 * and the first 8 bytes of keccak(the 32 bytes before it). */
struct owner_rec { uint8_t magic[8]; uint32_t nonce; uint32_t limit; char name[16]; uint8_t check[8]; };
#define OWNER_MAGIC "BAOBIDO1"
#ifdef BAO_MMU
_Static_assert(sizeof(struct owner_rec) == sizeof(struct vault_owner), "owner record layout");
#endif

static char     owner_name[13];       /* "" = nobody has claimed this TAG */
static uint32_t owner_limit;          /* per-bid limit in units; 0 = unclaimed (SPEND_CAP applies) */
static uint32_t owner_nonce;          /* nonce of the last claim or release */
/* a claim waiting for its BID press */
static bool     claim_pending;
static uint32_t claim_nonce, claim_limit;
static char     claim_name[13];
static uint8_t  claim_digest[32];     /* EIP-712 digest of the waiting claim, shown before the press */
static uint8_t  pay_digest[32];       /* ERC-8213 Calldata Digest of pay(lot), shown before the press */
static uint64_t claim_until;
static uint64_t owner_changed_at;     /* for the welcome animation */

/* The most this TAG will bid: the owner's limit, never above SPEND_CAP. */
static uint32_t bid_cap(void)
{
    return owner_limit && owner_limit < SPEND_CAP ? owner_limit : SPEND_CAP;
}

static void owner_check(const struct owner_rec *r, uint8_t out[8])
{
    uint8_t h[32];
    keccak256((const uint8_t *)r, 32, h);
    for (int i = 0; i < 8; i++) out[i] = h[i];
}

static void owner_load(void)
{
    struct owner_rec r;
    uint8_t c[8];
#ifdef BAO_MMU
    vault_owner_read((struct vault_owner *)&r);     /* same layout; the page is the vault's */
#else
    rram_read(CLAIM_ADDR, (uint8_t *)&r, sizeof(r));
#endif
    for (int i = 0; i < 8; i++) if (r.magic[i] != (uint8_t)OWNER_MAGIC[i]) return;
    owner_check(&r, c);
    for (int i = 0; i < 8; i++) if (c[i] != r.check[i]) return;
    r.name[12] = 0;
    copy_max(owner_name, r.name, 12);
    owner_limit = r.limit <= SPEND_CAP ? r.limit : SPEND_CAP;
    owner_nonce = r.nonce;
}

static bool owner_save(const char *name, uint32_t limit, uint32_t nonce)
{
    struct owner_rec r, back;
    for (uint32_t i = 0; i < sizeof(r); i++) ((uint8_t *)&r)[i] = 0;
    for (int i = 0; i < 8; i++) r.magic[i] = (uint8_t)OWNER_MAGIC[i];
    r.nonce = nonce;
    r.limit = limit;
    copy_max(r.name, name, 12);
    owner_check(&r, r.check);
#ifdef BAO_MMU
    (void)back;
    return vault_owner_write((const struct vault_owner *)&r) == 0;   /* saves and reads back */
#else
    if (rram_write(CLAIM_ADDR, (const uint8_t *)&r, sizeof(r)) != 0) return false;
    rram_read(CLAIM_ADDR, (uint8_t *)&back, sizeof(back));
    for (uint32_t i = 0; i < sizeof(r); i++) if (((uint8_t *)&r)[i] != ((uint8_t *)&back)[i]) return false;
    return true;
#endif
}

static bool name_ok(const char *n)
{
    uint32_t len = 0;
    for (; n[len]; len++) {
        char c = n[len];
        if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
              c == '.' || c == '_' || c == '-')) return false;
    }
    return len >= 1 && len <= 12;
}

static void send_addr(void)
{
    char out[160];
    if (wallet_rc != 0) {
        out[0] = 0; cat(out, "ERR wallet "); cat_uint(out, (uint32_t)(-wallet_rc)); cat(out, "\n");
        link_send(out);
        return;
    }
    out[0] = 0;
    cat(out, "ADDR "); cat(out, wallet_address_text());
    cat(out, " new="); cat_uint(out, (uint32_t)wallet_new);
    cat(out, " sign="); cat_uint(out, wallet_sign_ms);
    cat(out, " cap="); cat_uint(out, SPEND_CAP);
    cat(out, " limit="); cat_uint(out, bid_cap());
    cat(out, " claim="); cat_uint(out, owner_nonce);  /* never the owner's name: bidding is anonymous */
    cat(out, "\n");
    link_send(out);
    /* which parts of the chip did the work, and how they checked out */
    out[0] = 0;
    cat(out, "CHIP keccak="); cat(out, keccak_hw_name());
    cat(out, " checks="); cat_uint(out, khw_checks_ok); cat(out, "/"); cat_uint(out, khw_checks);
    cat(out, " keccak_us="); cat_uint(out, khw_hw_us); cat(out, "/"); cat_uint(out, khw_sw_us);
    cat(out, " pke_sign_ms="); cat_uint(out, wallet_sign_ms);
    cat(out, " bio="); cat(out, biob_name());
#ifdef BAO_MMU
    cat(out, " mmu=vault");                   /* key and owner record behind the MMU */
#else
    cat(out, " mmu=off");
#endif
    cat(out, "\n");
    link_send(out);
}

static void set_notice(const char *s, uint64_t now)
{
    copy_max(notice, s, 21);
    notice_until = now + NOTICE_MS;
    dirty = true;
}

static void send_err(const char *what)
{
    char out[48] = "ERR ";
    cat(out, what);
    cat(out, "\n");
    link_send(out);
    bad_lines++;
}

static void handle_line(char *line, uint64_t now)
{
    char *p = line;
    char *cmd = next_word(&p);

    if (str_eq(cmd, "T")) {                      /* link test echo */
        char out[112] = "E T ";
        cat(out, p);
        cat(out, "\n");
        link_send(out);
        return;
    }
    if (str_eq(cmd, "PING")) { link_send("PONG\n"); return; }
    if (str_eq(cmd, "ADDR")) { send_addr(); return; }

    if (str_eq(cmd, "NAME")) {
        char n[11];
        copy_max(n, p, 10);
        if (!str_eq(n, tag_name)) { copy_max(tag_name, n, 10); dirty = true; }
        return;
    }

    if (str_eq(cmd, "IDLE")) {
        state = ST_IDLE; leading = false; pay_state = PAY_NONE; dirty = true;
        return;
    }

    if (str_eq(cmd, "CLAIM")) {
        uint32_t no, lim;
        char *a = next_word(&p), *b = next_word(&p), *n = next_word(&p);
        bool release = str_eq(n, "-");
        if (!parse_u32(a, 0xFFFFFFFFu, &no) || !parse_u32(b, SPEND_CAP, &lim) ||
            (release ? lim != 0 : (!name_ok(n) || lim < CLAIM_MIN))) { send_err("CLAIM"); return; }
        if (wallet_rc != 0) { send_err("claim nowallet"); return; }
        if (state != ST_IDLE) { send_err("claim busy"); return; }
        if (no <= owner_nonce) { send_err("claim nonce"); return; }
        if (release && !owner_name[0]) { send_err("claim unowned"); return; }
        claim_nonce = no;
        claim_limit = lim;
        copy_max(claim_name, release ? "" : n, 12);
        claim_until = now + CLAIM_MS;
        claim_pending = true;
        eth_claim_digest(claim_name, claim_limit, claim_nonce, claim_digest);
        dirty = true;
        return;
    }

    if (str_eq(cmd, "LOT")) {
        uint32_t id, pr, st;
        char *a = next_word(&p), *b = next_word(&p), *c = next_word(&p);
        if (!parse_u32(a, MAX_PRICE, &id) || !parse_u32(b, MAX_PRICE, &pr) ||
            !parse_u32(c, MAX_PRICE, &st) || st == 0 || pr > MAX_PRICE - st) {
            send_err("LOT");
            return;
        }
        if (claim_pending) {                  /* a lot comes first: drop the claim */
            char out[40] = "CLAIMNO ";
            cat_uint(out, claim_nonce); cat(out, " lot\n");
            link_send(out);
            claim_pending = false;
        }
        lot_id = id; price = pr; step = st; leading = false; ends_at = 0; lot_total_ms = 0; pay_state = PAY_NONE;
        copy_max(lot_title, *p ? p : "(no title)", 42);
        state = ST_OPEN; dirty = true;
        return;
    }

    /* The rest all name a lot; ignore ones about another lot. */
    uint32_t id;
    char *a = next_word(&p);
    if (!parse_u32(a, MAX_PRICE, &id)) { send_err(cmd); return; }
    bool ours = (id == lot_id) && state != ST_IDLE;

    if (str_eq(cmd, "PRICE")) {
        uint32_t pr, lead;
        if (!parse_u32(next_word(&p), MAX_PRICE, &pr) ||
            !parse_u32(next_word(&p), 1, &lead) || pr > MAX_PRICE - step) {
            send_err("PRICE");
            return;
        }
        if (!ours || state == ST_WON || state == ST_LOST) return;
        bool was_leading = leading;
        price = pr;
        leading = (lead == 1u);
        if (state == ST_PENDING) {
            if (leading) { state = ST_OPEN; set_notice("Bid accepted", now); }
            else if (price >= my_bid) {
                /* Someone else's bid reached the gateway first. Our bid is
                 * void; the new price is on screen and one tap bids above it.
                 * We never raise a bid by ourselves: the TAG only bids an
                 * amount the bidder has seen on this screen. */
                state = ST_OPEN;
                set_notice("Too late! Tap again", now);
            }
        } else if (was_leading && !leading) {
            set_notice("Outbid! Tap to bid", now);
        }
        dirty = true;
        return;
    }

    if (str_eq(cmd, "LEFT")) {
        uint32_t secs;
        if (!parse_u32(next_word(&p), MAX_LEFT_S, &secs)) { send_err("LEFT"); return; }
        if (!ours || state == ST_WON || state == ST_LOST) return;
        ends_at = now + (uint64_t)secs * 1000u;
        if (secs * 1000u > lot_total_ms) lot_total_ms = secs * 1000u;
        dirty = true;
        return;
    }

    if (str_eq(cmd, "ACK")) {
        uint32_t amt;
        if (!parse_u32(next_word(&p), MAX_PRICE, &amt)) { send_err("ACK"); return; }
        if (!ours || state != ST_PENDING || amt != my_bid) return;
        price = amt; leading = true; state = ST_OPEN;
        set_notice("Bid accepted", now);
        return;
    }

    if (str_eq(cmd, "NAK")) {
        char *why = next_word(&p);
        char *pr_s = next_word(&p);
        uint32_t pr = 0;
        bool has_price = *pr_s && parse_u32(pr_s, MAX_PRICE - step, &pr);
        if (!ours || state != ST_PENDING) return;
        state = ST_OPEN;
        if (has_price && pr > price) { price = pr; leading = false; }
        if (str_eq(why, "stale") || str_eq(why, "outbid")) {
            set_notice("Too late! Tap again", now);
        } else {
            char msg[22] = "Refused: ";
            char w[13];
            copy_max(w, *why ? why : "?", 12);
            cat(msg, w);
            set_notice(msg, now);
        }
        return;
    }

    if (str_eq(cmd, "PAY")) {
        uint32_t amt;
        uint64_t n, gas, fee, tip;
        if (!parse_u32(next_word(&p), MAX_PRICE, &amt) || !parse_u64(next_word(&p), 0xFFFFFFFFFFFFULL, &n) ||
            !parse_u64(next_word(&p), PAY_MAX_GAS, &gas) || !parse_u64(next_word(&p), PAY_MAX_FEE, &fee) ||
            !parse_u64(next_word(&p), PAY_MAX_FEE, &tip)) {
            send_err("PAY");
            return;
        }
        if (!ours || state != ST_WON) { send_err("pay notwon"); return; }
        if (amt != price || amt > bid_cap()) { send_err("pay amount"); return; }
        if (tip > fee || gas < 21000u || gas * fee > PAY_MAX_GAS_COST) { send_err("pay gas"); return; }
        if (pay_state == PAY_DONE) { send_err("pay done"); return; }
        pay_nonce = n; pay_gas = gas; pay_fee = fee; pay_tip = tip;
        pay_state = PAY_ASKED;
        eth_calldata_digest(lot_id, pay_digest);
        dirty = true;
        return;
    }

    if (str_eq(cmd, "PAID")) {
        char *res = next_word(&p);
        if (!ours || state != ST_WON || pay_state != PAY_SENT) return;
        pay_state = str_eq(res, "ok") ? PAY_DONE : PAY_FAILED;
        set_notice(pay_state == PAY_DONE ? "Payment confirmed" : "Payment failed", now);
        return;
    }

    if (str_eq(cmd, "CLOSE")) {
        char *res = next_word(&p);
        uint32_t pr;
        if (!parse_u32(next_word(&p), MAX_PRICE, &pr) ||
            !(str_eq(res, "WON") || str_eq(res, "LOST"))) {
            send_err("CLOSE");
            return;
        }
        if (!ours) return;
        price = pr;
        state = str_eq(res, "WON") ? ST_WON : ST_LOST;
        leading = (state == ST_WON);
        dirty = true;
        return;
    }

    send_err("cmd");
}

/* The BID press that confirms a claim: sign it, save it, tell the gateway. */
static void confirm_claim(uint64_t now)
{
    static const char hx[] = "0123456789abcdef";
    uint8_t digest[32], sig[64];
    claim_pending = false;
    eth_claim_digest(claim_name, claim_limit, claim_nonce, digest);
    if (wallet_sign(digest, sig) != WALLET_OK) { set_notice("Signing failed", now); return; }
    if (!owner_save(claim_name, claim_limit, claim_nonce)) { send_err("claim save"); set_notice("Could not save", now); return; }
    copy_max(owner_name, claim_name, 12);
    owner_limit = claim_limit;
    owner_nonce = claim_nonce;
    owner_changed_at = now;
    char out[220] = "CLAIMED ";
    cat_uint(out, claim_nonce); cat(out, " ");
    cat_uint(out, claim_limit); cat(out, " ");
    char *h = out + str_len(out);
    for (int i = 0; i < 64; i++) { *h++ = hx[sig[i] >> 4]; *h++ = hx[sig[i] & 15]; }
    *h = 0;
    cat(out, " ");
    cat(out, owner_name[0] ? owner_name : "-");
    cat(out, "\n");
    link_send(out);
    send_addr();
    dirty = true;
}

static void on_bid_press(uint64_t now)
{
    if (claim_pending && state == ST_IDLE) {
        confirm_claim(now);
    } else if (state == ST_OPEN && !leading && wallet_rc != 0) {
        set_notice("No wallet: no bids", now);
    } else if (state == ST_OPEN && !leading && price + step > bid_cap()) {
        set_notice("Over your limit", now);
    } else if (state == ST_OPEN && !leading) {
        static const char hx[] = "0123456789abcdef";
        uint8_t digest[32], sig[64];
        my_bid = price + step;
        eth_bid_digest(lot_id, my_bid, digest);
        if (wallet_sign(digest, sig) != WALLET_OK) { set_notice("Signing failed", now); return; }
        bid_nonce++;
        char out[200] = "BID ";
        cat_uint(out, lot_id);   cat(out, " ");
        cat_uint(out, my_bid);   cat(out, " ");
        cat_uint(out, bid_nonce); cat(out, " ");
        char *h = out + str_len(out);
        for (int i = 0; i < 64; i++) { *h++ = hx[sig[i] >> 4]; *h++ = hx[sig[i] & 15]; }
        *h = 0;
        cat(out, "\n");
        link_send(out);
        state = ST_PENDING;
        bid_sent_at = now;
        dirty = true;
    } else if (state == ST_OPEN && leading) {
        set_notice("You already lead", now);
    } else if (state == ST_PENDING) {
        set_notice("Waiting for reply", now);
    } else if (state == ST_WON && pay_state == PAY_ASKED) {
        static const char hx[] = "0123456789abcdef";
        uint8_t digest[32], sig[64];
        eth_pay_tx_digest(pay_nonce, pay_tip, pay_fee, pay_gas, lot_id, price, digest);
        if (wallet_sign(digest, sig) != WALLET_OK) { set_notice("Signing failed", now); return; }
        char out[200] = "PAYTX ";
        cat_uint(out, lot_id); cat(out, " ");
        char nb[24]; uint32_t nlen = 0; uint64_t v = pay_nonce;
        do { nb[nlen++] = (char)('0' + v % 10u); v /= 10u; } while (v);
        char *h = out + str_len(out);
        while (nlen) *h++ = nb[--nlen];
        *h++ = ' ';
        for (int i = 0; i < 64; i++) { *h++ = hx[sig[i] >> 4]; *h++ = hx[sig[i] & 15]; }
        *h = 0;
        cat(out, "\n");
        link_send(out);
        pay_state = PAY_SENT;
        set_notice("Payment signed", now);
    } else if (state == ST_WON && pay_state == PAY_SENT) {
        set_notice("Paying...", now);
    } else if (state == ST_IDLE) {
        set_notice("No lot open", now);
    }
}

/* ===================== screens ===================== */

/* Whole seconds left on the lot, rounded up; 0 when there is no countdown
 * or it has run out. */
static uint32_t secs_left(uint64_t now)
{
    if (!ends_at || now >= ends_at) return 0;
    return (uint32_t)((ends_at - now + 999u) / 1000u);
}

/* Hand the state to screen.c and send what changed. Returns true while
 * the screen is animating, so the main loop keeps drawing frames. */
static bool draw(uint64_t now)
{
    static const uint8_t mode_of[] = { SCR_IDLE, SCR_OPEN, SCR_PENDING, SCR_WON, SCR_LOST };
    struct scr_in in;
    in.mode = mode_of[state];
    in.pay = (uint8_t)pay_state;                     /* same order as enum scr_pay */
    in.leading = leading;
    in.link_ok = last_rx_at && (now - last_rx_at) < LINK_LOST_MS;
    in.over_cap = price + step > bid_cap();
    in.cap = bid_cap();
    in.owner = owner_name[0] ? owner_name : 0;
    in.owner_changed_at = (uint32_t)owner_changed_at;
    in.claim = claim_pending && state == ST_IDLE;
    in.claim_name = claim_name;
    in.claim_limit = claim_limit;
    in.claim_left_ms = in.claim && claim_until > now ? (uint32_t)(claim_until - now) : 0;
    in.claim_digest = claim_digest;
    in.pay_digest = pay_digest;
    in.name = tag_name;
    in.addr = wallet_rc == 0 ? wallet_address_text() : 0;
    in.wallet_err = wallet_rc;
    in.keccak_hw = khw_status == KHW_ON;
    in.title = lot_title;
    in.notice = now < notice_until ? notice : 0;
    in.lot = lot_id;
    in.price = price;
    in.step = step;
    in.my_bid = my_bid;
    in.left_ms = (ends_at && now < ends_at) ? (uint32_t)(ends_at - now) : 0;
    in.total_ms = ends_at ? lot_total_ms : 0;
    bool moving = screen_render(&in, (uint32_t)now);
    oled_flush();
    return moving;
}

/* LED: solid while BID is held; otherwise
 *   idle: short blink every 2 s, open and can bid: 2 Hz blink,
 *   pending: fast flicker, leading or won: solid, lost: off. */
static bool led_on(uint64_t now, bool held)
{
    if (held) return true;
    switch (state) {
    case ST_IDLE:    return (now % 2000u) < 100u;
    case ST_OPEN:    return leading ? true : ((now / 250u) % 2u == 0u);
    case ST_PENDING: return (now / 80u) % 2u == 0u;
    case ST_WON:     return pay_state == PAY_ASKED ? ((now / 250u) % 2u == 0u) : true;
    default:         return false;
    }
}

/* ============================ main ============================ */

#define LINE_MAX 100

#ifdef VAULT_PROBE
#define VP(msg) link_send("VAULTPROBE " msg "\n")
#else
#define VP(msg) ((void)0)
#endif

int main(void)
{
    bao_init();
#ifdef VAULT_PROBE
    /* Probe build only: give the XIAO time to wake before anything can halt. */
    for (int i = 0; i < 8; i++) { VP("waiting for the XIAO"); delay_ms(1000); }
#endif

    gpio_init(LED_PORT, LED_PIN);
    gpio_set_dir(LED_PORT, LED_PIN, true);
    gpio_put(LED_PORT, LED_PIN, false);

    gpio_init(BTN_PORT, BTN_PIN);
    gpio_set_dir(BTN_PORT, BTN_PIN, false);
    gpio_pull_up(BTN_PORT, BTN_PIN);
    gpio_set_schmitt(BTN_PORT, BTN_PIN, true);   /* clean edges from a slow, pulled-up line */
    /* BIOSEL hands pins to the BIO co-processor, which then overrides
     * GPIO on that pin. Start from none handed over (the official HAL
     * never clears it); biob_start hands over only the BID pin, as an
     * input, for the BIO core that double-checks presses (bio/bio_btn.c). */
    IOX_REG(IOX_BIOSEL_OFFSET) = 0;
    VP("step bio");
    biob_start();                                 /* before interrupts: see bio/bio_btn.c */

    VP("step oled");
    oled_init();

    VP("step irq");
    irq_init();
    irq_set_handler(IRQ_TIMER0, on_timer0);
    timer0_start_periodic_ms(BTN_TICK_MS);

    link_rx_start();
    link_send("\nBOOT baobid-tag " FW_VERSION "\n");
    {
        int created = 0;
        VP("step keccak");
        keccak_hw_init();              /* before the wallet: its checks hash too */
        VP("step vault_open");
        wallet_rc = wallet_init(&created, &wallet_sign_ms);
        wallet_new = created;
        VP("step owner");
        owner_load();
        send_addr();
#ifdef VAULT_PROBE
        /* Bench proof for the BAO_MMU build only (tag/sdk/README.md): app
         * code tries to read the key's RRAM page. The MMU must stop it with
         * a load page fault, which the SDK prints on this UART and halts. */
        /* The XIAO sleeps while the Dabao is silent and needs a few seconds
         * to wake and come back on USB: talk for 8 s before the read. */
        for (int i = 0; i < 8; i++) { send_addr(); delay_ms(1000); }
        link_send("VAULTPROBE app code reads the key page 0x60160000 now\n");
        delay_ms(50);
        (void)*(volatile uint32_t *)0x60160000u;
        link_send("VAULTPROBE FAIL the key page is readable\n");   /* only reached if the read worked */
#endif
    }

    char line[LINE_MAX + 1];
    uint32_t len = 0;
    bool overflow = false;
    bool held = false;
    uint32_t presses_seen = 0;
    uint64_t flash_until = 0;
    enum tag_state st_sent = ST_IDLE;
    uint32_t lot_sent = 0xFFFFFFFFu, price_sent = 0xFFFFFFFFu;
    bool lead_sent = false;
    uint32_t loop_max = 0;
    uint64_t loop_start = millis();
    uint64_t next_hb = millis() + 1000;
    uint64_t next_draw = 0;
    bool link_was_ok = false;
    uint32_t shown_left = 0;
    bool animating = true;
    last_rx_at = 0;

    while (1) {
        uint64_t now = millis();
        if (now - loop_start > loop_max) loop_max = (uint32_t)(now - loop_start);
        loop_start = now;
        biob_poll(now);                               /* the BIO core's press count */

        /* ---- lines from the XIAO ---- */
        uint8_t chunk[64];
        uint32_t got;
        while ((got = link_read(chunk, sizeof(chunk))) > 0) {
            last_rx_at = now;
            for (uint32_t i = 0; i < got; i++) {
                char c = (char)chunk[i];
                if (c == '\r') continue;
                if (c != '\n') {
                    if (len < LINE_MAX) line[len++] = c;
                    else overflow = true;
                    continue;
                }
                line[len] = 0;
                if (overflow) send_err("long");
                else if (len > 0) handle_line(line, now);
                len = 0;
                overflow = false;
            }
        }

        /* ---- BID presses counted by the timer interrupt ---- */
        if (held != btn_held_isr) { held = btn_held_isr; }
        uint32_t isr_presses = btn_presses_isr;
        if (isr_presses != presses_seen) {
            uint64_t at = btn_press_ms[presses_seen % PRESS_RING];
            presses_seen++;                 /* one press per pass, none lost */
            presses++;
            enum tag_state st_at = state;
            bool lead_at = leading;
            on_bid_press(now);              /* the BID line goes out first */
            screen_skip_intro();
            flash_until = now + PRESS_FLASH_MS;
            next_draw = 0;                  /* show the result of the press at once */
            char msg[64] = "BTN ";
            cat_uint(msg, presses);
            cat(msg, " st="); cat(msg, state_name[st_at]);
            cat(msg, " lead="); cat_uint(msg, lead_at ? 1u : 0u);
            cat(msg, " lag="); cat_uint(msg, now >= at ? (uint32_t)(now - at) : 0u);
            cat(msg, "\n");
            link_send(msg);
        }

        /* ---- claim with no BID press ---- */
        if (claim_pending && now >= claim_until) {
            char out[40] = "CLAIMNO ";
            cat_uint(out, claim_nonce); cat(out, " timeout\n");
            link_send(out);
            claim_pending = false;
            set_notice("Claim cancelled", now);
        }
        if (claim_pending) {                 /* the claim screen's timer bar moves */
            static uint32_t shown_claim_s;
            uint32_t cs = (uint32_t)((claim_until - now) / 250u);
            if (cs != shown_claim_s) { shown_claim_s = cs; dirty = true; }
        }

        /* ---- bid with no answer ---- */
        if (state == ST_PENDING && (now - bid_sent_at) >= BID_TIMEOUT_MS) {
            state = ST_OPEN;
            set_notice("No answer, try again", now);
        }

        /* ---- notices expiring, link coming and going ---- */
        if (notice_until && now >= notice_until) { notice_until = 0; dirty = true; }
        bool link_ok = last_rx_at && (now - last_rx_at) < LINK_LOST_MS;
        if (link_ok != link_was_ok) { link_was_ok = link_ok; dirty = true; }
        static uint32_t shown_runs;
        if (state == ST_IDLE && run_head != shown_runs) { shown_runs = run_head; dirty = true; }
        static uint32_t shown_presses;
        if (btn_presses_isr != shown_presses) { shown_presses = btn_presses_isr; dirty = true; }
        if (ends_at && (state == ST_OPEN || state == ST_PENDING)) {
            uint32_t s = secs_left(now);
            if (s != shown_left) { shown_left = s; dirty = true; }
        }

        /* LED is on whenever the chip sees the button down (raw pin), so a
         * press that does not light it never reached the chip. */
        gpio_put(LED_PORT, LED_PIN, btn_raw_low || now < flash_until || led_on(now, held));

        /* ---- pin-register dump for the BID pin's port, at boot and every 10 s ---- */
        static uint64_t next_iox;
        if (now >= next_iox) {
            next_iox = now + 10000u;
            char il[160] = "IOX";
            cat(il, " af=");   cat_hex(il, IOX_REG(0x0008u));
            cat(il, " oe=");   cat_hex(il, IOX_PB(0x148u));
            cat(il, " pu=");   cat_hex(il, IOX_PB(0x160u));
            cat(il, " in=");   cat_hex(il, IOX_PB(0x178u));
            cat(il, " out=");  cat_hex(il, IOX_PB(0x130u));
            cat(il, " schm="); cat_hex(il, IOX_PB(0x230u));
            cat(il, " bio=");  cat_hex(il, IOX_REG(IOX_BIOSEL_OFFSET));
            cat(il, "\n");
            link_send(il);
        }

        /* ---- button diagnostics: one RUN line per low stretch, at most 20 a second ---- */
        static uint32_t run_sent, runs_this_sec, runs_dropped;
        static uint64_t run_sec;
        if (now - run_sec >= 1000u) { run_sec = now; runs_this_sec = 0; }
        while (run_sent != run_head) {
            if (run_head - run_sent > RUN_RING) { runs_dropped += run_head - run_sent - RUN_RING; run_sent = run_head - RUN_RING; }
            struct btn_run_rec r = run_ring[run_sent % RUN_RING];
            run_sent++;
            if (runs_this_sec >= 20u) { runs_dropped++; continue; }
            runs_this_sec++;
            char rl[40] = "RUN ";
            cat_uint(rl, r.ms);
            cat(rl, " c="); cat_uint(rl, r.counted);
            cat(rl, " h="); cat_uint(rl, r.held_before);
            cat(rl, "\n");
            link_send(rl);
        }

        /* ---- tell the gateway whenever what the screen shows changes ---- */
        if (state != st_sent || lot_id != lot_sent || price != price_sent || leading != lead_sent) {
            st_sent = state; lot_sent = lot_id; price_sent = price; lead_sent = leading;
            char st[80] = "ST ";
            cat(st, state_name[state]);
            cat(st, " lot="); cat_uint(st, lot_id);
            cat(st, " price="); cat_uint(st, price);
            cat(st, " lead="); cat_uint(st, leading ? 1u : 0u);
            cat(st, "\n");
            link_send(st);
        }

        /* ---- heartbeat ---- */
        if (now >= next_hb) {
            next_hb = now + 2000;
            char hb[200] = "HB ";
            cat_uint(hb, (uint32_t)(now / 1000));
            cat(hb, " st="); cat(hb, state_name[state]);
            cat(hb, " lot="); cat_uint(hb, lot_id);
            cat(hb, " price="); cat_uint(hb, price);
            cat(hb, " lead="); cat_uint(hb, leading ? 1u : 0u);
            cat(hb, " left="); cat_uint(hb, secs_left(now));
            cat(hb, " btn="); cat_uint(hb, presses);
            cat(hb, " bad="); cat_uint(hb, bad_lines);
            cat(hb, " i2c="); cat_uint(hb, i2c_khz);
            cat(hb, " loop="); cat_uint(hb, loop_max);
            cat(hb, " tick="); cat_uint(hb, isr_ticks);
            cat(hb, " held="); cat_uint(hb, btn_held_isr ? 1u : 0u);
            cat(hb, " pin="); cat_uint(hb, gpio_get(BTN_PORT, BTN_PIN) ? 1u : 0u);
            cat(hb, " runs="); cat_uint(hb, run_head);
            cat(hb, " rdrop="); cat_uint(hb, runs_dropped);
            cat(hb, " pay="); cat_uint(hb, (uint32_t)pay_state);
            cat(hb, " bio="); cat(hb, biob_name());
            cat(hb, " biop="); cat_uint(hb, biob_presses);
            cat(hb, " bioff="); cat_uint(hb, biob_disagree);
            loop_max = 0;
            cat(hb, "\n");
            link_send(hb);
        }

        /* ---- OLED: as soon as something changed, and every frame while
         *      an animation runs (only changed pixels are sent) ---- */
        if ((dirty || animating) && now >= next_draw) {
            dirty = false;
            next_draw = now + DRAW_GAP_MS;
            animating = draw(now);
        }
    }
}
