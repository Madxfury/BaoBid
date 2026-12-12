/*
 * BaoBid gateway screens: what the auctioneer's box shows, animations
 * included, drawn with the same engine as the TAGs (gfx.h).
 *
 * Plain C that also compiles as C++, with no Arduino calls, so the
 * desktop preview (gateway/preview) renders exactly this code. Time is
 * passed in: gw_render(&in, now_ms) draws the frame for that moment into
 * fb[][] and returns true while the picture is moving.
 *
 *   switch-on  the TAGs' intro (flash, shock rings, the Ethereum mark
 *              bursting out with two moons), then a name card that slides
 *              away into the lobby
 *   lobby      the mark turning among stars, both TAGs with live status;
 *              a beam shoots to a TAG's row when it becomes READY
 *   bidding    lot, ticker title, the price rolling like an odometer, a
 *              "+step" that floats up and a burst around the leader on
 *              each bid, a countdown bar that pulses in the last seconds
 *   sold       a gavel swings down and strikes, SOLD! slams in with a
 *              shake, fireworks, then the winner, the price in ETH and
 *              the payment status from the laptop
 *   unsold     dissolves in
 */
#pragma once
#include "gfx.h"

enum gw_phase { GW_IDLE, GW_OPEN, GW_SOLD, GW_UNSOLD };
/* same order as the sketch's TagState */
enum gw_tag { GW_T_SEARCHING, GW_T_LINKING, GW_T_LINKED, GW_T_READY, GW_T_OFF };

struct gw_in {
    uint8_t     phase;        /* enum gw_phase */
    uint8_t     tag[2];       /* enum gw_tag, TAG 1 and TAG 2 */
    const char *version;      /* gateway firmware, "4" */
    uint32_t    lot, price, step;
    int         leader;       /* 0, 1, or -1 for no bid yet */
    const char *title;
    uint32_t    left_ms;      /* time left on the open lot */
    uint32_t    total_ms;     /* length of the lot */
    const char *note;         /* payment status from the laptop, or "" */
    const char *owner[2];     /* who claimed TAG 1 / TAG 2 (tap-to-claim), or "" */
};

/* "Sanskar" when TAG t is claimed, else "TAG 1". */
static void gw_who(char *d, const struct gw_in *s, int t)
{
    d[0] = 0;
    if (s->owner[t] && s->owner[t][0]) s_copy(d, s->owner[t], 13);
    else { s_cat(d, "TAG "); s_uint(d, (uint32_t)t + 1u); }
}

static struct {
    bool     started, boot_done;
    uint32_t boot_at, boot_end;
    int      yaw_end;
    uint8_t  phase;
    uint32_t phase_at, lot;
    uint32_t price, old_price, price_at;
    int      leader;
    uint32_t bid_at;
    uint8_t  tag[2];
    uint32_t ready_at[2];
} G;

/* The box's display window hides the bottom rows of the panel, so
 * nothing is drawn below row 58. */
/* The visible window's middle is row 29, not 32: the TAGs' intro and the
 * lobby's mark are drawn this much higher on the gateway. */
#define GW_LIFT 3
#define GW_BOOT_MS 4400u
#define GW_HANDOVER_MS 700u

/* The OLED (and the slide switch) just came on: play the intro again. */
static void gw_screen_restart(uint32_t now)
{
    G.started = true; G.boot_done = false; G.boot_at = now; G.boot_end = 0;
}

static void gw_note_changes(const struct gw_in *s, uint32_t now)
{
    if (!G.started) gw_screen_restart(now);
    if (!G.boot_done && (s->phase != GW_IDLE || now - G.boot_at >= GW_BOOT_MS)) {
        G.boot_done = true;
        G.boot_end = s->phase == GW_IDLE ? now : 0;
    }
    if (s->phase != G.phase || s->lot != G.lot) {
        G.phase = s->phase; G.lot = s->lot; G.phase_at = now;
        G.price = G.old_price = s->price; G.price_at = 0;
        G.leader = s->leader; G.bid_at = 0;
    }
    if (s->price != G.price) { G.old_price = G.price; G.price = s->price; G.price_at = now; }
    if (s->leader != G.leader) { G.leader = s->leader; if (s->leader >= 0) G.bid_at = now; }
    for (int t = 0; t < 2; t++) {
        if (s->tag[t] == GW_T_READY && G.tag[t] != GW_T_READY) G.ready_at[t] = now;
        G.tag[t] = s->tag[t];
    }
}

