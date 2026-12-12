/*
 * BaoBid OLED graphics: a 128x64 one-bit canvas, a 5x7 font with smooth
 * big sizes, the spinning Ethereum mark and small animated effects.
 *
 * Shared by the TAG (tag/dabao/screen/screen.c includes this file) and the
 * gateway (gateway/baobid_gateway/gfx.h is a byte-for-byte copy; the
 * Arduino build cannot reach files outside the sketch folder). Edit this
 * one and copy it over: tools/check_gfx_copy.sh fails when they differ.
 *
 * Plain C99 that also compiles as C++, with no SDK or libc calls. Time is
 * always passed in, never read.
 *
 * Canvas layout matches the SSD1306/SH1106: fb[page][column], 8 pages of
 * 8 pixel rows, bit 0 = top row of the page.
 */
#pragma once
#include <stdint.h>
#include <stdbool.h>

/* ============================ canvas ============================ */

static uint8_t fb[8][128];

static const uint8_t font5x7[95][5] = {
    {0x00,0x00,0x00,0x00,0x00},{0x00,0x00,0x5F,0x00,0x00},{0x00,0x07,0x00,0x07,0x00},{0x14,0x7F,0x14,0x7F,0x14},
    {0x24,0x2A,0x7F,0x2A,0x12},{0x23,0x13,0x08,0x64,0x62},{0x36,0x49,0x55,0x22,0x50},{0x00,0x05,0x03,0x00,0x00},
    {0x00,0x1C,0x22,0x41,0x00},{0x00,0x41,0x22,0x1C,0x00},{0x08,0x2A,0x1C,0x2A,0x08},{0x08,0x08,0x3E,0x08,0x08},
    {0x00,0x50,0x30,0x00,0x00},{0x08,0x08,0x08,0x08,0x08},{0x00,0x60,0x60,0x00,0x00},{0x20,0x10,0x08,0x04,0x02},
    {0x3E,0x51,0x49,0x45,0x3E},{0x00,0x42,0x7F,0x40,0x00},{0x42,0x61,0x51,0x49,0x46},{0x21,0x41,0x45,0x4B,0x31},
    {0x18,0x14,0x12,0x7F,0x10},{0x27,0x45,0x45,0x45,0x39},{0x3C,0x4A,0x49,0x49,0x30},{0x01,0x71,0x09,0x05,0x03},
    {0x36,0x49,0x49,0x49,0x36},{0x06,0x49,0x49,0x29,0x1E},{0x00,0x36,0x36,0x00,0x00},{0x00,0x56,0x36,0x00,0x00},
    {0x08,0x14,0x22,0x41,0x00},{0x14,0x14,0x14,0x14,0x14},{0x00,0x41,0x22,0x14,0x08},{0x02,0x01,0x51,0x09,0x06},
    {0x32,0x49,0x79,0x41,0x3E},{0x7E,0x11,0x11,0x11,0x7E},{0x7F,0x49,0x49,0x49,0x36},{0x3E,0x41,0x41,0x41,0x22},
    {0x7F,0x41,0x41,0x22,0x1C},{0x7F,0x49,0x49,0x49,0x41},{0x7F,0x09,0x09,0x09,0x01},{0x3E,0x41,0x49,0x49,0x7A},
    {0x7F,0x08,0x08,0x08,0x7F},{0x00,0x41,0x7F,0x41,0x00},{0x20,0x40,0x41,0x3F,0x01},{0x7F,0x08,0x14,0x22,0x41},
    {0x7F,0x40,0x40,0x40,0x40},{0x7F,0x02,0x0C,0x02,0x7F},{0x7F,0x04,0x08,0x10,0x7F},{0x3E,0x41,0x41,0x41,0x3E},
    {0x7F,0x09,0x09,0x09,0x06},{0x3E,0x41,0x51,0x21,0x5E},{0x7F,0x09,0x19,0x29,0x46},{0x46,0x49,0x49,0x49,0x31},
    {0x01,0x01,0x7F,0x01,0x01},{0x3F,0x40,0x40,0x40,0x3F},{0x1F,0x20,0x40,0x20,0x1F},{0x3F,0x40,0x38,0x40,0x3F},
    {0x63,0x14,0x08,0x14,0x63},{0x07,0x08,0x70,0x08,0x07},{0x61,0x51,0x49,0x45,0x43},{0x00,0x7F,0x41,0x41,0x00},
    {0x02,0x04,0x08,0x10,0x20},{0x00,0x41,0x41,0x7F,0x00},{0x04,0x02,0x01,0x02,0x04},{0x40,0x40,0x40,0x40,0x40},
    {0x00,0x01,0x02,0x04,0x00},{0x20,0x54,0x54,0x54,0x78},{0x7F,0x48,0x44,0x44,0x38},{0x38,0x44,0x44,0x44,0x20},
    {0x38,0x44,0x44,0x48,0x7F},{0x38,0x54,0x54,0x54,0x18},{0x08,0x7E,0x09,0x01,0x02},{0x0C,0x52,0x52,0x52,0x3E},
    {0x7F,0x08,0x04,0x04,0x78},{0x00,0x44,0x7D,0x40,0x00},{0x20,0x40,0x44,0x3D,0x00},{0x7F,0x10,0x28,0x44,0x00},
    {0x00,0x41,0x7F,0x40,0x00},{0x7C,0x04,0x18,0x04,0x78},{0x7C,0x08,0x04,0x04,0x78},{0x38,0x44,0x44,0x44,0x38},
    {0x7C,0x14,0x14,0x14,0x08},{0x08,0x14,0x14,0x18,0x7C},{0x7C,0x08,0x04,0x04,0x08},{0x48,0x54,0x54,0x54,0x20},
    {0x04,0x3F,0x44,0x40,0x20},{0x3C,0x40,0x40,0x20,0x7C},{0x1C,0x20,0x40,0x20,0x1C},{0x3C,0x40,0x30,0x40,0x3C},
    {0x44,0x28,0x10,0x28,0x44},{0x0C,0x50,0x50,0x50,0x3C},{0x44,0x64,0x54,0x4C,0x44},{0x00,0x08,0x36,0x41,0x00},
    {0x00,0x00,0x7F,0x00,0x00},{0x00,0x41,0x36,0x08,0x00},{0x08,0x04,0x08,0x10,0x08},
};

