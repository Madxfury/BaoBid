/*
 * BaoBid TAG screens: a 128x64 one-bit canvas and every screen the TAG
 * shows, animations included.
 *
 * Plain C99 with no SDK or libc calls, so the same file runs on the Dabao
 * (main.c includes it) and on a desktop, where preview/preview.c renders
 * the GIFs in tag/README.md from exactly this code.
 *
 * Time is passed in, never read: screen_render(&in, now_ms) draws the
 * frame for that moment into fb[][] and returns true while the picture is
 * still moving. Every number a bidder is asked to sign or pay comes from
 * the scr_in the firmware fills in, so the screen can never show one
 * amount while the chip signs another.
 *
 * Canvas layout matches the SSD1306/SH1106: fb[page][column], 8 pages of
 * 8 pixel rows, bit 0 = top row of the page.
 */

#include "gfx.c"

enum scr_mode { SCR_IDLE, SCR_OPEN, SCR_PENDING, SCR_WON, SCR_LOST };
enum scr_pay  { SCR_PAY_NONE, SCR_PAY_ASKED, SCR_PAY_SENT, SCR_PAY_DONE, SCR_PAY_FAILED };

struct scr_in {
    uint8_t     mode;        /* enum scr_mode */
    uint8_t     pay;         /* enum scr_pay, when mode is SCR_WON */
    bool        leading;     /* this TAG holds the highest bid */
    bool        link_ok;     /* the XIAO is talking to us */
    bool        over_cap;    /* the next bid would pass the spend cap */
    const char *name;        /* "TAG 1" */
    const char *addr;        /* "0x..." EIP-55, or 0 when there is no wallet */
    int         wallet_err;  /* shown when addr is 0 */
    bool        keccak_hw;   /* Keccak runs on the chip's hash engine (it passed its self-test) */
    const char *title;       /* lot title */
    const char *notice;      /* one-line notice, or 0 */
    uint32_t    lot, price, step, my_bid;
    uint32_t    left_ms;     /* time left on the lot */
    uint32_t    total_ms;    /* length of the countdown; 0 = no countdown */
    uint32_t    cap;         /* the most this TAG will bid: the owner's limit, or the hard cap */
    const char *owner;       /* who claimed this TAG, or 0 */
    uint32_t    owner_changed_at;   /* ms when a claim or release was just confirmed; 0 = not this boot */
    bool        claim;       /* a claim is waiting for the BID press */
    const char *claim_name;  /* "" = a release */
    uint32_t    claim_limit, claim_left_ms;
    const uint8_t *claim_digest;   /* EIP-712 Digest of the waiting claim (32 bytes), or 0 */
    const uint8_t *pay_digest;     /* ERC-8213 Calldata Digest of pay(lot) (32 bytes), or 0 */
};

/* ===================== what changed, and when ===================== */

static struct {
    bool     started, boot_done;
    uint32_t boot_at, boot_end;
    int      boot_yaw_end;
    uint8_t  mode;
    uint32_t mode_at;
    uint32_t lot;
    uint32_t price, old_price, price_at;
    bool     leading;
    uint32_t outbid_at;
    uint8_t  pay;
    uint32_t pay_at;
} A;

/* Switch-on: the intro (3.2 s), then the name card writes itself in
 * (about 1.3 s) and stays long enough to read before it slides away. */
#define CARD_AT 3200u
#define BOOT_MS 8000u

/* The bidder pressed BID, or a lot opened: no more intro. */
static void screen_skip_intro(void) { A.boot_done = true; }

static void note_changes(const struct scr_in *s, uint32_t now)
{
    if (!A.started) {
        A.started = true; A.boot_at = now; A.boot_done = false;
        A.mode = s->mode; A.mode_at = now; A.lot = s->lot;
        A.price = A.old_price = s->price; A.price_at = 0;
        A.leading = s->leading; A.outbid_at = 0; A.pay = s->pay; A.pay_at = now;
    }
    if (!A.boot_done && (s->mode != SCR_IDLE || now - A.boot_at >= BOOT_MS)) {
        A.boot_done = true;
        A.boot_end = now;
    }
    uint8_t m = s->mode == SCR_PENDING ? SCR_OPEN : s->mode;   /* pending is part of bidding */
    uint8_t am = A.mode == SCR_PENDING ? SCR_OPEN : A.mode;
    if (m != am || s->lot != A.lot) { A.mode_at = now; A.price_at = 0; A.outbid_at = 0; A.old_price = s->price; A.price = s->price; }
    A.mode = s->mode;
    A.lot = s->lot;
    if (s->price != A.price) { A.old_price = A.price; A.price = s->price; A.price_at = now; }
    if (A.leading && !s->leading && (s->mode == SCR_OPEN || s->mode == SCR_PENDING)) A.outbid_at = now;
    A.leading = s->leading;
    if (s->pay != A.pay) { A.pay = s->pay; A.pay_at = now; }
}