/* ---------------------------- pieces ---------------------------- */

static void rect_invert(int x, int y, int w, int h)
{
    for (int yy = y; yy < y + h; yy++)
        for (int xx = x; xx < x + w; xx++)
            if (xx >= 0 && xx < 128 && yy >= 0 && yy < 64)
                fb[yy >> 3][xx] ^= (uint8_t)(1u << (yy & 7));
}

static void gw_header(const char *left, const char *right)
{
    rect_fill(0, 0, 128, 9, true);
    text(2, 1, left, 1, false);
    if (right) text_r(126, 1, right, 1, false);
}

static void gw_title(const char *title, int y, uint32_t now, uint32_t since)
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

/* The price at scale 3 (2 when long); changed digits roll like an odometer. */
static void gw_price(uint32_t price, uint32_t now, int y)
{
    char nw[12] = "", od[12] = "";
    s_uint(nw, price);
    s_uint(od, G.old_price);
    int scale = slen(nw) <= 6 ? 3 : 2;
    int adv = 6 * scale, h = 7 * scale;
    int x0 = (128 - (slen(nw) * adv - scale)) / 2;
    int roll = G.price_at ? ease_out(prog(now, G.price_at, 300)) : 1024;
    clip(0, y, 128, y + h);
    if (roll >= 1024 || slen(od) != slen(nw) || scale != (slen(od) <= 6 ? 3 : 2)) {
        if (roll < 1024) {
            text(x0, y + h - (h * roll >> 10), nw, scale, true);
            text((128 - (slen(od) * adv - scale)) / 2, y - (h * roll >> 10), od, scale, true);
        } else {
            text(x0, y, nw, scale, true);
        }
    } else {
        for (int i = 0; nw[i]; i++) {
            int x = x0 + i * adv;
            if (nw[i] == od[i]) { glyph(x, y, nw[i], scale, true); continue; }
            glyph(x, y - (h + 2) * roll / 1024, od[i], scale, true);
            glyph(x, y + (h + 2) - (h + 2) * roll / 1024, nw[i], scale, true);
        }
    }
    unclip();
}

/* A TAG's link state as a little icon (8x8 at x, y). */
static void gw_tag_icon(int x, int y, uint8_t st, uint32_t now)
{
    switch (st) {
    case GW_T_READY:
        radio_icon(x, y, now);
        break;
    case GW_T_OFF:
        rect_frame(x + 1, y + 1, 6, 6);
        line(x + 1, y + 1, x + 6, y + 6);
        break;
    default:
        spinner(x + 3, y + 3, now);
        break;
    }
}

static const char *gw_tag_word(uint8_t st)
{
    switch (st) {
    case GW_T_READY: return "ready";
    case GW_T_OFF:   return "off";
    case GW_T_LINKED:
    case GW_T_LINKING: return "link";
    default: return "scan";
    }
}

/* ---------------------------- lobby ---------------------------- */

static void gw_lobby_panel(const struct gw_in *s, uint32_t now)
{
    text(51, 3, "BaoBid", 2, true);
    for (int t = 0; t < 2; t++) {
        int y = 21 + t * 10;
        char l[16];
        gw_who(l, s, t);
        bool owned = s->owner[t] && s->owner[t][0];
        bool flash = G.ready_at[t] && now - G.ready_at[t] < 450u && ((now - G.ready_at[t]) / 75u) % 2u == 0u;
        if (flash) rect_fill(49, y - 1, 79, 10, true);
        gw_tag_icon(50, y, s->tag[t], now);
        if (owned && s->tag[t] == GW_T_READY) { l[11] = 0; text(61, y, l, 1, !flash); continue; }   /* the icon says ready */
        if (owned) l[5] = 0;
        text(61, y, l, 1, !flash);
        if (s->tag[t] == GW_T_OFF && (now / 500u) % 2u) continue;
        text_r(127, y, gw_tag_word(s->tag[t]), 1, !flash);
    }
    text(51, 41, "waiting for", 1, true);
    text(51, 50, "a lot", 1, true);
    ellipsis(82, 56, now);
}