/* Pixels outside the clip box are not drawn; g_fade (0..16) thins
 * everything drawn through a 4x4 Bayer matrix, for fades and dissolves. */
static int g_cx0 = 0, g_cy0 = 0, g_cx1 = 128, g_cy1 = 64;
static int g_fade = 16;
static int g_oy = 0;            /* vertical offset for sliding panels */

static const uint8_t bayer4[4][4] = {
    { 0,  8,  2, 10},
    {12,  4, 14,  6},
    { 3, 11,  1,  9},
    {15,  7, 13,  5},
};

static void clip(int x0, int y0, int x1, int y1) { g_cx0 = x0; g_cy0 = y0; g_cx1 = x1; g_cy1 = y1; }
static void unclip(void) { clip(0, 0, 128, 64); }

static inline bool in_clip(int x, int y)
{
    return x >= g_cx0 && x < g_cx1 && y >= g_cy0 && y < g_cy1 &&
           (g_fade >= 16 || bayer4[y & 3][x & 3] < g_fade);
}

static inline void px_on(int x, int y)  { y += g_oy; if (in_clip(x, y)) fb[y >> 3][x] |= (uint8_t)(1u << (y & 7)); }
static inline void px_off(int x, int y) { y += g_oy; if (in_clip(x, y)) fb[y >> 3][x] &= (uint8_t)~(1u << (y & 7)); }
static inline void px_put(int x, int y, bool on) { if (on) px_on(x, y); else px_off(x, y); }

