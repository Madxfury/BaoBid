"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { Digest } from "@/components/digest";
import { TagPhoto } from "@/components/tag-photo";
import { buttonClass, CheckMark, PageHeader, Panel, Pill, Skeleton, SourceBadge } from "@/components/ui";
import { claimDigest, LIMIT_CHOICES, NAME_RE, unitsToEth, type PublicRequest, type TagClaimState } from "@/lib/claims";
import { addressUrl, txUrl } from "@/lib/config";
import { formatEth, fromNow, shortAddress } from "@/lib/format";
import { useNow, useSnapshot } from "@/lib/use-chain";

function useClaimState(n: number) {
  return useQuery({
    queryKey: ["claim", n],
    queryFn: async (): Promise<TagClaimState> => {
      const res = await fetch(`/api/tags/${n}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    // fast while a request is on its way to the TAG, slow otherwise
    refetchInterval: (q) => (q.state.data?.request && ["waiting", "sent"].includes(q.state.data.request.status) ? 1_000 : 10_000),
  });
}

export function TagView({ n }: { n: number }) {
  const snapshot = useSnapshot();
  const claim = useClaimState(n);
  const tag = snapshot.data?.tags.find((t) => t.tag === n);
  const owner = claim.data?.owner ?? null;

  if (n !== 1 && n !== 2) {
    return (
      <div className="py-16">
        <PageHeader title={`There is no TAG ${n}`} lede="BaoBid has two TAGs, TAG 1 and TAG 2." />
        <Link href="/tags" className={buttonClass("primary")}>
          See both TAGs
        </Link>
      </div>
    );
  }

  const won = snapshot.data?.lots.filter((l) => (l.offered ?? l.closed).tag === n) ?? [];
  const paid = snapshot.data?.lots.filter((l) => l.paid?.tag === n) ?? [];

  return (
    <>
      <PageHeader
        title={`TAG ${n}`}
        lede={
          owner
            ? `Claimed on the chip. It never bids more than ${unitsToEth(owner.limit)} ETH at a time. Who holds it stays private: the owner's name lives only on the TAG's own screen.`
            : "You tapped a BaoBid TAG. It is a bidder's device with its own Ethereum wallet inside the chip. Claim it to set how much it may bid. Your name stays on the TAG: this site never shows it."
        }
        aside={<SourceBadge source={snapshot.isError ? "error" : snapshot.data ? "chain" : "loading"} />}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <Panel className="flex flex-col gap-6 p-6 sm:flex-row">
          <div className="flex shrink-0 justify-center">
            <TagPhoto n={n} screen={`tag${n}-bid`} className="h-80" sizes="160px" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-ink-3">Owner</p>
            {claim.isPending ? (
              <Skeleton className="mt-1 h-8 w-32" />
            ) : owner ? (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-2xl font-bold">Claimed</span>
                <Pill tone="live">
                  <CheckMark ok /> signed by the chip
                </Pill>
              </div>
            ) : (
              <p className="mt-1 text-2xl font-bold text-ink-3">Nobody yet</p>
            )}
            {owner ? (
              <p className="mt-1 text-sm text-ink-2">
                Bid limit {unitsToEth(owner.limit)} ETH · claimed {fromNow(owner.atMs)} · name kept on the TAG
              </p>
            ) : null}

            {tag ? (
              <>
                <p className="mt-5 text-xs font-medium text-ink-3">Wallet, made on the chip</p>
                <a className="tabular mt-1 block break-all text-sm font-semibold text-cobalt hover:underline" href={addressUrl(tag.wallet)} target="_blank" rel="noreferrer">
                  {tag.wallet}
                </a>
                <p className="mt-4 text-xs font-medium text-ink-3">Balance</p>
                <p className="font-narrow tabular text-4xl font-extrabold leading-tight">
                  {formatEth(tag.balanceWei, 5)} <span className="text-base font-semibold text-ink-3">ETH</span>
                </p>
                <p className="mt-3 text-sm text-ink-2">
                  Won {won.length} lots, paid {paid.length}.{" "}
                  {paid[0] ? (
                    <>
                      Last:{" "}
                      <Link className="font-semibold text-cobalt hover:underline" href={`/lots/${paid[0].id}`}>
                        lot {String(paid[0].id)}
                      </Link>
                      {" · "}
                      <a className="text-cobalt hover:underline" href={txUrl(paid[0].paid!.tx)} target="_blank" rel="noreferrer">
                        {shortAddress(paid[0].paid!.tx, 8, 4)}
                      </a>
                    </>
                  ) : null}
                </p>
              </>
            ) : (
              <Skeleton className="mt-5 h-32 w-full" />
            )}
          </div>
        </Panel>

        <ClaimPanel n={n} state={claim.data} owned={!!owner} />
      </div>

      <Panel className="mt-8 p-6">
        <h2 className="text-xl font-bold">How claiming works</h2>
        <ol className="mt-4 grid gap-3 text-ink-2 sm:grid-cols-2">
          <li>1. The NFC sticker on the TAG only holds this page&apos;s address. Nothing secret is on it.</li>
          <li>2. Your request goes to the auction room&apos;s laptop, through the gateway, to the TAG.</li>
          <li>3. The TAG shows your name and limit on its own screen. Only a BID press on the TAG signs it, with the key inside the chip.</li>
          <li>4. The chip saves your name and limit, and refuses any bid above it. This site checks the chip&apos;s signature against the TAG&apos;s wallet on Sepolia, then forgets the name.</li>
          <li>5. Bidding stays anonymous. The gateway&apos;s screen, this site and the contract only ever see TAG {n} and its wallet, never a name.</li>
        </ol>
      </Panel>
    </>
  );
}

/** The name this browser sent with a claim, kept only in this tab, so the steps can show it and its check code. */
type Mine = { id: number; name: string };
const mineKey = (n: number) => `baobid:mine:${n}`;
function readMine(n: number): Mine | null {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(sessionStorage.getItem(mineKey(n)) ?? "null") as Mine | null;
  } catch {
    return null;
  }
}

const STEPS: { key: string; title: string; body: (r: PublicRequest, n: number, mine: string | null) => ReactNode }[] = [
  {
    key: "waiting",
    title: "Sent to the auction room",
    body: (r) => (r.detail ? `Waiting: ${r.detail}.` : "The laptop picks it up within a few seconds."),
  },
  {
    key: "sent",
    title: "On the TAG's screen",
    body: (r, n, mine) => (
      <>
        Press <b>BID</b> on TAG {n} within 30 seconds to sign {r.release ? "the release" : mine ? `"${mine}"` : "the claim"}.
        {r.nonce && (r.release || mine) ? (
          <>
            <span className="mt-2 block">Above the press bar, the TAG shows a check code for what it is about to sign. It should match this one:</span>
            <Digest label="EIP-712 Digest" hex={claimDigest(r.release ? "" : mine!, r.limit, r.nonce)} />
          </>
        ) : null}
      </>
    ),
  },
  {
    key: "signed",
    title: "Signed by the chip",
    body: (r, n, mine) =>
      r.release
        ? "The TAG is free again."
        : mine
          ? `TAG ${n} now greets ${mine} on its own screen. This site does not keep the name.`
          : `TAG ${n} is claimed.`,
  },
];

function ClaimPanel({ n, state, owned }: { n: number; state?: TagClaimState; owned: boolean }) {
  const qc = useQueryClient();
  const now = useNow();
  const [name, setName] = useState("");
  const [limit, setLimit] = useState(10_000);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<Mine | null>(() => readMine(n));
  const r = state?.request;
  const myName = mine && r && mine.id === r.id ? mine.name : null;
  const active = r && (r.status === "waiting" || r.status === "sent");
  const recent = r && now !== null && now - r.updatedMs < 5 * 60_000;

  async function send(body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tags/${n}/claim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const out = await res.json();
      if (!res.ok) setError(out.error ?? "Something went wrong.");
      else if (out.name) {
        const m: Mine = { id: out.id, name: out.name };
        sessionStorage.setItem(mineKey(n), JSON.stringify(m));
        setMine(m);
      }
      await qc.invalidateQueries({ queryKey: ["claim", n] });
    } catch {
      setError("Could not reach BaoBid. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!NAME_RE.test(name)) return setError("Use 1 to 12 letters, digits, dots, dashes or underscores, no spaces.");
    send({ name, limit });
  }

  const at = r ? Math.max(0, STEPS.findIndex((s) => s.key === r.status)) : -1;
  const failed = r && ["declined", "busy", "failed"].includes(r.status);

  return (
    <Panel className="p-6">
      <h2 className="text-xl font-bold">{owned ? `Release TAG ${n}` : `Claim TAG ${n}`}</h2>
      {r && (active || recent) ? (
        <>
          <ol className="mt-5">
            {STEPS.map((s, i) => {
              const done = !failed && (i < at || r.status === "signed");
              const current = !failed && i === at && r.status !== "signed";
              return (
                <li key={s.key} className="group relative pb-6 pl-8 last:pb-0">
                  <span className="absolute left-[7px] top-5 bottom-0 w-px bg-line group-last:hidden" aria-hidden />
                  <span
                    className={`absolute left-0 top-1 size-[15px] rounded-full border-2 border-surface ${done ? "bg-live" : current ? "bg-paddle animate-pulse-dot" : "bg-line-strong"}`}
                    aria-hidden
                  />
                  <h3 className={`font-bold ${done || current ? "" : "text-ink-3"}`}>{s.title}</h3>
                  {done || current ? <p className="mt-0.5 text-sm text-ink-2">{s.body(r, n, myName)}</p> : null}
                </li>
              );
            })}
          </ol>
          {failed ? (
            <p className="mt-5 rounded-lg bg-halt-soft px-4 py-3 text-sm text-halt">
              Not signed: {r.detail ?? r.status}.{" "}
              <button className="font-semibold underline" onClick={() => qc.setQueryData(["claim", n], { ...state, request: null })}>
                Try again
              </button>
            </p>
          ) : null}
          {r.status === "signed" ? (
            <button className={buttonClass("outline", "sm", "mt-5")} onClick={() => qc.setQueryData(["claim", n], { ...state, request: null })}>
              Done
            </button>
          ) : null}
        </>
      ) : owned ? (
        <>
          <p className="mt-2 text-ink-2">
            This TAG is claimed. Releasing it wipes the name and limit from the chip. Like a claim, it needs a BID press on the TAG.
          </p>
          <button className={buttonClass("outline", "md", "mt-5")} disabled={busy} onClick={() => send({ release: true })}>
            Release TAG {n}
          </button>
          {error ? <p className="mt-3 text-sm text-halt">{error}</p> : null}
        </>
      ) : (
        <form onSubmit={submit} className="mt-4 flex flex-col gap-5">
          <label className="block">
            <span className="text-sm font-medium text-ink-2">A name for the TAG to greet you with</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.replace(/\s/g, ""))}
              maxLength={12}
              autoComplete="nickname"
              placeholder="nickname"
              className="mt-1.5 block h-12 w-full rounded-xl border border-line-strong bg-surface px-4 text-lg font-semibold outline-none focus:border-ink"
            />
            <span className="mt-1.5 block text-xs text-ink-3">
              Only the TAG&apos;s own screen shows it. Bidding stays anonymous: this site forgets the name once the TAG answers.
            </span>
          </label>
          <fieldset>
            <legend className="text-sm font-medium text-ink-2">Most it may bid at once</legend>
            <div className="mt-1.5 grid grid-cols-4 gap-2">
              {LIMIT_CHOICES.map((u) => (
                <button
                  type="button"
                  key={u}
                  onClick={() => setLimit(u)}
                  aria-pressed={limit === u}
                  className="tabular h-11 rounded-lg border border-line-strong text-sm font-semibold aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-wall"
                >
                  {unitsToEth(u)}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-ink-3">ETH on Sepolia. The chip will refuse any bid above this.</p>
          </fieldset>
          <button type="submit" disabled={busy || !name} className={buttonClass("paddle", "lg")}>
            Send to TAG {n}
          </button>
          {error ? <p className="text-sm text-halt">{error}</p> : null}
        </form>
      )}
    </Panel>
  );
}