/* The switch-on name card; t: ms since it started appearing. */
static void gw_card(const struct gw_in *s, uint32_t t)
{
    char l[16] = "gateway v";
    int w = ease_out(prog(t, 0, 450));
    int edge = 48 + w * 80 / 1024;
    clip(48, 0, edge, 64);
    text(51, 3, "BaoBid", 2, true);
    clip(48, 0, 128, 64);
    if (w < 1024) rect_fill(edge, 1, 2, 18, true);
    s_cat(l, s->version);
    if (t >= 350) text(51, 23, l, 1, true);
    if (t >= 550) { text(51, 33, "radio ok", 1, true); tick_mark(103, 35, prog(t, 550, 350)); }
    if (t >= 750) {
        char a[16] = "";
        s_copy(a, "2 TAGs paired", 14);
        int n = (int)((t - 750) / 35u);
        if (n < slen(a)) a[n] = 0;
        text(51, 44, a, 1, true);
    }
}

static int gw_idle_yaw(uint32_t now)
{
    uint32_t t0 = G.boot_end ? G.boot_end : now;
    return G.yaw_end + (int)((now - t0) * 256u / 5200u);
}

static bool gw_lobby(const struct gw_in *s, uint32_t now)
{
    uint32_t since = G.boot_end ? now - G.boot_end : GW_HANDOVER_MS;
    int k = since < GW_HANDOVER_MS ? ease_in_out(prog(since, 0, GW_HANDOVER_MS)) : 1024;
    int keep = g_fade;
    g_fade = k * 16 / 1024;
    starfield(now, 0, 46);
    g_fade = keep;
    diamond(gw_idle_yaw(now), 22, 32 - GW_LIFT, 21);
    rect_fill(47, 0, 81, 64, false);
    if (k < 1024) {
        clip(48, 0, 128, 64);
        g_oy = -(k * 64 / 1024);
        gw_card(s, 10000u);
        g_oy = 64 - k * 64 / 1024;
        gw_lobby_panel(s, now);
        g_oy = 0;
        unclip();
        return true;
    }
    gw_lobby_panel(s, now);
    /* a beam from the mark to a TAG that just became READY */
    for (int t = 0; t < 2; t++) {
        if (!G.ready_at[t] || now - G.ready_at[t] > 500u) continue;
        int p = prog(now, G.ready_at[t], 500);
        int ty = 24 + t * 10;
        for (int d = 0; d < 6; d++) {
            int q = p - d * 60;
            if (q < 0 || q > 1024) continue;
            px_on(lerp(36, 48, q), lerp(32 - GW_LIFT, ty, q));
        }
    }
    return true;
}

/* ---------------------------- bidding ---------------------------- */

static void gw_countdown(const struct gw_in *s, uint32_t now)
{
    if (!s->total_ms) return;
    uint32_t left = s->left_ms, total = s->total_ms < left ? left : s->total_ms;
    int fill = total ? (int)((uint64_t)left * 126u / total) : 0;
    bool hurry = left > 0 && left <= 5000u;
    bool off = hurry && (now / 200u) % 2u == 1u;
    rect_frame(0, 48, 128, 3);
    if (!off) rect_fill(1, 49, fill, 1, true);
    if (hurry && (now % 1000u) < 160u)        /* the header flashes each second */
        rect_invert(0, 0, 128, 9);
}