/* ============================ screens ============================ */

static int idle_yaw(uint32_t now)
{
    uint32_t t0 = A.boot_end ? A.boot_end : now;
    return A.boot_yaw_end + (int)((now - t0) * 256u / 5200u);
}

static void draw_link(int x, int y, const struct scr_in *s, uint32_t now)
{
    if (s->link_ok) {
        radio_icon(x, y, now);
        text(x + 10, y + 1, "linked", 1, true);
    } else if ((now / 500u) % 2u == 0u) {
        pill(x, y, 48, 9, "NO LINK", true);
    }
}

/* An inverted bar with a call to press and chevrons running at both ends. */
static void press_bar(int y, const char *label, uint32_t now)
{
    rect_fill(0, y - 2, 128, 13, true);
    text_c(y + 1, label, 1, false);
    int ph = (int)((now / 120u) % 6u);
    for (int k = 0; k < 2; k++) {
        int ax = 3 + ph + k * 4;
        px_off(ax, y + 1); px_off(ax + 1, y + 2); px_off(ax + 2, y + 3); px_off(ax + 2, y + 4);
        px_off(ax + 2, y + 5); px_off(ax + 1, y + 6); px_off(ax, y + 7);
        int bx = 124 - ph - k * 4;
        px_off(bx, y + 1); px_off(bx - 1, y + 2); px_off(bx - 2, y + 3); px_off(bx - 2, y + 4);
        px_off(bx - 2, y + 5); px_off(bx - 1, y + 6); px_off(bx, y + 7);
    }
}

/* The owner's name in the right-hand panel: big when it fits. */
static void owner_big(int y, const char *n)
{
    if (slen(n) <= 6) text(51, y, n, 2, true);
    else text(51, y + 4, n, 1, true);
}

static void idle_panel(const struct scr_in *s, uint32_t now)
{
    char l[24];
    if (s->owner) owner_big(3, s->owner);
    else text(51, 3, s->name, 2, true);
    text(51, 23, "waiting for", 1, true);
    text(51, 32, "a lot", 1, true);
    ellipsis(82, 38, now);
    if (s->owner && s->addr) { l[0] = 0; s_cat(l, "limit "); s_eth(l, s->cap); text(51, 44, l, 1, true); }
    else if (s->addr) { s_short_addr(l, s->addr); text(51, 44, l, 1, true); }
    else { l[0] = 0; s_cat(l, "WALLET ERR "); s_uint(l, (uint32_t)(s->wallet_err < 0 ? -s->wallet_err : s->wallet_err)); text(51, 44, l, 1, true); }
    draw_link(51, 54, s, now);
}

/* The switch-on name card; t: ms since it started appearing. */
static void boot_card(const struct scr_in *s, uint32_t t)
{
    char l[24];
    int w = ease_out(prog(t, 0, 450));
    int edge = 48 + w * 80 / 1024;
    clip(48, 0, edge, 64);
    text(51, 3, "BaoBid", 2, true);
    clip(48, 0, 128, 64);
    if (w < 1024) rect_fill(edge, 1, 2, 18, true);   /* the wiping bar */
    if (t >= 350) {
        if (s->owner) {                 /* greets its owner, on its own screen only */
            l[0] = 0;
            if (slen(s->owner) <= 9) s_cat(l, "Hi ");
            s_cat(l, s->owner);
            text(51, 23, l, 1, true);
        }
        else text(51, 23, s->name, 1, true);
    }
    if (t >= 550) {
        if (s->addr) { text(51, 33, "key ok", 1, true); tick_mark(89, 35, prog(t, 550, 350)); }
        else text(51, 33, "no key", 1, true);
    }
    if (t >= 750 && s->addr) {
        s_short_addr(l, s->addr);
        int n = (int)((t - 750) / 35u);
        if (n < slen(l)) l[n] = 0;
        text(51, 44, l, 1, true);
    }
    if (t >= 950) {                     /* who hashes: the chip's engine, or software */
        text(51, 54, s->keccak_hw ? "keccak hw" : "keccak sw", 1, true);
        if (s->keccak_hw) tick_mark(109, 56, prog(t, 950, 350));
    }
}

