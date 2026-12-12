# BaoBid website

The public face of BaoBid, at [baobid.vercel.app](https://baobid.vercel.app). Everything about lots and payments is
read by your browser straight from the BaoBidAuction contract on Ethereum Sepolia, refreshed every 20 seconds. The only
server part is the tap-to-claim relay (below).

| Page | What it shows |
| --- | --- |
| `/` | How a lot works, what the chain enforces, the latest hammers, and the gateway's screen replaying lot 11 with the firmware's own layouts and font |
| `/lots` | Every `LotClosed` event, with its status: paid, waiting, offered to the runner-up, or not paid |
| `/lots/[id]` | One lot's timeline: hammer, runner-up offer and payment, each linked to its transaction |
| `/tags` | TAG 1 and TAG 2: the wallet each Dabao made for itself, its balance and what it paid |
| `/tags/[n]` | The page a TAG's NFC sticker opens: owner (checked against the chip's signature), wallet, balance, history, and the form to claim or release it |
| `/contract` | Address, verification, live settings, functions and the EIP-712 type a TAG signs |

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
(`src/lib/font5x7.ts`, ported from `font5x7.h`).

## Tap-to-claim relay

A claim made on `/tags/[n]` has to reach a TAG that only the auctioneer's laptop can talk to. Three route handlers carry it:

| Route | Who calls it | |
| --- | --- | --- |
| `POST /api/tags/[n]/claim` | the claim form | `{ name, limit }` (limit in auction units) or `{ release: true }`; one request per TAG at a time |
| `GET /api/tags/[n]` | the TAG page, every second while a request is open | the signed owner record and the open request |
| `GET` / `POST /api/relay` | `tools/auctioneer.py --site <url>` on the laptop | requests to send to the TAGs, and what each TAG did; the laptop signs in with the contract operator's key (`Authorization: BaoBid <time>.<signature>`), so the server keeps no secret |

The laptop sends `CLAIM` through the gateway, the TAG asks for a BID press and signs an EIP-712 `Claim`, the laptop checks
the signature and posts it back. The page shows an owner only when that signature recovers to the TAG's wallet from the
contract's `TagRegistered` event, so neither the database nor the relay can invent one.

Requests and owners are kept in BaoBid's own Postgres database on Neon (one key-value table, `baobid_kv`, made on first
use), over Neon's HTTP driver. Without `DATABASE_URL`, as with `npm run dev`, they live in the server's memory and the
relay accepts `Bearer dev`.

## Deploying on Vercel

Import the repository and set **Root Directory** to `web`. For tap-to-claim, also create a Neon database (free plan) in
the project's **Storage** tab and connect it to the project, which sets `DATABASE_URL`, then redeploy.

## Credits

Built with Next.js, React, Tailwind CSS, viem, TanStack Query and the Neon serverless driver.
