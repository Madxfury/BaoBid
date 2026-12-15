# BaoBid website

The public face of BaoBid, at [baobid.vercel.app](https://baobid.vercel.app). Everything about lots and payments is
read by your browser straight from the BaoBidAuction contract on Ethereum Sepolia, refreshed every 20 seconds. If the
first public RPC does not answer it tries a second one, and if the browser cannot reach either (some phone browsers and
networks block them), `/api/snapshot` reads the same data on the server. The other server part is the tap-to-claim
relay (below).

| Page | What it shows |
| --- | --- |
| `/` | How a lot works with the TAG and gateway screens replayed from their firmware (frames in `public/screens/`), one bid followed live through the Dabao, what the chain enforces, and the latest hammers |
| `/lots` | Every `LotClosed` event, with its status: paid, waiting, offered to the runner-up, or not paid |
| `/lots/[id]` | One lot's timeline: hammer, runner-up offer and payment, each linked to its transaction |
| `/tags` | TAG 1 and TAG 2: the wallet each Dabao made for itself, its balance and what it paid |
| `/tags/[n]` | The page a TAG's NFC sticker opens: whether it is claimed (checked against the chip's signature) and its limit, never a name; wallet, balance, history, and the form to claim or release it |
| `/contract` | Address, verification, live settings, functions and the EIP-712 type a TAG signs |
| `/live` | The room's big screen: the open lot, countdown and bids as the gateway reports them (`/api/live`, asked four times a second while a lot is open and never cached), then the hammer and payment on Sepolia |
| `/docs` | Pin-to-pin wiring of the TAG and the gateway |
| `/admin` | The auctioneer's dashboard, behind `ADMIN_PASSWORD`: items with photos, start a lot on the gateway, auction history |

## Run it

Node 20.9 or newer.

```bash
cd web
npm ci
npm run dev
```

Then open http://localhost:3000. `npm run lint`, `npm run typecheck` and `npm run build` are what CI runs.

To use another Sepolia RPC, copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SEPOLIA_RPC`. The endpoint has to
allow cross-origin requests, because the browser calls it.

## How it reads the chain

`src/lib/chain.ts` fetches the contract's `TagRegistered`, `LotClosed`, `LotOffered` and `Paid` events from the deploy
block on, in 45,000-block chunks, then reads each lot's `payBy` and each TAG's balance in one batched request. The
contract address, deploy block and explorer links live in `src/lib/config.ts`.

`src/lib/oled.ts` draws the gateway's 128x64 screen the way `gateway/baobid_gateway/oled.h` does, with the same 5x7 font
(`src/lib/font5x7.ts`, the same table as `tag/dabao/screen/gfx.c`).

## Tap-to-claim relay

A claim made on `/tags/[n]` has to reach a TAG that only the auctioneer's laptop can talk to. Three route handlers carry it:

| Route | Who calls it | |
| --- | --- | --- |
| `POST /api/tags/[n]/claim` | the claim form | `{ name, limit }` (limit in auction units) or `{ release: true }`; one request per TAG at a time |
| `GET /api/tags/[n]` | the TAG page, every second while a request is open | whether the TAG is claimed (limit, nonce, time) and the open request, both without the name |
| `GET` / `POST /api/relay` | `tools/auctioneer.py --site <url>` on the laptop | requests to send to the TAGs, and what each TAG did; the laptop signs in with the contract operator's key (`Authorization: BaoBid <time>.<signature>`), so the server keeps no secret |

The laptop sends `CLAIM` through the gateway, the TAG asks for a BID press and signs an EIP-712 `Claim`, the laptop checks
the signature and posts it back. The relay accepts it only when that signature recovers to the TAG's wallet from the
contract's `TagRegistered` event, so neither the laptop nor the database can invent an owner.

A TAG takes a claim only on its waiting screen, and after a lot the gateway leaves the result on every TAG until the
next lot. So the laptop first asks the gateway to clear the screens; the gateway refuses while a lot is open, and the
TAG's page then says a lot is under the hammer. While a TAG is off or out of range, the laptop tells the page why the
claim is waiting, and a claim that times out keeps that reason.

Bidding is anonymous, so the name in a claim is only for the TAG's own screen. The site never shows it and never serves it:
the public routes leave it out, and once the TAG has answered, the request's name is wiped and the owner record keeps only
the limit, the nonce and the time. The page that sent a claim keeps the name in its own tab (`sessionStorage`) to show the
check code. Owner records saved before this change are checked once more and rewritten without the name the first time
they are read.

Requests and owners are kept in BaoBid's own Postgres database on Neon (one key-value table, `baobid_kv`, made on first
use), over Neon's HTTP driver. Without `DATABASE_URL`, as with `npm run dev`, they live in the server's memory and the
relay accepts `Bearer dev`.

## Deploying on Vercel

Import the repository and set **Root Directory** to `web`. For tap-to-claim, the live screen and the dashboard, also
create a Neon database (free plan) in the project's **Storage** tab and connect it to the project, which sets
`DATABASE_URL`. Set `ADMIN_PASSWORD` for `/admin` (without it the dashboard stays shut), then redeploy. For a public demo,
`ADMIN_SHOW_PASSWORD=1` shows the password faintly in the sign-in box.

The dashboard reaches the gateway through the auctioneer's laptop. On that Mac, run
`tools/auctioneer-service.sh install` once: the console then runs in the background, starts at login and keeps
`/admin` and `/live` connected (see [`tools/README.md`](../tools/README.md)).

## Credits

Built with Next.js, React, Tailwind CSS, viem, TanStack Query and the Neon serverless driver.