static bool gw_bidding(const struct gw_in *s, uint32_t now)
{
    char l[24] = "LOT ", r[12] = "";
    uint32_t left = s->left_ms, sec = (left + 999u) / 1000u;
    s_uint(l, s->lot);
    if (!s->total_ms) r[0] = 0;
    else if (left == 0) s_copy(r, "closing", 10);
    else { s_uint(r, sec / 60u); s_cat(r, sec % 60u < 10u ? ":0" : ":"); s_uint(r, sec % 60u); }
    gw_header(l, r);
    gw_title(s->title, 10, now, G.phase_at);
    gw_price(s->price, now, 18);

    /* "+step" floats up from the price after each bid */
    if (G.bid_at && now - G.bid_at < 700u) {
        int t = (int)(now - G.bid_at);
        char p[12] = "+";
        s_uint(p, s->step);
        int keep = g_fade;
        g_fade = 16 - t * 16 / 700;
        text(101, 30 - t * 12 / 700, p, 1, true);
        g_fade = keep;
    }

    /* who leads: plain text that opens out from the middle on each bid,
     * with rays, then two sparkles */
    if (s->leader >= 0) {
        char p[24];
        gw_who(p, s, s->leader);
        s_cat(p, " LEADS");
        int full = text_w(p, 1) - 1;
        int g = G.bid_at ? ease_out(prog(now, G.bid_at, 250)) : 1024;
        int w = 2 + (full - 2) * g / 1024;
        clip((128 - w) / 2, 0, (128 + w) / 2 + 1, 64);
        text_c(40, p, 1, true);
        unclip();
        int xl = (128 - full) / 2 - 3, xr = (128 + full) / 2 + 2;
        if (G.bid_at && now - G.bid_at < 450u) {
            int t = (int)(now - G.bid_at), d = 2 + t * 10 / 450;
            for (int k = -1; k <= 1; k++) {
                line(xl - d, 43 + k * d / 2, xl - d + 3, 43 + k * (d / 2 - 1));
                line(xr + d, 43 + k * d / 2, xr + d - 3, 43 + k * (d / 2 - 1));
            }
        } else {
            sparkle(xl - 3, 42, now, 0);
            sparkle(xr + 3, 44, now, 450);
        }
    } else {
        text_c(40, "no bids yet", 1, true);
    }

    gw_countdown(s, now);
    char n[20] = "next ";
    s_uint(n, s->price + s->step);
    text(0, 52, n, 1, true);
    for (int t = 0; t < 2; t++) {                       /* T1 / T2 link dots */
        int x = 99 + t * 23;
        glyph(x - 13, 52, 'T', 1, true);
        glyph(x - 7, 52, (char)('1' + t), 1, true);
        if (s->tag[t] == GW_T_READY) rect_fill(x, 53, 5, 5, true);
        else if ((now / 400u) % 2u) rect_frame(x, 53, 5, 5);
    }
    return true;
}

/* ---------------------------- sold ---------------------------- */

/* A gavel: handle from the pivot at angle a (0..255 per turn), head across
 * its tip. */
static void gw_gavel(int px, int py, int a)
{
    int c = icos(a), s_ = isin(a);
    int tx = px + c * 26 / 1024, ty = py + s_ * 26 / 1024;
    line(px, py, tx, ty);
    line(px + s_ / 1024, py - c / 1024, tx + s_ / 1024, ty - c / 1024);
    /* head: 16 long across the handle, 8 thick along it */
    int hx = -s_, hy = c;                       /* across */
    struct v3 p0, p1, p2, p3;
    p0.x = tx + hx * 8 / 1024 - c * 2 / 1024;  p0.y = ty + hy * 8 / 1024 - s_ * 2 / 1024;
    p1.x = tx - hx * 8 / 1024 - c * 2 / 1024;  p1.y = ty - hy * 8 / 1024 - s_ * 2 / 1024;
    p2.x = tx - hx * 8 / 1024 + c * 6 / 1024;  p2.y = ty - hy * 8 / 1024 + s_ * 6 / 1024;
    p3.x = tx + hx * 8 / 1024 + c * 6 / 1024;  p3.y = ty + hy * 8 / 1024 + s_ * 6 / 1024;
    p0.z = p1.z = p2.z = p3.z = 0;
    facet(p0, p1, p2, 0);
    facet(p0, p2, p3, 0);
}