static inline bool px_get(int x, int y)
{
    if (x < 0 || x >= 128 || y < 0 || y >= 64) return false;
    return (fb[y >> 3][x] >> (y & 7)) & 1u;
}

static void canvas_clear(void)
{
    for (int p = 0; p < 8; p++)
        for (int c = 0; c < 128; c++) fb[p][c] = 0;
}

static void rect_fill(int x, int y, int w, int h, bool on)
{
    for (int j = y; j < y + h; j++)
        for (int i = x; i < x + w; i++) px_put(i, j, on);
}

static void rect_frame(int x, int y, int w, int h)
{
    for (int i = x; i < x + w; i++) { px_on(i, y); px_on(i, y + h - 1); }
    for (int j = y; j < y + h; j++) { px_on(x, j); px_on(x + w - 1, j); }
}

static int iabs(int v) { return v < 0 ? -v : v; }

static void line(int x0, int y0, int x1, int y1)
{
    int dx = iabs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    int dy = -iabs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    int err = dx + dy;
    for (;;) {
        px_on(x0, y0);
        if (x0 == x1 && y0 == y1) break;
        int e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
    }
}

static void circle(int cx, int cy, int r)
{
    int x = r, y = 0, err = 1 - r;
    while (x >= y) {
        px_on(cx + x, cy + y); px_on(cx + y, cy + x); px_on(cx - y, cy + x); px_on(cx - x, cy + y);
        px_on(cx - x, cy - y); px_on(cx - y, cy - x); px_on(cx + y, cy - x); px_on(cx + x, cy - y);
        y++;
        if (err < 0) err += 2 * y + 1;
        else { x--; err += 2 * (y - x) + 1; }
    }
}

/* ============================ math ============================ */

/* sin over a 256-step turn, scaled by 1024 */
static const int16_t sin_q[65] = {
    0,25,50,75,100,125,150,175,200,224,249,273,297,321,345,369,392,415,438,460,483,505,526,548,
    569,590,610,630,650,669,688,706,724,742,759,775,792,807,822,837,851,865,878,891,903,915,926,
    936,946,955,964,972,980,987,993,999,1004,1009,1013,1016,1019,1021,1023,1024,1024,
};

static int isin(int a)
{
    a &= 255;
    if (a < 64)  return sin_q[a];
    if (a < 128) return sin_q[128 - a];
    if (a < 192) return -sin_q[a - 128];
    return -sin_q[256 - a];
}
static int icos(int a) { return isin(a + 64); }

/* 0..1024 -> 0..1024 */
static int ease_out(int t)
{
    if (t <= 0) return 0;
    if (t >= 1024) return 1024;
    int u = 1024 - t;
    return 1024 - (int)(((int64_t)u * u * u) >> 20);
}

__attribute__((unused)) static int ease_in(int t)
{
    if (t <= 0) return 0;
    if (t >= 1024) return 1024;
    return (int)(((int64_t)t * t * t) >> 20);
}

static int ease_in_out(int t)
{
    if (t <= 0) return 0;
    if (t >= 1024) return 1024;
    if (t < 512) return (int)(((int64_t)4 * t * t * t) >> 20);
    int u = 1024 - t;
    return 1024 - (int)(((int64_t)4 * u * u * u) >> 20);
}

/* progress of now through [t0, t0 + len) as 0..1024 */
static int prog(uint32_t now, uint32_t t0, uint32_t len)
{
    if (now <= t0) return 0;
    if (now - t0 >= len) return 1024;
    return (int)(((now - t0) * 1024u) / len);
}

static int lerp(int a, int b, int t) { return a + (((b - a) * t) >> 10); }

static uint32_t hash32(uint32_t x)
{
    x ^= x >> 16; x *= 0x7feb352dU;
    x ^= x >> 15; x *= 0x846ca68bU;
    x ^= x >> 16;
    return x;
}

