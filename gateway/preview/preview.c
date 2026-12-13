/*
 * Renders the gateway's screens on a desktop, from the same gw_screen.h
 * the gateway runs.
 *
 *   cc -O2 -o gwpreview gateway/preview/preview.c
 *   python3 tag/dabao/preview/make_gifs.py ./gwpreview docs/screens --prefix=gateway
 *
 * Writes one 1024-byte frame (fb[8][128]) per 40 ms of the scene.
 */
#include <stdio.h>
#include <string.h>
#include "../baobid_gateway/gw_screen.h"

static struct gw_in in;
static uint32_t T;

static void base(void)
{
    memset(&in, 0, sizeof in);
    in.version = "8";
    in.tag[0] = in.tag[1] = GW_T_READY;
    in.title = "Vintage film camera";
    in.lot = 12; in.price = 1000; in.step = 100; in.leader = -1;
    in.note = "";
}

static void run(uint32_t ms)
{
    for (uint32_t end = T + ms; T < end; T += 40) {
        gw_render(&in, T);
        fwrite(fb, 1, sizeof fb, stdout);
    }
}

static void count(uint32_t total, uint32_t from, uint32_t ms)
{
    for (uint32_t end = T + ms, t0 = T; T < end; T += 40) {
        uint32_t el = T - t0;
        in.left_ms = from > el ? from - el : 0;
        in.total_ms = total;
        gw_render(&in, T);
        fwrite(fb, 1, sizeof fb, stdout);
    }
}

int main(int argc, char **argv)
{
    const char *scene = argc > 1 ? argv[1] : "boot";
    base();
    T = 1000;
    if (!strcmp(scene, "boot")) {                 /* switch-on, TAGs link up */
        in.tag[0] = in.tag[1] = GW_T_SEARCHING;
        gw_screen_restart(T);
        run(8000);
        in.tag[0] = GW_T_LINKING; run(900);
        in.tag[0] = GW_T_READY; run(1200);
        in.tag[1] = GW_T_LINKING; run(700);
        in.tag[1] = GW_T_READY; run(1800);
    } else if (!strcmp(scene, "bid")) {
        G.started = true; G.boot_done = true;
        in.phase = GW_OPEN; uint32_t total = 30000, left = 16000;
        count(total, left, 1600); left -= 1600;
        in.price = 1100; in.leader = 0; count(total, left, 2000); left -= 2000;
        in.price = 1200; in.leader = 1; count(total, left, 2000); left -= 2000;
        in.price = 1300; in.leader = 0; count(total, left, left + 400);
    } else if (!strcmp(scene, "sold")) {
        G.started = true; G.boot_done = true;
        in.phase = GW_OPEN; in.price = 1300; in.leader = 0; run(200);
        in.phase = GW_SOLD; run(4600);
        in.note = "TAG 1: BID to pay"; run(1600);
        in.note = "paying on Sepolia..."; run(1600);
        in.note = "PAID 0.0013 ETH"; run(2000);
    } else if (!strcmp(scene, "replay")) {        /* lot 13 on Sepolia, for the website's landing page */
        /* from switch-on: intro, name card, TAGs link up, lobby */
        in.title = "Final TAG test"; in.lot = 13;
        in.tag[0] = in.tag[1] = GW_T_SEARCHING;
        gw_screen_restart(T);
        run(5200);
        in.tag[0] = GW_T_LINKING; run(700);
        in.tag[0] = GW_T_READY; run(900);
        in.tag[1] = GW_T_LINKING; run(600);
        in.tag[1] = GW_T_READY; run(3600);
        in.phase = GW_OPEN; in.lot = 13;
        /* seconds left when each bid landed: 1100 TAG 1, 1200 TAG 2, ... 1500 TAG 1 */
        static const uint32_t at[] = { 22, 18, 14, 10, 6 };
        uint32_t total = 25000, left = 25000;
        for (int i = 0; i < 5; i++) {
            uint32_t until = at[i] * 1000u;
            count(total, left, left - until); left = until;
            in.price += 100; in.leader = i % 2;
        }
        count(total, left, left);
        in.phase = GW_SOLD; run(4600);
        in.note = "TAG 1: BID to pay"; run(1800);
        in.note = "paying on Sepolia..."; run(1600);
        in.note = "PAID 0.0015 ETH"; run(2600);
    } else if (!strcmp(scene, "unsold")) {
        G.started = true; G.boot_done = true;
        in.phase = GW_OPEN; run(200);
        in.phase = GW_UNSOLD; run(2200);
    }
    return 0;
}