static bool gw_sold(const struct gw_in *s, uint32_t now)
{
    char l[32] = "LOT ";
    uint32_t t = now - G.phase_at;
    s_uint(l, s->lot);
    gw_header(l, "SOLD");

    if (t < 2900u) {
        /* the gavel swings down onto the block and strikes at 320 ms */
        int shake = 0;
        if (t >= 320u && t < 560u) shake = isin((int)(t - 320u) * 256 / 60) * 2 * (int)(560u - t) / 240 / 1024;
        g_oy = shake;
        if (t < 1200u) {
            int k = t < 320u ? ease_in(prog(t, 0, 320)) : 1024;
            int a = 176 - k * 48 / 1024;              /* raised -> flat on the block */
            if (t > 900u) { int f = (int)(t - 900u); a = 128 + f * 40 / 300; }
            int keep = g_fade;
            if (t > 900u) g_fade = 16 - (int)(t - 900u) * 16 / 300;
            gw_gavel(110, 44, a);
            rect_fill(68, 53, 28, 4, true);           /* the sound block */
            g_fade = keep;
        }
        if (t >= 320u) {
            uint32_t i = t - 320u;
            /* SOLD! slams in from above */
            int k = ease_out(prog(i, 0, 220));
            int y = lerp(-22, 16, k);
            clip(0, 10, 128, 64);
            text_c(y, "SOLD!", 3, true);
            unclip();
            /* impact lines and rings from the block */
            if (i < 260u) {
                for (int r = 0; r < 5; r++) {
                    int ang = 136 + r * 16, d0 = 4 + (int)i * 10 / 260, d1 = d0 + 5;
                    line(82 + icos(ang) * d0 / 1024, 53 + isin(ang) * d0 / 1024,
                         82 + icos(ang) * d1 / 1024, 53 + isin(ang) * d1 / 1024);
                }
            }
            if (i < 700u) {
                int keep = g_fade;
                g_fade = 16 - (int)i * 16 / 700;
                circle(64, 26, 4 + (int)i * 70 / 700);
                g_fade = keep;
            }
            if (i > 600u) {                           /* fireworks */
                uint32_t f = i - 600u;
                firework(18, 34, f, 11);
                firework(110, 30, f > 300u ? f - 300u : 5000u, 12);
                firework(30, 48, f > 650u ? f - 650u : 5000u, 13);
                firework(98, 48, f > 900u ? f - 900u : 5000u, 14);
            }
        }
        g_oy = 0;
        return true;
    }

    /* SOLD! slides up and away; the result rises in under it */
    int k = ease_in_out(prog(t, 2900, 600));
    clip(0, 10, 128, 64);
    g_oy = -(k * 54 / 1024);
    text_c(16, "SOLD!", 3, true);
    g_oy = 54 - k * 54 / 1024;
    if (s->leader >= 0) {
        char w[24];
        gw_who(w, s, s->leader);
        int n = slen(w);
        s_cat(w, " WINS");
        if (text_w(w, 2) <= 128) text_c(12, w, 2, true);
        else if (n <= 10) { w[n] = 0; text_c(12, w, 2, true); }   /* the name alone, big */
        else text_c(16, w, 1, true);
    }
    l[0] = 0; s_uint(l, s->price); s_cat(l, " = "); s_eth(l, s->price); s_cat(l, " ETH");
    text_c(29, l, 1, true);
    gw_title(s->title, 39, now, G.phase_at);
    g_oy = 0;
    unclip();
    if (k < 1024) return true;

    /* the payment status from the laptop */
    const char *n = s->note;
    if (n && n[0]) {
        bool paid = n[0] == 'P' && n[1] == 'A' && n[2] == 'I' && n[3] == 'D';
        if (paid) {
            text_c(50, n, 1, true);
            sparkle(4, 53, now, 0);
            sparkle(123, 53, now, 450);
        } else {
            pill(0, 48, 128, 11, n, true);
        }
    } else {
        int w = text_w("waiting to pay", 1) - 1 + 2 + 8, x = (128 - w) / 2;
        text(x, 50, "waiting to pay", 1, true);
        ellipsis(x + text_w("waiting to pay", 1) + 1, 56, now);
    }
    return true;
}

static bool gw_unsold(const struct gw_in *s, uint32_t now)
{
    char l[32] = "LOT ";
    uint32_t t = now - G.phase_at;
    s_uint(l, s->lot);
    gw_header(l, "UNSOLD");
    gw_title(s->title, 12, now, G.phase_at);
    int keep = g_fade;
    g_fade = t < 700u ? (int)t * 16 / 700 : 16;
    text_c(25, "UNSOLD", 2, true);
    g_fade = keep;
    l[0] = 0; s_cat(l, "no bids at "); s_uint(l, s->price);
    text_c(46, l, 1, true);
    return true;
}

/* Draw the frame for `now` into fb. Returns true while it is animating. */
static bool gw_render(const struct gw_in *s, uint32_t now)
{
    gw_note_changes(s, now);
    canvas_clear();
    unclip();
    g_fade = 16;
    g_oy = 0;
    if (!G.boot_done) {
        uint32_t t = now - G.boot_at;
        g_oy = -GW_LIFT;
        G.yaw_end = intro_draw(t);
        g_oy = 0;
        if (t >= INTRO_CARD_MS) { gw_card(s, t - INTRO_CARD_MS); unclip(); }
        return true;
    }
    switch (s->phase) {
    case GW_OPEN:   return gw_bidding(s, now);
    case GW_SOLD:   return gw_sold(s, now);
    case GW_UNSOLD: return gw_unsold(s, now);
    default:        return gw_lobby(s, now);
    }
}
