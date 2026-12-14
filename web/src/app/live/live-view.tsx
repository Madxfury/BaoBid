"use client";

/* eslint-disable @next/next/no-img-element -- item photos are small, already-resized uploads served by /api/items/<id>/image */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/brand";
import { Confetti } from "@/components/confetti";
import { sounds, unlockSound } from "@/lib/auction-sound";
import { unitsToEth } from "@/lib/claims";
import { imageUrl, type Item, type OpenRequest } from "@/lib/items";
import { readyTags, type FeedEvent, type LiveLot, type LiveResponse } from "@/lib/live";
import { clock, laptopConnected, useLive, useServerClock } from "@/lib/use-live";

/** The longest the sold screen may stay up; it normally leaves when its exit animation ends (about 3.6 s). */
const SOLD_MS = 6_000;
/** A hammer older than this when the screen first sees it is not celebrated (a reload, say). */
const SOLD_FRESH_MS = 8_000;

const label = "text-xs font-semibold uppercase tracking-[0.14em] text-ink-3";

/**
 * The room's big screen: the lot under the hammer, its price and countdown,
 * every bid as it lands, and what happens on Sepolia after the hammer.
 * Bidders appear only as a TAG number, and the room may hold any number of
 * TAGs. Made for the auctioneer's laptop or a projector; anyone may watch.
 */
async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? "Something went wrong.");
  return out as T;
}

/**
 * For the auctioneer only (signed in to /admin in this browser): start the next
 * catalogue item from the big screen, once the last lot is over and paid.
 * Everyone else sees nothing here.
 */