static int slen(const char *s) { int n = 0; while (s && s[n]) n++; return n; }

static bool glyph_px(char ch, int col, int row)
{
    if (col < 0 || col > 4 || row < 0 || row > 6) return false;
    if (ch < 32 || ch > 126) ch = '?';
    return (font5x7[ch - 32][col] >> row) & 1u;
}

/* One character at any pixel position. scale 1 is the 5x7 font, 2 is
 * plain 2x2 blocks (sharpest on the OLED), and 3 uses the Scale3x rules,
 * which round off the staircase edges of the big price digits. */
static void glyph(int x, int y, char ch, int scale, bool on)
{
    if (scale <= 1) {
        for (int c = 0; c < 5; c++)
            for (int r = 0; r < 7; r++)
                if (glyph_px(ch, c, r)) px_put(x + c, y + r, on);
        return;
    }
    for (int c = 0; c < 5; c++) {
        for (int r = 0; r < 7; r++) {
            bool A = glyph_px(ch, c - 1, r - 1), B = glyph_px(ch, c, r - 1), C = glyph_px(ch, c + 1, r - 1);
            bool D = glyph_px(ch, c - 1, r),     E = glyph_px(ch, c, r),     F = glyph_px(ch, c + 1, r);
            bool G = glyph_px(ch, c - 1, r + 1), H = glyph_px(ch, c, r + 1), I = glyph_px(ch, c + 1, r + 1);
            bool o[9];
            if (scale == 2) {                     /* crisp 2x2 blocks */
                if (E) {
                    px_put(x + 2 * c,     y + 2 * r,     on);
                    px_put(x + 2 * c + 1, y + 2 * r,     on);
                    px_put(x + 2 * c,     y + 2 * r + 1, on);
                    px_put(x + 2 * c + 1, y + 2 * r + 1, on);
                }
                continue;
            }
            for (int k = 0; k < 9; k++) o[k] = E;
            if (B != H && D != F) {
                o[0] = D == B ? D : E;
                o[1] = ((D == B && E != C) || (B == F && E != A)) ? B : E;
                o[2] = B == F ? F : E;
                o[3] = ((D == B && E != G) || (D == H && E != A)) ? D : E;
                o[5] = ((B == F && E != I) || (H == F && E != C)) ? F : E;
                o[6] = D == H ? D : E;
                o[7] = ((D == H && E != I) || (H == F && E != G)) ? H : E;
                o[8] = H == F ? F : E;
            }
            for (int k = 0; k < 9; k++)
                if (o[k]) px_put(x + 3 * c + k % 3, y + 3 * r + k / 3, on);
        }
    }
}

static int text_w(const char *s, int scale) { return slen(s) * 6 * scale; }

static void text(int x, int y, const char *s, int scale, bool on)
{
    for (; s && *s; s++, x += 6 * scale) glyph(x, y, *s, scale, on);
}

static void text_c(int y, const char *s, int scale, bool on)
{
    int w = text_w(s, scale) - scale;          /* no gap after the last letter */
    text((128 - w) / 2, y, s, scale, on);
}

static void text_r(int xr, int y, const char *s, int scale, bool on)
{
    text(xr - text_w(s, scale) + scale, y, s, scale, on);
}

/* Inverted bar with text, for headers, notices and buttons. */
static void pill(int x, int y, int w, int h, const char *s, bool centered)
{
    rect_fill(x, y, w, h, true);
    int tw = text_w(s, 1) - 1;
    int tx = centered ? x + (w - tw) / 2 : x + 2;
    text(tx, y + (h - 7) / 2, s, 1, false);
}

/* tiny string helpers (no libc on the Dabao) */
static void s_copy(char *d, const char *s, int max)
{
    int i = 0;
    for (; s && s[i] && i < max; i++) d[i] = s[i];
    d[i] = 0;
}

static char *s_cat(char *d, const char *s)
{
    while (*d) d++;
    while (s && *s) *d++ = *s++;
    *d = 0;
    return d;
}