#define HANDOVER_MS 1200u      /* one card slides up and away, the next rises in */
#define WELCOME_MS 3000u

/* Just claimed (or released): the new owner's name drops in letter by
 * letter among sparkles, then the waiting panel slides back. */
static void welcome_panel(const struct scr_in *s, uint32_t t, uint32_t now)
{
    char l[24];
    if (!s->owner) {
        text(51, 8, "released", 1, true);
        text(51, 22, s->name, 2, true);
        text(51, 42, "is free", 1, true);
        tick_mark(96, 44, prog(t, 300, 400));
        return;
    }
    text(51, 4, "Hello,", 1, true);
    const char *n = s->owner;
    int sc = slen(n) <= 6 ? 2 : 1, adv = 6 * sc, y0 = sc == 2 ? 16 : 20;
    for (int i = 0; n[i]; i++) {
        int k = ease_out(prog(t, 150u + (uint32_t)i * 70u, 320));
        if (k <= 0) continue;
        glyph(51 + i * adv, lerp(-14, y0, k), n[i], sc, true);
    }
    if (t > 900u) {
        l[0] = 0; s_cat(l, "max "); s_eth(l, s->cap); s_cat(l, " ETH");
        int c = (int)((t - 900u) / 30u);
        if (c < slen(l)) l[c] = 0;
        text(51, 38, l, 1, true);
    }
    if (t > 1500u) { text(51, 50, "signed", 1, true); tick_mark(90, 52, prog(t, 1500, 400)); }
    sparkle(56, 34, now, 0);
    sparkle(122, 12, now, 300);
    sparkle(116, 36, now, 600);
}

/* The check code: the first and last four hex digits of the digest the
 * chip is about to sign, the way wallets shorten an address. The website
 * shows the same code (and the whole digest, ERC-8213) next to the request,
 * so the holder can see that the TAG signs what the website asked for. */
static void draw_check(int y, const uint8_t d[32])
{
    static const char hx[] = "0123456789abcdef";
    char a[12] = "check ", b[5];
    int k = slen(a);
    for (int i = 0; i < 2; i++) { a[k++] = hx[d[i] >> 4]; a[k++] = hx[d[i] & 15]; }
    a[k] = 0;
    for (int i = 0; i < 2; i++) { b[2 * i] = hx[d[30 + i] >> 4]; b[2 * i + 1] = hx[d[30 + i] & 15]; }
    b[4] = 0;
    int w = text_w(a, 1) + 7 + text_w(b, 1) - 1;
    int x = (128 - w) / 2;
    text(x, y, a, 1, true);
    x += text_w(a, 1);
    for (int i = 0; i < 3; i++) px_on(x + i * 2, y + 6);       /* a small ellipsis */
    text(x + 7, y, b, 1, true);
}

/* Someone asked to own (or free) this TAG: what they get, and the press. */
static bool draw_claim(const struct scr_in *s, uint32_t now)
{
    char l[32];
    bool release = !s->claim_name || !s->claim_name[0];
    rect_fill(0, 0, 128, 9, true);
    text(2, 1, s->name, 1, false);
    text_r(126, 1, release ? "RELEASE" : "CLAIM", 1, false);
    const char *big = release ? s->name : s->claim_name;
    if (slen(big) <= 10) text_c(13, big, 2, true);
    else text_c(17, big, 1, true);
    l[0] = 0;
    if (release) { s_cat(l, "owner "); s_cat(l, s->owner ? s->owner : "-"); }
    else { s_cat(l, "limit "); s_eth(l, s->claim_limit); s_cat(l, " ETH a bid"); }
    text_c(30, l, 1, true);
    if (s->claim_digest) draw_check(39, s->claim_digest);
    press_bar(51, "Press BID: sign", now);
    int w = (int)((uint64_t)s->claim_left_ms * 128u / 30000u);
    rect_fill(0, 63, w, 1, true);
    return true;
}


