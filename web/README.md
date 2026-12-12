# BaoBid website

The public face of BaoBid, at [baobid.vercel.app](https://baobid.vercel.app). It has no backend and no database:
your browser reads the BaoBidAuction contract on Ethereum Sepolia directly and refreshes every 20 seconds.

| Page | What it shows |
| --- | --- |
| `/` | How a lot works, what the chain enforces, the latest hammers, and the gateway's screen replaying lot 11 with the firmware's own layouts and font |
| `/lots` | Every `LotClosed` event, with its status: paid, waiting, offered to the runner-up, or not paid |
| `/lots/[id]` | One lot's timeline: hammer, runner-up offer and payment, each linked to its transaction |
| `/tags` | TAG 1 and TAG 2: the wallet each Dabao made for itself, its balance and what it paid |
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

## Deploying on Vercel

Import the repository and set **Root Directory** to `web`. No environment variables are needed.

## Credits

Built with Next.js, React, Tailwind CSS, viem and TanStack Query. The design comes from
[Bid3](https://bid3.vercel.app) (MIT, © 2026 ItzKev!); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