function NextLotButton({ lot, connected }: { lot: LiveLot | null; connected: boolean }) {
  const qc = useQueryClient();
  const session = useQuery({
    queryKey: ["admin", "session"],
    queryFn: () => adminApi<{ signedIn: boolean }>("/api/admin/session"),
    refetchInterval: 60_000,
  });
  const signedIn = !!session.data?.signedIn;
  const items = useQuery({
    queryKey: ["admin", "items"],
    queryFn: () => adminApi<{ items: Item[] }>("/api/admin/items").then((r) => r.items),
    enabled: signedIn,
    refetchInterval: 3_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!signedIn) return null;

  const next = (items.data ?? []).filter((i) => !i.lot || i.lot.status === "unsold" || i.lot.status === "cancelled").sort((a, b) => a.id - b.id)[0];
  const settling = lot?.phase === "sold" && (lot.chain?.step === "hammer" || lot.chain?.step === "awaiting-pay");
  const why = !connected ? "The laptop is not connected" : lot?.phase === "open" ? "A lot is live" : settling ? "Waiting for the payment on Sepolia" : null;

  async function start(item: Item) {
    setBusy("Opening…");
    setError(null);
    try {
      const r = await adminApi<OpenRequest>(`/api/admin/items/${item.id}/open`, { method: "POST" });
      for (let i = 0; i < 30; i++) {
        await new Promise((ok) => setTimeout(ok, 500));
        const { request } = await adminApi<{ request: OpenRequest | null }>("/api/admin/open");
        if (!request || request.id !== r.id || request.status === "open") break;
        if (request.status === "failed") throw new Error(request.detail ?? "the gateway refused it");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "items"] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!next) {
    return (
      <a href="/admin" target="_blank" rel="noreferrer" title="The catalogue is empty: add the next item on the admin page" className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink">
        + Add next lot ↗
      </a>
    );
  }
  const disabled = !!why || !!busy;
  return (
    <span className="flex items-center gap-2">
      {error ? <span className="max-w-[16rem] truncate text-sm text-halt" title={error}>Not opened: {error}</span> : null}
      <button
        type="button"
        onClick={() => start(next)}
        disabled={disabled}
        title={why ?? `Open "${next.title}" as the next lot`}
        className="inline-flex max-w-[22rem] items-center gap-2 rounded-lg bg-paddle px-3 py-1.5 text-sm font-bold text-paddle-ink shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="currentColor" aria-hidden>
          <path d="M5 4.5v11l9-5.5z" />
        </svg>
        <span className="truncate">{busy ?? (lot?.phase === "open" ? "Lot live" : `Next lot: ${next.title}`)}</span>
      </button>
    </span>
  );
}

export function LiveView() {
  const live = useLive(250);
  const now = useServerClock(live.data?.offsetMs, 100);
  const stage = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const d = live.data;
  const connected = laptopConnected(d?.state.laptopSeenMs, now);
  const lot = d?.state.lot ?? null;
  const open = lot?.phase === "open";
  const justSold = !!lot && lot.phase === "sold" && now !== null && now - lot.endsMs < SOLD_FRESH_MS;
  const ready = d ? readyTags(d.state) : 0;
  const { sound, ready: soundReady, toggle } = useSoundSwitch();
  const soundOwner = useSoundOwner(sound);
  useRoomSounds(lot, sound && soundReady && soundOwner, now);

  return (
    <div ref={stage} className={`bg-wall relative ${full ? "flex h-screen flex-col overflow-hidden p-6 lg:p-10" : "py-8 sm:py-10"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-xs font-bold uppercase tracking-[0.14em] ${open ? "bg-halt text-white" : "border border-line bg-surface text-ink-2"}`}
          >
            <span className={`size-1.5 rounded-full ${open ? "bg-white" : connected ? "bg-live" : "bg-line-strong"}`} aria-hidden />
            {open ? "Live" : connected ? "Room open" : "Offline"}
          </span>
          {lot ? <span className="font-narrow tabular text-2xl font-extrabold text-ink-2">Lot {String(lot.id).padStart(2, "0")}</span> : null}
        </div>
        <div className="flex items-center gap-3">
          <NextLotButton lot={lot} connected={connected} />
          <span className="text-sm text-ink-2" title="TAGs linked to the gateway and ready to bid">
            {connected ? (
              <>
                <b className="tabular font-semibold text-ink">{ready}</b> {ready === 1 ? "TAG" : "TAGs"} ready
              </>
            ) : (
              "Laptop not connected"
            )}
          </span>
          <button
            type="button"
            onClick={toggle}
            aria-pressed={sound}
            title={sound ? (soundReady ? "Mute the room sounds" : "Your browser starts sound after one click or key press on this page") : "Play the bid, clock and sold sounds in this browser"}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold ${sound ? "border-paddle/60 bg-paddle-soft text-ink" : "border-line bg-surface text-ink-2 hover:text-ink"} ${sound && !soundReady ? "animate-pulse" : ""}`}
          >
            <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M3.5 7.5h3l4-3.5v12l-4-3.5h-3z" />
              {sound ? <path d="M13.5 7a4 4 0 0 1 0 6M15.5 5a7 7 0 0 1 0 10" /> : <path d="M13.5 8l4 4M17.5 8l-4 4" />}
            </svg>
            {sound ? (!soundOwner ? "Sound in other tab" : soundReady ? "Sound on" : "Click anywhere for sound") : "Sound off"}
          </button>
          <button
            type="button"
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
          >
            {full ? "Exit full screen" : "Full screen"}
          </button>
        </div>
      </div>

      {live.isPending ? (
        <div className="mt-6 h-[28rem] animate-pulse rounded-stage bg-surface-2" />
      ) : !d ? (
        <div className="mt-6 rounded-stage border border-line bg-surface p-10 text-center text-ink-2">Can&apos;t reach BaoBid. Retrying…</div>
      ) : (
        <div className={`mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] ${full ? "min-h-0 flex-1" : ""}`}>
          {lot ? <Stage data={d} lot={lot} now={now} /> : <Waiting connected={connected} ready={ready} feed={d.feed} />}
          {/* the list takes the stage's height and scrolls inside it */}
          <div className="relative min-h-[20rem]">
            <Feed feed={d.feed} lot={lot} />
          </div>
        </div>
      )}

      {justSold && lot ? <SoldLayer key={lot.id} lot={lot} /> : null}
    </div>
  );
}

const SOUND_PREF = "baobid-sound";

/*
 * The sound on/off choice, remembered in this browser. Storage can be refused
 * (some private windows, blocked site data), and then reading it throws: the
 * room screen must keep working, so it just falls back to the default.
 */
function readPref(): string | null {
  try {
    return localStorage.getItem(SOUND_PREF);
  } catch {
    return null;
  }
}

function writePref(v: "on" | "off") {
  try {
    localStorage.setItem(SOUND_PREF, v);
  } catch {
    /* not remembered: the choice still applies until the page reloads */
  }
}

/**
 * Sound is on unless the viewer muted it (remembered in this browser), or the
 * viewer is on a phone, where it starts off. It starts straight away when the browser allows, otherwise on the first click
 * or key press anywhere on the page, so nobody has to find the button.
 */
/**
 * Only one live screen per browser plays the room's sounds: two tabs (or a
 * tab and a full-screen window) playing the same sound a moment apart is an
 * echo. The first tab with sound on holds a Web Lock; the others stay quiet
 * and take over when it closes or turns its sound off.
 */
function useSoundOwner(want: boolean): boolean {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    if (!want) return;
    if (!("locks" in navigator)) {
      queueMicrotask(() => setOwner(true));
      return () => setOwner(false);
    }
    const stop = new AbortController();
    let release: (() => void) | null = null;
    navigator.locks
      .request("baobid-live-sound", { signal: stop.signal }, () => {
        setOwner(true);
        return new Promise<void>((done) => (release = done));
      })
      .catch(() => undefined); // aborted while waiting: this tab closed or muted
    return () => {
      stop.abort();
      release?.();
      setOwner(false);
    };
  }, [want]);
  return owner;
}

function useSoundSwitch() {
  // null until mounted: then the viewer's own choice, or on for laptops and
  // the projector but off for phones (a phone in the room would echo the room)
  const [pref, setPref] = useState<boolean | null>(null);
  const [ready, setReady] = useState(false);
  const sound = pref === true;

  useEffect(() => {
    const saved = readPref();
    const phone = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
    queueMicrotask(() => setPref(saved === "on" ? true : saved === "off" ? false : !phone));
  }, []);

  useEffect(() => {
    if (!sound || ready) return;
    let live = true;
    const tryStart = () => {
      void unlockSound().then((ok) => {
        if (live && ok) setReady(true);
      });
    };
    tryStart();
    window.addEventListener("pointerdown", tryStart, true);
    window.addEventListener("keydown", tryStart, true);
    return () => {
      live = false;
      window.removeEventListener("pointerdown", tryStart, true);
      window.removeEventListener("keydown", tryStart, true);
    };
  }, [sound, ready]);

  const toggle = async () => {
    if (sound && !ready) {
      setReady(await unlockSound()); // the click itself starts it
      return;
    }
    const next = !sound;
    writePref(next ? "on" : "off");
    setPref(next);
    if (next) setReady(await unlockSound());
  };

  return { sound, ready, toggle };
}

/**
 * The room's sounds: a cash register as each bid lands, the clock ticking
 * through the last ten seconds, a bell when time runs out, and the party
 * poppers with the confetti when the lot sells.
 */
function useRoomSounds(lot: LiveLot | null, on: boolean, now: number | null) {
  const open = lot?.phase === "open";
  const secondsLeft = open && now !== null ? Math.ceil((lot.endsMs - now) / 1000) : null;
  // undefined until the first poll: what was already on screen makes no sound
  const seen = useRef<{ id: number; phase: string; bids: number } | null | undefined>(undefined);
  const ticked = useRef("");
  const rung = useRef(-1);

  useEffect(() => {
    const prev = seen.current;
    seen.current = lot ? { id: lot.id, phase: lot.phase, bids: lot.accepted } : null;
    if (!on || !lot || prev === undefined) return;
    const same = prev?.id === lot.id;
    if (lot.phase === "open" && same && prev?.phase === "open" && lot.accepted > prev.bids) sounds.bid();
    // the hammer: ring the bell if the clock did not already, then the poppers
    if (lot.phase !== "open" && same && prev?.phase === "open") {
      const bell = rung.current !== lot.id;
      if (bell) {
        rung.current = lot.id;
        sounds.end();
      }
      if (lot.phase === "sold") sounds.pop(bell ? 0.45 : 0);
    }
  }, [lot, on]);

  useEffect(() => {
    if (!on || !lot || secondsLeft === null) return;
    if (secondsLeft >= 1 && secondsLeft <= 10) {
      const key = `${lot.id}:${secondsLeft}`;
      if (ticked.current !== key) {
        ticked.current = key;
        sounds.tick(secondsLeft);
      }
    } else if (secondsLeft <= 0 && rung.current !== lot.id) {
      rung.current = lot.id;
      sounds.end();
    }
  }, [lot, on, secondsLeft]);
}

/** A TAG as the room knows it: a number, never a name. */
function Paddle({ n, tone = "plain", className = "" }: { n: number; tone?: "plain" | "lead"; className?: string }) {
  return (
    <span
      className={`tabular inline-flex shrink-0 items-center justify-center rounded-md px-2 font-bold ${tone === "lead" ? "bg-paddle text-paddle-ink" : "bg-surface-2 text-ink ring-1 ring-inset ring-line"} ${className}`}
    >
      TAG {n}
    </span>
  );
}

/* ------------------------------------------------------------------ the stage */

function Stage({ data, lot, now }: { data: LiveResponse; lot: LiveLot; now: number | null }) {
  const photo = data.item ? imageUrl(data.item) : null;
  const open = lot.phase === "open";
  const sold = lot.phase === "sold";
  const leftMs = now === null ? lot.seconds * 1000 : Math.max(0, lot.endsMs - now);
  const urgent = open && leftMs <= 10_000;
  const winner = lot.winner?.tag ?? lot.leader;

  return (
    <section className="flex min-h-[28rem] flex-col overflow-hidden rounded-stage border border-line bg-surface lg:min-h-[38rem] lg:flex-row">
      {/* the photo, whole, with the title under it */}
      <div className="flex flex-col border-line lg:w-[46%] lg:border-r">
        <div className="relative aspect-[4/3] min-h-0 flex-1 bg-surface-2 lg:aspect-auto">
          {photo ? (
            <img src={photo} alt={lot.title} className="absolute inset-0 size-full object-contain p-4" />
          ) : (
            <div className="absolute inset-0 grid place-items-center">
              <BrandMark className="size-20 opacity-20 grayscale" />
            </div>
          )}
        </div>
        <div className="border-t border-line p-5 sm:p-6">
          <h1 className="text-3xl font-bold leading-tight">{lot.title}</h1>
          {data.item?.description ? <p className="mt-1.5 line-clamp-2 text-ink-2">{data.item.description}</p> : null}
        </div>
      </div>

      {/* the numbers */}
      <div className="flex flex-1 flex-col gap-6 p-6 sm:p-8">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <div className={label}>{open ? (lot.leader ? "Current bid" : "Opening bid") : sold ? "Hammer price" : "Closed"}</div>
            <div
              key={lot.price}
              className={`animate-bid-pop font-narrow tabular mt-2 text-7xl font-black leading-none sm:text-8xl xl:text-9xl ${open || sold ? "text-paddle" : "text-ink-3"}`}
            >
              {lot.price.toLocaleString("en-US")}
            </div>
            <div className="tabular mt-2 text-lg text-ink-2">{unitsToEth(lot.price)} ETH</div>
          </div>
          {open ? <Countdown leftMs={leftMs} total={lot.seconds * 1000} urgent={urgent} /> : null}
        </div>

        <div>
          {open ? (
            lot.leader ? (
              <div key={`${lot.leader}-${lot.price}`} className="animate-bid-pop flex items-center justify-between gap-4 rounded-xl bg-paddle px-5 py-4 text-paddle-ink">
                <span className="font-narrow text-5xl font-black leading-none">TAG {lot.leader}</span>
                <span className="text-sm font-bold uppercase tracking-[0.14em]">Leads</span>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line-strong px-5 py-4 text-lg text-ink-2">Waiting for the first bid. Press BID on any TAG.</div>
            )
          ) : sold ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3 text-lg text-ink-2">
                Sold to <Paddle n={winner} tone="lead" className="h-9 text-lg" />
                {lot.winner?.runnerUp ? <span className="text-sm text-ink-3">(runner-up)</span> : null}
              </div>
              <Settlement lot={lot} />
            </div>
          ) : (
            <div className="rounded-xl bg-surface-2 px-5 py-4 text-lg text-ink-2">
              {lot.phase === "unsold" ? "No bids. The lot goes back on the list." : "The lot was called off."}
            </div>
          )}
        </div>

        {open || sold ? <PriceGraph lot={lot} feed={data.feed} now={now} /> : <div className="flex-1" />}

        <dl className="grid grid-cols-3 gap-3 border-t border-line pt-5">
          <Mini term="Next bid" value={open ? (lot.price + lot.step).toLocaleString("en-US") : "—"} />
          <Mini term="Bids" value={String(lot.accepted)} />
          <Mini term="Step" value={lot.step.toLocaleString("en-US")} />
        </dl>
      </div>
    </section>
  );
}

/** The sold screen and the confetti. It leaves once its exit animation has played out, so the exit is never cut short. */
function SoldLayer({ lot }: { lot: LiveLot }) {
  const [up, setUp] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setUp(false), SOLD_MS);
    return () => clearTimeout(t);
  }, []);
  if (!up) return null;
  return (
    <>
      <SoldMoment lot={lot} onGone={() => setUp(false)} />
      <Confetti />
    </>
  );
}

/**
 * The hammer: the room dims, "SOLD!" lands and the winning TAG pops in,
 * with the poppers' confetti (the price stays on the stage behind). Near the end the words
 * drift up and soften away, then the room lights come back.
 * About three and a half seconds, then the result stays on the stage.
 */
function SoldMoment({ lot, onGone }: { lot: LiveLot; onGone: () => void }) {
  const tag = lot.winner?.tag ?? lot.leader;
  return (
    <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center overflow-hidden text-center" role="status" aria-live="assertive">
      <div
        className="animate-veil-life absolute inset-0 bg-wall/85 backdrop-blur-sm"
        onAnimationEnd={(e) => {
          if (e.animationName === "veil-out") onGone();
        }}
        aria-hidden
      />
      <div className="animate-sold-leave relative flex flex-col items-center px-6">
        <div
          className="animate-slam font-wide select-none text-[5rem] font-black leading-[0.85] tracking-tight sm:text-[7.5rem] lg:text-[9.5rem]"
          style={{
            backgroundImage: "linear-gradient(180deg, #fff6d6 0%, #ffd970 38%, #f5c542 55%, #c9971f 100%)",
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            color: "transparent",
            filter: "drop-shadow(0 10px 0 rgb(0 0 0 / 0.45)) drop-shadow(0 0 40px rgb(245 197 66 / 0.55))",
          }}
        >
          SOLD!
        </div>
        <div className="animate-pop-in mt-8 flex items-center gap-4 text-3xl font-semibold text-white">
          to <Paddle n={tag} tone="lead" className="h-16 px-5 text-5xl shadow-[0_12px_40px_rgb(245_197_66/0.35)] ring-4 ring-white/20" />
        </div>
      </div>
    </div>
  );
}

/**
 * Whether a feed line belongs to this lot. The lot number alone is not enough:
 * a gateway that restarts (or a simulator) can use a number again, so the
 * line must also fall inside this lot's own time.
 */
function ofLot(e: FeedEvent, lot: LiveLot) {
  return e.lot === lot.id && e.atMs >= lot.openedMs - 2_000 && e.atMs <= lot.endsMs + 5_000;
}

/**
 * The lot's price over its clock: a step line (the price only moves when a
 * bid lands) from the opening price at the lot's start, one dot per bid, and
 * the line running on to "now" while the lot is open, so it grows with the
 * countdown. Two quiet price levels at the side, and one line of words under it: how far the price has climbed, how
 * many TAGs are bidding and how fast the bids are coming.
 */
function PriceGraph({ lot, feed, now }: { lot: LiveLot; feed: FeedEvent[]; now: number | null }) {
  const bids = feed.filter((e) => e.kind === "bid" && e.amount !== undefined && ofLot(e, lot)).sort((a, b) => a.atMs - b.atMs);
  const t0 = lot.openedMs;
  const t1 = Math.max(lot.endsMs, t0 + 1000);
  const end = lot.phase === "open" ? Math.min(now ?? t0, t1) : (bids.at(-1)?.atMs ?? t0) + (t1 - t0) * 0.02;
  const lo = lot.startPrice;
  const hi = Math.max(lot.price, lo + lot.step * 4);
  const pad = (hi - lo) * 0.12;
  const x = (t: number) => Math.min(100, Math.max(0, ((t - t0) / (t1 - t0)) * 100));
  const y = (v: number) => Math.min(100, Math.max(0, 100 - ((v - lo) / (hi + pad - lo)) * 92 - 4)); // 4% margin at the bottom, 12% headroom

  // the step path, in a 100 x 100 box stretched to the panel
  let d = `M 0 ${y(lo)}`;
  let level = lo;
  for (const b of bids) {
    d += ` H ${x(b.atMs)} V ${y(b.amount!)}`;
    level = b.amount!;
  }
  d += ` H ${x(end)}`;
  const area = `${d} V 100 H 0 Z`;
  const last = bids.at(-1);

  // what the line says, in words: how far it climbed, how many hands, how fast
  const tags = new Set(bids.map((b) => b.tag)).size;
  const span = bids.length > 1 ? (bids.at(-1)!.atMs - bids[0].atMs) / 1000 / (bids.length - 1) : null;
  const pct = Math.round(((level - lo) / lo) * 100);
  // two quiet price levels between the opening price and the top
  const levels = [lo + (hi - lo) / 2, hi].map((v) => Math.round(v / lot.step) * lot.step).filter((v, i, all) => v > lo && all.indexOf(v) === i);

  return (
    <div className="flex min-h-[9rem] flex-1 flex-col gap-2">
      <div className="relative min-h-0 flex-1 pr-14">
        <div className="relative size-full">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs>
              <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--paddle)" stopOpacity="0.32" />
                <stop offset="100%" stopColor="var(--paddle)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {levels.map((v) => (
              <line key={v} x1="0" x2="100" y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ))}
            <line x1="0" x2="100" y1={y(lo)} y2={y(lo)} stroke="var(--line-strong)" strokeDasharray="1.2 1.2" vectorEffect="non-scaling-stroke" strokeWidth="1" />
            <path d={area} fill="url(#price-fill)" />
            <path d={d} fill="none" stroke="var(--paddle)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {/* price levels, at the right edge */}
          {[lo, ...levels].map((v) => (
            <span key={v} className="tabular absolute left-full ml-2 -translate-y-1/2 text-xs text-ink-3" style={{ top: `${y(v)}%` }}>
              {v.toLocaleString("en-US")}
            </span>
          ))}
          {/* dots in HTML so they stay round however the panel stretches */}
          {bids.map((b, i) => {
            const newest = b === last;
            return (
              <span
                key={`${b.seq}-${i}`}
                className="absolute -ml-[5px] -mt-[5px] size-2.5 rounded-full bg-paddle ring-2 ring-surface"
                style={{ left: `${x(b.atMs)}%`, top: `${y(b.amount!)}%` }}
                aria-hidden
              >
                {newest && lot.phase === "open" ? <span className="animate-live-ping absolute inset-0 rounded-full bg-paddle" /> : null}
              </span>
            );
          })}
          {last ? null : (
            <span className="absolute inset-x-0 top-1/3 text-center text-sm text-ink-3">The price line climbs with every bid</span>
          )}
        </div>
      </div>
      <div className="tabular flex flex-wrap justify-between gap-x-4 text-xs text-ink-3">
        <span>
          {bids.length ? (
            <>
              <b className="font-semibold text-live">+{pct}%</b> since it opened at {lo.toLocaleString("en-US")}
            </>
          ) : (
            <>Opened at {lo.toLocaleString("en-US")}</>
          )}
        </span>
        {bids.length ? (
          <span>
            {bids.length} {bids.length === 1 ? "bid" : "bids"} from <b className="font-semibold text-ink-2">{tags}</b> {tags === 1 ? "TAG" : "TAGs"}
            {span !== null ? (
              <>
                {" · "}a bid every <b className="font-semibold text-ink-2">{span < 10 ? span.toFixed(1) : Math.round(span)}s</b>
              </>
            ) : null}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Mini({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dt className={label}>{term}</dt>
      <dd className="font-narrow tabular mt-1 text-3xl font-extrabold">{value}</dd>
    </div>
  );
}

function Countdown({ leftMs, total, urgent }: { leftMs: number; total: number; urgent: boolean }) {
  const r = 54;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, Math.max(0, leftMs / Math.max(1, total)));
  return (
    <div className={`relative size-36 shrink-0 sm:size-40 ${urgent ? "text-halt" : "text-ink"}`} role="timer" aria-label={`${Math.ceil(leftMs / 1000)} seconds left`}>
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--line)" strokeWidth="4" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={urgent ? "var(--halt)" : "var(--paddle)"}
          strokeWidth="4"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: "stroke-dashoffset 120ms linear" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-narrow tabular text-4xl font-black sm:text-5xl">{clock(leftMs)}</span>
        <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink-3">left</span>
      </div>
    </div>
  );
}

function Settlement({ lot }: { lot: LiveLot }) {
  const c = lot.chain;
  const payer = c?.payingTag ?? lot.winner?.tag ?? lot.leader;
  const hammerDone = !!c && (!!c.hammerUrl || c.step !== "hammer");
  const rows: { text: string; state: "done" | "now" | "todo" | "fail"; url?: string }[] = [
    { text: "Hammer recorded on Sepolia", state: hammerDone ? "done" : "now", url: c?.hammerUrl },
    {
      text: c?.step === "awaiting-pay" ? `TAG ${payer}: press BID to pay` : `Payment from TAG ${payer}'s own wallet`,
      state: c?.step === "paid" ? "done" : c?.step === "awaiting-pay" ? "now" : c?.step === "unpaid" ? "fail" : "todo",
      url: c?.payUrl,
    },
    { text: c?.step === "unpaid" ? "Not paid" : "Paid to the seller", state: c?.step === "paid" ? "done" : c?.step === "unpaid" ? "fail" : "todo" },
  ];
  return (
    <ol className="divide-y divide-line rounded-xl border border-line">
      {rows.map((r) => (
        <li key={r.text} className="flex items-center gap-3 px-4 py-2.5">
          <StepMark state={r.state} />
          <span className={`flex-1 ${r.state === "todo" ? "text-ink-3" : "font-medium"}`}>{r.text}</span>
          {r.url ? (
            <a href={r.url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-cobalt hover:underline">
              Etherscan ↗
            </a>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function StepMark({ state }: { state: "done" | "now" | "todo" | "fail" }) {
  if (state === "done")
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-live" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
      </svg>
    );
  if (state === "now") return <span className="size-4 animate-spin rounded-full border-2 border-paddle border-t-transparent" aria-hidden />;
  return <span className={`size-4 rounded-full border-2 ${state === "fail" ? "border-halt" : "border-line-strong"}`} aria-hidden />;
}

function Waiting({ connected, ready, feed }: { connected: boolean; ready: number; feed: FeedEvent[] }) {
  const last = [...feed].reverse().find((e) => e.kind === "close");
  return (
    <section className="flex min-h-[28rem] flex-col items-center justify-center rounded-stage border border-line bg-surface p-10 text-center">
      <BrandMark className="size-14" />
      <h1 className="mt-6 text-4xl font-bold">{connected ? "The next lot starts soon" : "The auction room is offline"}</h1>
      <p className="mt-3 max-w-md text-lg text-ink-2">
        {connected
          ? `${ready} ${ready === 1 ? "TAG is" : "TAGs are"} ready. When the auctioneer opens a lot, it appears here and on every TAG at once.`
          : "This screen comes alive when the auctioneer's laptop connects to the gateway."}
      </p>
      {last ? <p className="mt-8 text-sm text-ink-3">Last result: {last.text}</p> : null}
    </section>
  );
}

/* ------------------------------------------------------------------ the feed */

function Feed({ feed, lot }: { feed: FeedEvent[]; lot: LiveLot | null }) {
  // while a lot runs, only its own story; between lots, everything recent
  const shown = feed
    .filter((e) => e.kind !== "tag" && e.kind !== "note" && (!lot || lot.phase !== "open" || ofLot(e, lot)))
    .reverse()
    .slice(0, 60);
  // rows that arrive after the screen opened get a brief highlight
  const [first] = useState(() => feed.at(-1)?.seq ?? 0);
  return (
    <section className="flex h-full max-h-[38rem] flex-col overflow-hidden rounded-stage border border-line bg-surface lg:absolute lg:inset-0 lg:max-h-none">
      <div className="flex items-baseline justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-lg font-bold">Bids as they land</h2>
        {lot ? (
          <span className="tabular text-sm text-ink-3">
            {lot.accepted} accepted{lot.refused ? ` · ${lot.refused} too late` : ""}
          </span>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <p className="p-5 text-ink-3">Every bid and every transaction appears here the moment it happens.</p>
      ) : (
        <ol className="min-h-0 flex-1 overflow-y-auto">
          {shown.map((e) => (
            <FeedRow key={e.seq} e={e} fresh={e.seq > first} />
          ))}
        </ol>
      )}
    </section>
  );
}

function FeedRow({ e, fresh }: { e: FeedEvent; fresh: boolean }) {
  const row = `flex items-center gap-3 border-b border-line/70 px-5 last:border-b-0 ${fresh ? "animate-row-in" : ""}`;
  if (e.kind === "bid") {
    return (
      <li className={`${row} py-2.5`}>
        <Paddle n={e.tag ?? 0} className="h-7 min-w-16 text-sm" />
        <span className="font-narrow tabular flex-1 text-2xl font-extrabold">{e.amount?.toLocaleString("en-US")}</span>
        <Ago atMs={e.atMs} />
      </li>
    );
  }
  if (e.kind === "refused") {
    return (
      <li className={`${row} py-1.5 text-sm text-ink-3`}>
        <span className="min-w-16 text-center">TAG {e.tag}</span>
        <span className="flex-1">{e.amount?.toLocaleString("en-US")} too late</span>
        <Ago atMs={e.atMs} />
      </li>
    );
  }
  // lot opened, hammer, chain steps: a quiet line between the bids
  return (
    <li className={`${row} bg-surface-2/60 py-2 text-sm`}>
      <span className={`min-w-0 flex-1 truncate ${e.kind === "close" ? "font-semibold text-ink" : "text-ink-2"}`}>{e.text.replace(/ \(simulated[^)]*\)/, "").replace(/:?\s*https?:\/\/\S+/g, "")}</span>
      {e.url ? (
        <a href={e.url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-cobalt hover:underline">
          tx ↗
        </a>
      ) : null}
      <Ago atMs={e.atMs} />
    </li>
  );
}

function Ago({ atMs }: { atMs: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  const s = now === null ? 0 : Math.max(0, Math.round((now - atMs) / 1000));
  const text = s < 3 ? "now" : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
  return <span className="tabular w-9 shrink-0 text-right text-xs text-ink-3">{text}</span>;
}
