import { concat, createPublicClient, encodeFunctionData, fallback, http, keccak256, numberToHex, parseAbi, size, type Address, type Hash, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { config } from "./config";

/** The parts of BaoBidAuction the site reads. Matches contracts/BaoBidAuction.sol. */
export const auctionAbi = parseAbi([
  "event TagRegistered(uint8 indexed tag, address indexed wallet)",
  "event LotClosed(uint256 indexed lotId, uint8 indexed tag, address indexed winner, uint256 amountWei, string title)",
  "event LotOffered(uint256 indexed lotId, uint8 indexed tag, address indexed runnerUp, uint256 amountWei)",
  "event Paid(uint256 indexed lotId, uint8 indexed tag, address indexed winner, uint256 amountWei, address seller)",
  "function lots(uint256) view returns (address winner, uint96 closedAt, uint256 amountWei, uint64 payBy, bool paid, uint8 offers, string title)",
  "function payWindow() view returns (uint64)",
  "function seller() view returns (address)",
  "function operator() view returns (address)",
  "function pay(uint256 lotId) payable",
]);

/** ERC-8213 Calldata Digest of pay(lotId): keccak256(uint256(len(calldata)) || calldata).
 *  The TAG shows it on its screen before the BID press that pays. */
export function payCalldataDigest(lotId: bigint): Hex {
  const data = encodeFunctionData({ abi: auctionAbi, functionName: "pay", args: [lotId] });
  return keccak256(concat([numberToHex(size(data), { size: 32 }), data]));
}

export const client = createPublicClient({
  chain: sepolia,
  transport: fallback([
    http(config.rpcUrl, { batch: true, timeout: 5_000, retryCount: 0 }),
    http(config.rpcBackupUrl, { batch: true, timeout: 8_000, retryCount: 1 }),
  ]),
});

export type ChainEvent = { tag: number; wallet: Address; amountWei: bigint; tx: Hash; atMs: number };

export type LotRecord = {
  id: bigint;
  title: string;
  /** The hammer: the winning signed bid, as posted by closeLot. */
  closed: ChainEvent;
  /** Set when the winner did not pay in time and the lot went to the runner-up. */
  offered?: ChainEvent;
  paid?: ChainEvent & { seller: Address };
  /** Current deadline to pay (ms), from the contract's own state. */
  payByMs: number;
};

export type TagRecord = { tag: number; wallet: Address; registeredTx: Hash; balanceWei: bigint };

export type Snapshot = {
  lots: LotRecord[]; // newest first
  tags: TagRecord[];
  payWindowSeconds: number;
  seller: Address;
  operator: Address;
  latestBlock: bigint;
  readAtMs: number;
};

const CHUNK = 45_000n;

async function allLogs(latest: bigint) {
  const logs = [];
  for (let from = config.deployBlock; from <= latest; from += CHUNK) {
    const to = from + CHUNK - 1n < latest ? from + CHUNK - 1n : latest;
    logs.push(...(await client.getContractEvents({ address: config.contract, abi: auctionAbi, fromBlock: from, toBlock: to })));
  }
  return logs;
}

/** Everything the site shows, read straight from Sepolia (by the browser, or by /api/snapshot when the browser cannot reach an RPC). */
export async function readSnapshot(): Promise<Snapshot> {
  const latestBlock = await client.getBlockNumber();
  const logs = await allLogs(latestBlock);

  const blocks = [...new Set(logs.map((l) => l.blockNumber))];
  const times = new Map<bigint, number>();
  await Promise.all(
    blocks.map(async (n) => {
      const b = await client.getBlock({ blockNumber: n });
      times.set(n, Number(b.timestamp) * 1000);
    }),
  );

  const lots = new Map<bigint, LotRecord>();
  const tags = new Map<number, { wallet: Address; tx: Hash }>();
  for (const log of logs) {
    const atMs = times.get(log.blockNumber) ?? 0;
    const tx = log.transactionHash;
    switch (log.eventName) {
      case "TagRegistered":
        tags.set(log.args.tag!, { wallet: log.args.wallet!, tx });
        break;
      case "LotClosed":
        lots.set(log.args.lotId!, {
          id: log.args.lotId!,
          title: log.args.title ?? "",
          closed: { tag: log.args.tag!, wallet: log.args.winner!, amountWei: log.args.amountWei!, tx, atMs },
          payByMs: 0,
        });
        break;
      case "LotOffered": {
        const lot = lots.get(log.args.lotId!);
        if (lot) lot.offered = { tag: log.args.tag!, wallet: log.args.runnerUp!, amountWei: log.args.amountWei!, tx, atMs };
        break;
      }
      case "Paid": {
        const lot = lots.get(log.args.lotId!);
        if (lot) lot.paid = { tag: log.args.tag!, wallet: log.args.winner!, amountWei: log.args.amountWei!, tx, atMs, seller: log.args.seller! };
        break;
      }
    }
  }

  const lotList = [...lots.values()];
  const tagList = [...tags.entries()].sort(([a], [b]) => a - b);
  const [state, balances, payWindow, seller, operator] = await Promise.all([
    Promise.all(lotList.map((l) => client.readContract({ address: config.contract, abi: auctionAbi, functionName: "lots", args: [l.id] }))),
    Promise.all(tagList.map(([, t]) => client.getBalance({ address: t.wallet }))),
    client.readContract({ address: config.contract, abi: auctionAbi, functionName: "payWindow" }),
    client.readContract({ address: config.contract, abi: auctionAbi, functionName: "seller" }),
    client.readContract({ address: config.contract, abi: auctionAbi, functionName: "operator" }),
  ]);
  lotList.forEach((l, i) => (l.payByMs = Number(state[i][3]) * 1000));
  lotList.sort((a, b) => b.closed.atMs - a.closed.atMs || Number(b.id - a.id));

  return {
    lots: lotList,
    tags: tagList.map(([tag, t], i) => ({ tag, wallet: t.wallet, registeredTx: t.tx, balanceWei: balances[i] })),
    payWindowSeconds: Number(payWindow),
    seller,
    operator,
    latestBlock,
    readAtMs: Date.now(),
  };
}

export type LotStatus = "paid" | "waiting" | "offered" | "unpaid";

export function lotStatus(lot: LotRecord, nowMs: number): LotStatus {
  if (lot.paid) return "paid";
  if (nowMs <= lot.payByMs) return lot.offered ? "offered" : "waiting";
  return "unpaid";
}

/** The amount the lot finally sold for: the runner-up's own bid if it was offered on. */
export const finalAmount = (lot: LotRecord) => lot.paid?.amountWei ?? lot.offered?.amountWei ?? lot.closed.amountWei;

/** The wallet a TAG registered with the contract (the latest registration wins), for the server's claim check. */
export async function tagWallet(tag: number): Promise<Address | null> {
  const latest = await client.getBlockNumber();
  let wallet: Address | null = null;
  for (let from = config.deployBlock; from <= latest; from += CHUNK) {
    const to = from + CHUNK - 1n < latest ? from + CHUNK - 1n : latest;
    const logs = await client.getContractEvents({
      address: config.contract,
      abi: auctionAbi,
      eventName: "TagRegistered",
      args: { tag },
      fromBlock: from,
      toBlock: to,
    });
    for (const log of logs) wallet = log.args.wallet ?? wallet;
  }
  return wallet;
}

/* Snapshots cross the network as JSON: bigints travel as {"$big":"123"}. */
export function snapshotToJson(s: Snapshot): string {
  return JSON.stringify(s, (_k, v) => (typeof v === "bigint" ? { $big: v.toString() } : v));
}

export function snapshotFromJson(text: string): Snapshot {
  return JSON.parse(text, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.$big === "string" ? BigInt(v.$big) : v,
  );
}