static bool draw_idle(const struct scr_in *s, uint32_t now)
{
    /* right after the switch-on card: it slides up and away while the
     * waiting panel rises in under it, and the stars fade in */
    uint32_t since = A.boot_end ? now - A.boot_end : HANDOVER_MS;
    int k = since < HANDOVER_MS ? ease_in_out(prog(since, 0, HANDOVER_MS)) : 1024;
    int keep = g_fade;
    g_fade = k * 16 / 1024;
    starfield(now, 0, 46);
    g_fade = keep;
    uint32_t wt = s->owner_changed_at && now - s->owner_changed_at < WELCOME_MS + HANDOVER_MS
                  ? now - s->owner_changed_at : 0xFFFFFFFFu;
    int extra = wt < WELCOME_MS ? ease_out(prog(wt, 0, 1600)) * 256 / 1024 : 0;   /* one quick turn */
    diamond(idle_yaw(now) + extra, 22, 32, 21);
    rect_fill(47, 0, 81, 64, false);
    if (wt < WELCOME_MS) {
        welcome_panel(s, wt, now);
    } else if (wt != 0xFFFFFFFFu) {                 /* welcome slides up, waiting panel rises */
        int h = ease_in_out(prog(wt, WELCOME_MS, HANDOVER_MS));
        clip(48, 0, 128, 64);
        g_oy = -(h * 64 / 1024);
        welcome_panel(s, WELCOME_MS, now);
        g_oy = 64 - h * 64 / 1024;
        idle_panel(s, now);
        g_oy = 0;
        unclip();
    } else if (k < 1024) {
        clip(48, 0, 128, 64);
        g_oy = -(k * 64 / 1024);
        boot_card(s, 10000u);
        g_oy = 64 - k * 64 / 1024;
        idle_panel(s, now);
        g_oy = 0;
        unclip();
    } else {
        idle_panel(s, now);
    }
    return true;
}

/* Switch-on: the shared intro (gfx.c), then the name card. */
static bool draw_boot(const struct scr_in *s, uint32_t now)
{
    uint32_t t = now - A.boot_at;
    A.boot_yaw_end = intro_draw(t);
    if (t >= CARD_AT) { boot_card(s, t - CARD_AT); unclip(); }   /* name card */
    return true;
}

/* The price, with an odometer roll when it changes and a shake when this
 * TAG has just been outbid. */
static void draw_price(const struct scr_in *s, uint32_t now, int y)
{
    char nw[12] = "", od[12] = "";
    s_uint(nw, s->price);
    s_uint(od, A.old_price);
    int scale = slen(nw) <= 6 ? 3 : 2;
    int adv = 6 * scale, h = 7 * scale;
    int wn = slen(nw) * adv - scale;
    int x0 = (128 - wn) / 2;
    if (A.outbid_at && now - A.outbid_at < 450u) {
        int t = (int)(now - A.outbid_at);
        x0 += isin(t * 256 / 90) * 3 * (450 - t) / 450 / 1024;
    }
    int roll = A.price_at ? ease_out(prog(now, A.price_at, 260)) : 1024;
    if (roll >= 1024 || slen(od) != slen(nw) || scale != (slen(od) <= 6 ? 3 : 2)) {
        if (roll < 1024) {                             /* lengths differ: slide the whole number */
            clip(0, y, 128, y + h);
            text(x0, y + h - (h * roll >> 10), nw, scale, true);
            int wo = slen(od) * adv - scale;
            text((128 - wo) / 2, y - (h * roll >> 10), od, scale, true);
            unclip();
        } else {
            text(x0, y, nw, scale, true);
        }
        return;
    }
    clip(0, y, 128, y + h);
    for (int i = 0; nw[i]; i++) {
        int x = x0 + i * adv;
        if (nw[i] == od[i]) { glyph(x, y, nw[i], scale, true); continue; }
        glyph(x, y - (h + 2) * roll / 1024, od[i], scale, true);
        glyph(x, y + (h + 2) - (h + 2) * roll / 1024, nw[i], scale, true);
    }
    unclip();
}

/* The header bar: the TAG's number on the left, the lot and its state on
 * the right. Never the owner's name: bidding is anonymous, so a screen in
 * the room shows only "TAG 1". When both sides do not fit, the lot becomes
 * "#" and its last four digits. */
