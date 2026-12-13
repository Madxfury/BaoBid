/*
 * Renders TAG screens on a desktop, from the same screen.c the Dabao runs.
 *
 *   cc -O2 -o preview preview/preview.c && ./preview <scene> [name] > frames.bin
 *
 * name is the TAG's name in the top bar ("TAG 1" if left out).
 *
 * Writes one 1024-byte frame (fb[8][128]) per 40 ms of the scene.
 * preview/make_gifs.py turns the frames into GIFs.
 */
#include <stdio.h>
#include <string.h>
#include "../screen/screen.c"
#include "../eth/ethcore.c"      /* real digests on the ERC-8213 pages */

static struct scr_in in;
static uint32_t T;

static void base(void)
{
    memset(&in, 0, sizeof in);
    in.name = "TAG 1";
    in.addr = "0xDa75F8c9C17605C481Db954EE722601D24683B3C";
    in.link_ok = true;
    in.title = "Vintage film camera";
    in.lot = 12; in.price = 1000; in.step = 100;
    in.cap = 50000;
    in.keccak_hw = true;
}

static uint8_t claim_d[32], pay_d[32];

static void run(uint32_t ms)
{
    for (uint32_t end = T + ms; T < end; T += 40) {
        screen_render(&in, T);
        fwrite(fb, 1, sizeof fb, stdout);
    }
}

static void count(uint32_t total, uint32_t from, uint32_t ms)
{
    for (uint32_t end = T + ms, t0 = T; T < end; T += 40) {
        uint32_t el = T - t0;
        in.left_ms = from > el ? from - el : 0;
        in.total_ms = total;
        screen_render(&in, T);
        fwrite(fb, 1, sizeof fb, stdout);
    }
}

int main(int argc, char **argv)
{
    const char *scene = argc > 1 ? argv[1] : "boot";
    base();
    if (argc > 2) in.name = argv[2];
    T = 1000;
    if (!strcmp(scene, "boot")) {             /* intro, the name card held to read, the slide to waiting */
        run(11000);
    } else if (!strcmp(scene, "bid")) {
        screen_skip_intro();
        in.mode = SCR_OPEN; uint32_t total = 30000, left = 14000;
        count(total, left, 1600); left -= 1600;
        in.mode = SCR_PENDING; in.my_bid = 1100; count(total, left, 500); left -= 500;
        in.mode = SCR_OPEN; in.price = 1100; in.leading = true; in.notice = "Bid accepted"; count(total, left, 900); left -= 900;
        in.notice = 0; count(total, left, 1800); left -= 1800;
        in.price = 1200; in.leading = false; in.notice = "Outbid! Tap to bid"; count(total, left, 1300); left -= 1300;
        in.notice = 0; count(total, left, 1200); left -= 1200;
        in.mode = SCR_PENDING; in.my_bid = 1300; count(total, left, 450); left -= 450;
        in.mode = SCR_OPEN; in.price = 1300; in.leading = true; count(total, left, left + 400);
    } else if (!strcmp(scene, "hammer")) {         /* leading as the clock runs out, then the YOU WON fireworks */
        screen_skip_intro();
        in.mode = SCR_OPEN; in.price = 1300; in.leading = true; count(30000, 4200, 4200);
        in.mode = SCR_WON; in.pay = SCR_PAY_NONE; run(2000);
    } else if (!strcmp(scene, "won")) {
        screen_skip_intro();
        in.mode = SCR_OPEN; in.price = 1300; in.leading = true; run(200);
        in.mode = SCR_WON; in.pay = SCR_PAY_NONE; run(3600);
        in.pay = SCR_PAY_ASKED; run(3000);
        in.pay = SCR_PAY_SENT; run(2600);
        in.pay = SCR_PAY_DONE; run(3200);
    } else if (!strcmp(scene, "lost")) {
        screen_skip_intro();
        in.mode = SCR_OPEN; in.price = 1300; run(200);
        in.mode = SCR_LOST; in.price = 1500; run(2600);
    } else if (!strcmp(scene, "claim")) {          /* tap-to-claim: ask, press, welcome */
        screen_render(&in, T); screen_skip_intro(); run(1200);
        in.claim = true; in.claim_name = "Sanskar"; in.claim_limit = 10000;
        for (uint32_t left = 30000; left > 26000; left -= 40) { in.claim_left_ms = left; screen_render(&in, T); fwrite(fb, 1, sizeof fb, stdout); T += 40; }
        in.claim = false; in.owner = "Sanskar"; in.cap = 10000; in.owner_changed_at = T;
        run(5200);
    } else if (!strcmp(scene, "owner")) {          /* a claimed TAG bidding, near its limit */
        screen_skip_intro(); in.owner = "Sanskar"; in.cap = 1200;
        in.mode = SCR_OPEN; count(30000, 20000, 1500);
        in.price = 1200; in.over_cap = true; count(30000, 18500, 1500);
    } else if (!strcmp(scene, "claimsign")) {      /* the claim page with its check code */
        screen_skip_intro();
        eth_claim_digest("Sanskar", 10000, 1797077995u, claim_d);
        in.claim = true; in.claim_name = "Sanskar"; in.claim_limit = 10000; in.claim_digest = claim_d;
        for (uint32_t left = 30000; left > 25000; left -= 40) { in.claim_left_ms = left; screen_render(&in, T); fwrite(fb, 1, sizeof fb, stdout); T += 40; }
    } else if (!strcmp(scene, "paysign")) {        /* won: the pay call with its check code */
        screen_skip_intro();
        eth_calldata_digest(12, pay_d);
        in.pay_digest = pay_d;
        in.mode = SCR_OPEN; in.price = 1300; in.leading = true; run(200);
        in.mode = SCR_WON; in.pay = SCR_PAY_NONE; run(3600);
        in.pay = SCR_PAY_ASKED; run(4000);
    } else if (!strcmp(scene, "nolink")) {
        screen_skip_intro(); in.link_ok = false; run(3000);
    }
    return 0;
}