static void s_uint(char *d, uint32_t v)
{
    char b[11];
    int n = 0;
    do { b[n++] = (char)('0' + v % 10u); v /= 10u; } while (v);
    while (*d) d++;
    while (n) *d++ = b[--n];
    *d = 0;
}

/* "0.0016" for 1600 units (1 unit = 0.000001 ETH) */
static void s_eth(char *d, uint32_t units)
{
    s_uint(d, units / 1000000u);
    uint32_t f = units % 1000000u;
    if (!f) return;
    char frac[7];
    for (int i = 5; i >= 0; i--) { frac[i] = (char)('0' + f % 10u); f /= 10u; }
    int n = 6;
    while (n > 0 && frac[n - 1] == '0') n--;
    frac[n] = 0;
    s_cat(d, ".");
    s_cat(d, frac);
}

/* "0xDa75..3B3C" */
static void s_short_addr(char *d, const char *a)
{
    d[0] = 0;
    if (!a || slen(a) < 12) { s_copy(d, a ? a : "", 12); return; }
    s_copy(d, a, 6);
    s_cat(d, "..");
    s_cat(d, a + slen(a) - 4);
}

/* ===================== the Ethereum diamond ===================== */

/* The same spinning Ethereum mark as the gateway's screen: the canonical
 * logo outline (top half, waist, chevron), extruded into a thin slab and
 * turned about the vertical axis with perspective. Faces are drawn back to
 * front; solid, checker and dotted fills tell the facets apart on a
 * one-colour screen, and every facet gets an outline. Units x1000, from
 * -1000 (top) to +1000 (bottom). */
static const int16_t eth_v[9][2] = {
    {0, -1000}, {-614, 19}, {0, -260}, {614, 19}, {0, 382},
    {-614, 137}, {0, 501}, {614, 137}, {0, 1000},
};
static const uint8_t eth_f[6][3] = { {0,1,2}, {0,2,3}, {1,2,4}, {2,3,4}, {5,6,8}, {6,7,8} };
static const uint8_t eth_side[8][2] = { {0,1}, {1,4}, {4,3}, {3,0}, {5,6}, {6,7}, {7,8}, {8,5} };

struct v3 { int x, y, z; };

static int div_round(int64_t n, int64_t d)
{
    if (d < 0) { n = -n; d = -d; }
    return (int)(n >= 0 ? (n + d / 2) / d : -((-n + d / 2) / d));
}