static void draw_header(const struct scr_in *s, const char *right)
{
    char r[32] = "LOT ";
    s_uint(r, s->lot);
    if (right && right[0]) { s_cat(r, " "); s_cat(r, right); }
    if (text_w(s->name, 1) + text_w(r, 1) > 116) {
        char d[12] = "";
        s_uint(d, s->lot);
        int n = slen(d);
        r[0] = '#'; r[1] = 0;
        s_cat(r, n > 4 ? d + n - 4 : d);
        if (right && right[0]) { s_cat(r, " "); s_cat(r, right); }
    }
    rect_fill(0, 0, 128, 9, true);
    text(2, 1, s->name, 1, false);
    text_r(126, 1, r, 1, false);
}

/* A title longer than a line scrolls past like a ticker. */
static void draw_title(const char *title, int y, uint32_t now, uint32_t since)
{
    int w = text_w(title, 1);
    if (w <= 128) { text_c(y, title, 1, true); return; }
    int span = w + 24;
    int off = (int)(((now - since) / 40u) % (uint32_t)span);
    clip(0, y, 128, y + 8);
    text(-off, y, title, 1, true);
    text(-off + span, y, title, 1, true);
    unclip();
}

static void draw_countdown(const struct scr_in *s, uint32_t now)
{
    char l[12] = "";
    if (!s->total_ms) return;
    uint32_t left = s->left_ms;
    uint32_t sec = (left + 999u) / 1000u;
    bool hurry = left > 0 && left <= 5000u;
    if (left == 0) s_copy(l, "closing", 10);
    else { s_uint(l, sec / 60u); s_cat(l, sec % 60u < 10u ? ":0" : ":"); s_uint(l, sec % 60u); }
    int tw = text_w(l, 1);
    int bw = 128 - tw - 4;
    uint32_t total = s->total_ms < left ? left : s->total_ms;
    int fill = total ? (int)((uint64_t)left * (uint64_t)(bw - 2) / total) : 0;
    bool blink_off = hurry && (now / 200u) % 2u == 1u;
    rect_frame(0, 58, bw, 5);
    if (!blink_off) rect_fill(1, 59, fill, 3, true);
    if (hurry && !blink_off) pill(bw + 2, 56, tw + 2, 8, l, true);
    else text(bw + 3, 57, l, 1, true);
}

static bool draw_bidding(const struct scr_in *s, uint32_t now)
{
    char l[32];
    draw_header(s, s->link_ok ? 0 : ((now / 500u) % 2u ? "NO LINK" : ""));
    draw_title(s->title, 11, now, A.mode_at);
    draw_price(s, now, 21);

    int y = 45;
    if (s->notice) {
        pill(0, y - 1, 128, 10, s->notice, true);
    } else if (s->mode == SCR_PENDING) {
        l[0] = 0; s_cat(l, "bid "); s_uint(l, s->my_bid); s_cat(l, " signed");
        int w = text_w(l, 1);
        spinner((128 - w) / 2 - 6, y + 3, now);
        text((128 - w) / 2 + 4, y, l, 1, true);
    } else if (s->leading) {
        pill(36, y - 1, 56, 10, "YOU LEAD", true);
        sparkle(29, y + 1, now, 0);
        sparkle(99, y + 6, now, 300);
        sparkle(24, y + 7, now, 600);
        sparkle(104, y, now, 450);
    } else if (s->over_cap) {
        l[0] = 0; s_cat(l, "over limit "); s_eth(l, s->cap); s_cat(l, " ETH");
        text_c(y, l, 1, true);
    } else {
        l[0] = 0; s_cat(l, "BID "); s_uint(l, s->price + s->step); s_cat(l, " = ");
        s_eth(l, s->price + s->step); s_cat(l, " ETH");
        text_c(y, l, 1, true);
    }
    draw_countdown(s, now);
    return true;
}