static void facet(struct v3 a, struct v3 b, struct v3 c, int shade)
{
    int area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (area == 0) return;
    int minx = a.x, maxx = a.x, miny = a.y, maxy = a.y;
    if (b.x < minx) minx = b.x;
    if (b.x > maxx) maxx = b.x;
    if (c.x < minx) minx = c.x;
    if (c.x > maxx) maxx = c.x;
    if (b.y < miny) miny = b.y;
    if (b.y > maxy) maxy = b.y;
    if (c.y < miny) miny = c.y;
    if (c.y > maxy) maxy = c.y;
    if (minx < 0) minx = 0;
    if (maxx > 127) maxx = 127;
    if (miny < 0) miny = 0;
    if (maxy > 63) maxy = 63;
    for (int y = miny; y <= maxy; y++) {
        for (int x = minx; x <= maxx; x++) {
            int e1 = (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
            int e2 = (x - b.x) * (c.y - b.y) - (y - b.y) * (c.x - b.x);
            int e3 = (x - c.x) * (a.y - c.y) - (y - c.y) * (a.x - c.x);
            if (!((e1 >= 0 && e2 >= 0 && e3 >= 0) || (e1 <= 0 && e2 <= 0 && e3 <= 0))) continue;
            px_put(x, y, shade == 0 || (shade == 1 ? ((x + y) & 1) == 0 : ((x & 1) == 0 && (y & 1) == 0)));
        }
    }
}

/* yaw: 0..255 per turn. size: pixels from the centre to the top point. */
static void diamond(int yaw, int cx, int cy, int size)
{
    if (size < 2) { px_on(cx, cy); return; }
    struct v3 p[18];
    int ca = icos(yaw), sa = isin(yaw);
    for (int side = 0; side < 2; side++) {
        int z = side ? -90 : 90;
        for (int i = 0; i < 9; i++) {
            int rx = (eth_v[i][0] * ca + z * sa) / 1024;
            int rz = (-eth_v[i][0] * sa + z * ca) / 1024;
            int64_t d = (int64_t)(3800 - rz) * 1000;
            p[i + side * 9].x = cx + div_round((int64_t)rx * size * 3800, d);
            p[i + side * 9].y = cy + div_round((int64_t)eth_v[i][1] * size * 3800, d);
            p[i + side * 9].z = rz;
        }
    }
    uint8_t ta[28], tb[28], tc[28], sh[28];
    int dep[28], n = 0;
    for (int side = 0; side < 2; side++)
        for (int i = 0; i < 6; i++) {
            ta[n] = (uint8_t)(eth_f[i][0] + side * 9); tb[n] = (uint8_t)(eth_f[i][1] + side * 9);
            tc[n] = (uint8_t)(eth_f[i][2] + side * 9);
            sh[n] = (uint8_t)(i == 1 || i == 5 ? 0 : i == 2 ? 2 : 1);
            n++;
        }
    for (int e = 0; e < 8; e++) {
        int a = eth_side[e][0], b = eth_side[e][1];
        ta[n] = (uint8_t)a; tb[n] = (uint8_t)b; tc[n] = (uint8_t)(a + 9); sh[n] = 2; n++;
        ta[n] = (uint8_t)b; tb[n] = (uint8_t)(b + 9); tc[n] = (uint8_t)(a + 9); sh[n] = 2; n++;
    }
    int order[28];
    for (int i = 0; i < n; i++) { dep[i] = p[ta[i]].z + p[tb[i]].z + p[tc[i]].z; order[i] = i; }
    for (int i = 1; i < n; i++) {                       /* farthest first */
        int k = order[i], j = i - 1;
        while (j >= 0 && dep[order[j]] > dep[k]) { order[j + 1] = order[j]; j--; }
        order[j + 1] = k;
    }
    for (int i = 0; i < n; i++) {
        int t = order[i];
        struct v3 a = p[ta[t]], b = p[tb[t]], c = p[tc[t]];
        facet(a, b, c, sh[t]);
        line(a.x, a.y, b.x, b.y);
        line(b.x, b.y, c.x, c.y);
        line(c.x, c.y, a.x, a.y);
    }
}

/* ===================== little animated things ===================== */

/* twinkle: a plus-shaped glint that grows and shrinks */
static void sparkle(int x, int y, uint32_t now, uint32_t phase)
{
    int p = (int)(((now + phase) % 900u) * 1024u / 900u);
    int r = isin(p >> 2) * 3 / 1024;            /* 0..3..0 over half a turn */
    if (p >= 512) r = 0;
    if (r <= 0) return;
    for (int i = -r; i <= r; i++) { px_on(x + i, y); px_on(x, y + i); }
    if (r >= 2) { px_on(x - 1, y - 1); px_on(x + 1, y + 1); px_on(x + 1, y - 1); px_on(x - 1, y + 1); }
}

/* eight dots on a ring, one bright, turning */
static void spinner(int cx, int cy, uint32_t now)
{
    int head = (int)((now / 90u) % 8u);
    for (int i = 0; i < 8; i++) {
        int a = i * 32;
        int x = cx + icos(a) * 4 / 1024, y = cy + isin(a) * 4 / 1024;
        int age = (head - i + 8) % 8;
        if (age == 0) { px_on(x, y); px_on(x + 1, y); px_on(x, y + 1); px_on(x + 1, y + 1); }
        else if (age < 4) px_on(x, y);
    }
}

/* radio waves that light up one after another */
static void radio_icon(int x, int y, uint32_t now)
{
    /* a dot that sends out a ring now and then */
    rect_fill(x + 2, y + 2, 3, 3, true);
    int t = (int)(now % 1400u);
    if (t < 500) circle(x + 3, y + 3, 1 + t * 4 / 500);
}

static void ellipsis(int x, int y, uint32_t now)
{
    int n = (int)((now / 350u) % 4u);
    for (int i = 0; i < n; i++) { px_on(x + i * 3, y); px_on(x + i * 3, y - 1); px_on(x + 1 + i * 3, y); px_on(x + 1 + i * 3, y - 1); }
}

/* A burst of sparks with a little gravity; t in ms since it went off. */
static void firework(int cx, int cy, uint32_t t, uint32_t seed)
{
    if (t > 1100u) return;
    int n = 18;
    int age = (int)t;
    int fade = 16 - (age > 600 ? (age - 600) * 16 / 500 : 0);
    int keep = g_fade;
    g_fade = fade < 0 ? 0 : fade;
    for (int i = 0; i < n; i++) {
        uint32_t h = hash32(seed * 131u + (uint32_t)i);
        int a = i * 256 / n + (int)(h % 9u);
        int v = 26 + (int)(h % 16u);                   /* px per second */
        int d = v * age / 1000;
        int dprev = v * (age > 60 ? age - 60 : 0) / 1000;
        int gy = 9 * age * age / 1000000;              /* gravity */
        int x = cx + icos(a) * d / 1024, y = cy + isin(a) * d / 1024 + gy;
        int xp = cx + icos(a) * dprev / 1024, yp = cy + isin(a) * dprev / 1024 + gy;
        line(xp, yp, x, y);
    }
    g_fade = keep;
}

/* A coin: rim, and the diamond mark inside. */
static void coin(int cx, int cy)
{
    circle(cx, cy, 6);
    line(cx, cy - 4, cx + 3, cy);
    line(cx + 3, cy, cx, cy + 4);
    line(cx, cy + 4, cx - 3, cy);
    line(cx - 3, cy, cx, cy - 4);
    line(cx - 2, cy, cx + 2, cy);
}

/* A tick that draws itself over 0..1024. */
static void tick_mark(int x, int y, int t)
{
    int t1 = t < 400 ? t * 1024 / 400 : 1024;
    int t2 = t > 400 ? (t - 400) * 1024 / 624 : 0;
    if (t1 > 0) {
        int ex = lerp(x, x + 3, t1), ey = lerp(y, y + 3, t1);
        line(x, y, ex, ey); line(x, y + 1, ex, ey + 1);
    }
    if (t2 > 0) {
        int ex = lerp(x + 3, x + 10, t2), ey = lerp(y + 3, y - 5, t2);
        line(x + 3, y + 3, ex, ey); line(x + 3, y + 4, ex, ey + 1);
    }
}

/* Idle stars drift past the diamond. */
static void starfield(uint32_t now, int x0, int x1)
{
    for (int i = 0; i < 14; i++) {
        uint32_t h = hash32(0x5157u + (uint32_t)i);
        int speed = 2 + (int)(h % 5u);                         /* px per second */
        int w = x1 - x0;
        int x = x1 - 1 - (int)(((h >> 4) % (uint32_t)w + now * (uint32_t)speed / 1000u) % (uint32_t)w);
        int y = (int)((h >> 12) % 64u);
        if (((now / 200u) + h) % 11u == 0u) continue;           /* twinkle */
        px_on(x, y);
    }
}

/* Two moons on a tilted orbit around the diamond; the back half is drawn
 * before the diamond and the front half after it, so they pass behind. */
static void orbit(int cx, int cy, int rx, int ry, int phase, bool front)
{
    for (int a = 0; a < 256; a += 8) {                   /* the faint path */
        int s_ = isin(a);
        if ((s_ >= 0) != front) continue;
        int ox = icos(a) * rx / 1024;
        px_on(cx + ox, cy + s_ * ry / 1024 - ox / 4);
    }
    for (int m = 0; m < 2; m++) {
        int head = phase + m * 128;
        for (int k = 0; k < 7; k++) {                    /* moon and its tail */
            int a = (head - k * 5) & 255;
            int s_ = isin(a);
            if ((s_ >= 0) != front) continue;
            int ox = icos(a) * rx / 1024;
            int x = cx + ox, y = cy + s_ * ry / 1024 - ox / 4;
            if (k == 0) rect_fill(x - 1, y - 1, 3, 3, true);
            else if (k < 3 || (k & 1)) px_on(x, y);
        }
    }
}

/* A four-point glint. r: arm length. */
static void glint(int x, int y, int r)
{
    if (r <= 0) return;
    line(x - r, y, x + r, y);
    line(x, y - r, x, y + r);
    int d = r / 3;
    if (d > 0) { line(x - d, y - d, x + d, y + d); line(x - d, y + d, x + d, y - d); }
}

/* ===================== the switch-on intro ===================== */

/* Shared by the TAGs and the gateway. t: ms since switch-on. A flash and
 * two shock rings, the diamond bursts out spinning (four turns, easing
 * out) with two moons orbiting it, a glint on its top point as it comes to
 * rest, then it slides to the left (22, 32) at size 21 by 3400 ms, where
 * the idle screens keep turning it. Returns the yaw, so idle carries on
 * from the same angle. */
#define INTRO_CARD_MS 3200u     /* when the name card may start */

static int intro_draw(uint32_t t)
{

    /* spin: four turns that ease out, then idle speed */
    int spin = ease_out(prog(t, 150, 2750));
    int yaw = spin + (t > 2900 ? (int)((t - 2900) * 256u / 5200u) : 0);

    /* grow with a little overshoot, later slide to the idle spot */
    int g = ease_out(prog(t, 150, 900));
    int size = lerp(0, 25, g) + (g < 1024 ? isin(g * 128 / 1024) * 4 / 1024 : 0);
    int move = ease_in_out(prog(t, 2700, 700));
    int cx = lerp(64, 22, move), cy = 32;
    size = lerp(size, 21, move);

    /* the flash and two shock rings */
    if (t < 160) rect_fill(64 - (int)t / 20, 32 - (int)t / 20, 1 + (int)t / 10, 1 + (int)t / 10, true);
    for (int r = 0; r < 2; r++) {
        uint32_t t0 = 60u + (uint32_t)r * 170u;
        if (t < t0 || t > t0 + 650u) continue;
        int k = ease_out(prog(t, t0, 650));
        int keep = g_fade;
        g_fade = 16 - k * 16 / 1024;
        circle(64, 32, 2 + k * 72 / 1024);
        g_fade = keep;
    }

    /* moons orbit while it spins, then fade */
    bool moons = t > 500 && t < 3000;
    int ofade = t < 800 ? (int)(t - 500) * 16 / 300 : t > 2600 ? 16 - (int)(t - 2600) * 16 / 400 : 16;
    int phase = (int)(t * 256u / 1100u);
    int rx = size * 3 / 2 + 6, ry = size / 3 + 2;
    if (moons) { int keep = g_fade; g_fade = ofade; orbit(cx, cy, rx, ry, phase, false); g_fade = keep; }
    diamond(yaw, cx, cy, size);
    if (moons) { int keep = g_fade; g_fade = ofade; orbit(cx, cy, rx, ry, phase, true); g_fade = keep; }

    /* a glint on the top point as it comes to rest */
    if (t > 2500 && t < 3000) {
        int k = prog(t, 2500, 500);
        glint(cx, cy - size - 1, isin(k * 128 / 1024) * 5 / 1024);
    }
    return yaw;
}