static bool draw_won(const struct scr_in *s, uint32_t now)
{
    char l[32];
    uint32_t t = now - A.mode_at;
    draw_header(s, "WON");

    /* "YOU WON": letters drop in one after another */
    const char *msg = "YOU WON";
    int x0 = (128 - (text_w(msg, 2) - 2)) / 2;
    for (int i = 0; msg[i]; i++) {
        int k = ease_out(prog(t, (uint32_t)i * 70u, 380));
        int y = lerp(-16, 12, k);
        glyph(x0 + i * 12, y, msg[i], 2, true);
    }

    if (t < 2600u) {                                  /* fireworks, then the details */
        firework(22, 40, t, 1);
        firework(106, 36, t > 350u ? t - 350u : 2000u, 2);
        firework(64, 46, t > 800u ? t - 800u : 2000u, 3);
        firework(36, 34, t > 1300u ? t - 1300u : 2000u, 4);
        firework(92, 46, t > 1600u ? t - 1600u : 2000u, 5);
        return true;
    }
    int reveal = ease_out(prog(t, 2600, 400));
    clip(0, 0, reveal * 128 / 1024, 64);
    l[0] = 0; s_uint(l, s->price); s_cat(l, " = "); s_eth(l, s->price); s_cat(l, " ETH");
    text_c(29, l, 1, true);
    if (s->pay == SCR_PAY_ASKED && s->pay_digest) draw_check(38, s->pay_digest);   /* what the press signs */
    else draw_title(s->title, 38, now, A.mode_at);
    unclip();

    int y = 50;
    uint32_t pt = now - A.pay_at;
    if (s->notice && s->pay != SCR_PAY_DONE && s->pay != SCR_PAY_ASKED) {
        pill(0, y - 1, 128, 11, s->notice, true);
        return true;
    }
    switch (s->pay) {
    case SCR_PAY_ASKED:                               /* the call to press */
        press_bar(y, "Press BID to PAY", now);
        break;
    case SCR_PAY_SENT: {                              /* blocks join a chain */
        text(4, y, "paying", 1, true);
        int n = (int)((pt / 220u) % 7u);
        for (int i = 0; i < 6; i++) {
            int bx = 46 + i * 13;
            rect_frame(bx, y - 1, 9, 9);
            if (i < n) rect_fill(bx + 2, y + 1, 5, 5, true);
            if (i > 0) line(bx - 4, y + 3, bx - 1, y + 3);
        }
        break;
    }
    case SCR_PAY_DONE: {                              /* a coin drops in, a tick draws */
        int k = prog(now, A.pay_at, 650);
        int cy = lerp(y - 30, y + 4, ease_out(k));
        if (k >= 1024) {                               /* little bounce */
            uint32_t b = now - A.pay_at - 650u;
            if (b < 240u) cy -= isin((int)(b * 128u / 240u)) * 3 / 1024;
        }
        clip(0, 47, 128, 64);                         /* below the title */
        coin(10, cy);
        unclip();
        if (now - A.pay_at > 500u) {
            l[0] = 0; s_cat(l, "PAID "); s_eth(l, s->price); s_cat(l, " ETH");
            text(22, y, l, 1, true);
            tick_mark(115, y + 2, prog(now, A.pay_at + 700u, 350));
        }
        break;
    }
    case SCR_PAY_FAILED:
        pill(0, y - 1, 128, 11, "payment failed", true);
        break;
    default:
    {   /* centred with its three dots */
        int w = text_w("waiting to pay", 1) - 1 + 2 + 8;
        int x = (128 - w) / 2;
        text(x, y, "waiting to pay", 1, true);
        ellipsis(x + text_w("waiting to pay", 1) + 1, y + 6, now);
    }
        break;
    }
    return true;
}

static bool draw_lost(const struct scr_in *s, uint32_t now)
{
    char l[32];
    uint32_t t = now - A.mode_at;
    draw_header(s, "SOLD");
    int keep = g_fade;
    g_fade = t < 600u ? (int)t * 16 / 600 : 16;        /* dissolves in */
    text_c(14, "SOLD", 3, true);
    g_fade = keep;
    text_c(40, "to another TAG", 1, true);
    l[0] = 0; s_cat(l, "at "); s_uint(l, s->price); s_cat(l, " = "); s_eth(l, s->price); s_cat(l, " ETH");
    text_c(51, l, 1, true);
    return t < 700u;
}

/* Draw the frame for `now` into fb. Returns true while it is animating. */
static bool screen_render(const struct scr_in *s, uint32_t now)
{
    note_changes(s, now);
    canvas_clear();
    unclip();
    g_fade = 16;
    if (s->claim) A.boot_done = true;            /* a claim never waits for the intro */
    if (!A.boot_done) return draw_boot(s, now);
    switch (s->mode) {
    case SCR_IDLE:    return s->claim ? draw_claim(s, now) : draw_idle(s, now);
    case SCR_OPEN:
    case SCR_PENDING: return draw_bidding(s, now);
    case SCR_WON:     return draw_won(s, now);
    default:          return draw_lost(s, now);
    }
}
