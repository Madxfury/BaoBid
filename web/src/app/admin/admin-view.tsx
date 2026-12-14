"use client";

/* eslint-disable @next/next/no-img-element -- item photos are small, already-resized uploads served by /api/items/<id>/image or shown as data URLs before saving */

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { buttonClass, Panel, Pill, Skeleton } from "@/components/ui";
import { TagScreen } from "@/components/tag-screen";
import { config } from "@/lib/config";
import { unitsToEth } from "@/lib/claims";
import {
  checkItem,
  DESCRIPTION_MAX,
  formatDuration,
  IMAGE_MAX_CHARS,
  imageUrl,
  TAG_BID_CAP,
  TITLE_MAX,
  type Item,
  type ItemInput,
  type OpenRequest,
} from "@/lib/items";
import { readyTags, type LiveLot } from "@/lib/live";
import { clock, laptopConnected, useLive, useServerClock } from "@/lib/use-live";

type Session = { signedIn: boolean; configured: boolean; store: "postgres" | "memory"; hint?: string | null };
type ApiError = Error & { status?: number };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error ?? "Something went wrong."), { status: res.status });
  return out as T;
}

const label = "text-[0.6875rem] font-semibold uppercase tracking-[0.18em] text-ink-3";
const inputClass =
  "mt-1 block w-full rounded-lg border border-line-strong bg-surface-2/60 px-3 text-[0.9375rem] outline-none transition-colors focus:border-paddle focus:bg-surface disabled:opacity-60";

export function AdminView() {
  const session = useQuery({ queryKey: ["admin", "session"], queryFn: () => api<Session>("/api/admin/session"), retry: 0 });

  if (session.isPending) return <Skeleton className="mt-8 h-96 w-full rounded-panel" />;
  if (session.isError) {
    return <Panel className="mx-auto mt-14 max-w-md p-6 text-ink-2">Could not reach BaoBid. Reload the page to try again.</Panel>;
  }
  if (!session.data.signedIn) return <SignIn configured={session.data.configured} hint={session.data.hint ?? null} />;
  return <Dashboard store={session.data.store} />;
}

/* ------------------------------------------------------------------ sign-in */

function SignIn({ configured, hint }: { configured: boolean; hint: string | null }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/session", { method: "POST", body: JSON.stringify({ password }) });
      setPassword("");
      await qc.invalidateQueries({ queryKey: ["admin"] });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="mx-auto my-16 max-w-sm p-7">
      <p className={label}>Auctioneer only</p>
      <h1 className="mt-2 text-2xl font-bold">Auction control</h1>
      {configured ? (
        <form onSubmit={submit} className="mt-6 flex flex-col gap-3">
          <label className="block">
            <span className="text-sm font-medium text-ink-2">Password</span>
            <input
              type="password"
              inputMode="numeric"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              placeholder={hint ?? undefined}
              className={`${inputClass} h-11 text-lg tracking-[0.3em] placeholder:text-ink-3/40`}
            />
          </label>
          <button type="submit" disabled={busy || !password} className={buttonClass("paddle", "md")}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          {error ? <p className="text-sm text-halt">{error}</p> : null}
        </form>
      ) : (
        <p className="mt-5 rounded-lg bg-halt-soft px-4 py-3 text-sm text-halt">
          The dashboard is not set up yet: add an ADMIN_PASSWORD environment variable to the site and redeploy.
        </p>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ dashboard */

type Starting = { itemId: number; message: string; tone: "paddle" | "halt" | "live" };

function Dashboard({ store }: { store: Session["store"] }) {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ["admin", "items"], queryFn: () => api<{ items: Item[] }>("/api/admin/items").then((r) => r.items) });
  const live = useLive(300);
  const now = useServerClock(live.data?.offsetMs, 500);
  /** null = closed, "new" = a new item, or the item being edited */
  const [form, setForm] = useState<Item | "new" | null>(null);
  const [starting, setStarting] = useState<Starting | null>(null);

  const expired = (items.error as ApiError | null)?.status === 401;
  useEffect(() => {
    if (expired) qc.invalidateQueries({ queryKey: ["admin", "session"] });
  }, [expired, qc]);

  // items change as their lots run: refresh them while something is live
  const liveLot = live.data?.state.lot ?? null;
  const lotKey = liveLot ? `${liveLot.id}:${liveLot.phase}:${liveLot.chain?.step ?? ""}:${liveLot.itemId ?? ""}` : "";
  useEffect(() => {
    if (lotKey) qc.invalidateQueries({ queryKey: ["admin", "items"] });
  }, [lotKey, qc]);

  async function signOut() {
    await api("/api/admin/session", { method: "DELETE" }).catch(() => null);
    qc.removeQueries({ queryKey: ["admin", "items"] });
    await qc.invalidateQueries({ queryKey: ["admin", "session"] });
  }

  async function remove(item: Item) {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    await api(`/api/admin/items/${item.id}`, { method: "DELETE" }).catch((e) => window.alert((e as Error).message));
    if (form !== "new" && form?.id === item.id) setForm(null);
    await qc.invalidateQueries({ queryKey: ["admin", "items"] });
  }

  /** A sold item goes back in the catalogue as a fresh copy (its sale stays in the history). */
  async function relist(item: Item) {
    try {
      const body = JSON.stringify({ title: item.title, description: item.description, startPrice: item.startPrice, step: item.step, seconds: item.seconds } satisfies ItemInput);
      const copy = await api<Item>("/api/admin/items", { method: "POST", body });
      const photo = imageUrl(item);
      if (photo) {
        const blob = await fetch(photo).then((r) => r.blob());
        const dataUrl = await new Promise<string>((ok, bad) => {
          const fr = new FileReader();
          fr.onload = () => ok(String(fr.result));
          fr.onerror = () => bad(new Error("could not copy the photo"));
          fr.readAsDataURL(blob);
        });
        await api(`/api/admin/items/${copy.id}/image`, { method: "PUT", body: JSON.stringify({ dataUrl }) });
      }
    } catch (e) {
      window.alert(`Could not put it back in the catalogue: ${(e as Error).message}`);
    }
    await qc.invalidateQueries({ queryKey: ["admin", "items"] });
  }

  async function start(item: Item) {
    setStarting({ itemId: item.id, message: "Sending to the laptop…", tone: "paddle" });
    try {
      const r = await api<OpenRequest>(`/api/admin/items/${item.id}/open`, { method: "POST" });
      for (let i = 0; i < 30; i++) {
        await new Promise((ok) => setTimeout(ok, 1000));
        const { request } = await api<{ request: OpenRequest | null }>("/api/admin/open");
        if (!request || request.id !== r.id) break;
        if (request.status === "open") {
          setStarting({ itemId: item.id, message: `Live as lot ${request.lot}`, tone: "live" });
          await qc.invalidateQueries({ queryKey: ["admin", "items"] });
          setTimeout(() => setStarting((s) => (s?.itemId === item.id ? null : s)), 4000);
          return;
        }
        if (request.status === "failed") throw new Error(request.detail ?? "the gateway refused it");
        if (request.status === "sent") setStarting({ itemId: item.id, message: "Opening on the gateway…", tone: "paddle" });
      }
      throw new Error("the laptop did not answer");
    } catch (err) {
      setStarting({ itemId: item.id, message: `Not opened: ${(err as Error).message}`, tone: "halt" });
    }
  }

  const list = items.data ?? [];
  const isDone = (i: Item) => i.lot?.status === "sold";
  const catalogue = list.filter((i) => !isDone(i));
  const history = list.filter((i) => i.lot && i.lot.status !== "open" && (isDone(i) || i.lot.status === "unsold")).sort((a, b) => b.lot!.atMs - a.lot!.atMs);
  const sold = list.filter(isDone);
  const raised = sold.filter((i) => i.lot?.paid).reduce((sum, i) => sum + (i.lot?.price ?? 0), 0);
  const connected = laptopConnected(live.data?.state.laptopSeenMs, now);
  const lotOpen = liveLot?.phase === "open";
  const ready = live.data ? readyTags(live.data.state) : 0;
  const known = live.data ? Object.keys(live.data.state.tags).length : 0;
  const settling = liveLot?.phase === "sold" && (liveLot.chain?.step === "hammer" || liveLot.chain?.step === "awaiting-pay");
  const blockedWhy = !connected
    ? "Connect the laptop first"
    : lotOpen
      ? `Lot ${liveLot?.id} is still open`
      : settling
        ? `Lot ${liveLot?.id} is being paid on Sepolia`
        : starting && starting.tone === "paddle"
          ? "Opening another lot"
          : null;
  const nextItem = catalogue.filter((i) => i.lot?.status !== "open").sort((a, b) => a.id - b.id)[0]; // the oldest first, as on the live screen

  return (
    <div className="pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-8">
        <div>
          <p className={label}>Admin</p>
          <h1 className="mt-1 text-3xl font-bold sm:text-4xl">Auction control</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {store === "memory" ? (
            <Pill tone="halt">
              <span title="No DATABASE_URL: everything lives in this dev server's memory and empties when it restarts.">Local memory only</span>
            </Pill>
          ) : null}
          <button onClick={() => setForm("new")} className={buttonClass("paddle", "md")}>
            <span aria-hidden>+</span> New item
          </button>
          <Link href="/live" target="baobid-live" className={buttonClass("outline", "md")}>
            Live screen ↗
          </Link>
          <button onClick={signOut} className={buttonClass("quiet", "md")}>
            Sign out
          </button>
        </div>
      </div>

      {/* the room and the numbers, one strip */}
      <Panel className="grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
        <Cell term="Laptop" title={connected ? undefined : "The laptop is off, asleep or its BaoBid service is stopped (tools/auctioneer-service.sh status)"}>
          <Dot tone={connected ? "live" : "halt"} />
          {connected ? "Connected" : "Offline"}
        </Cell>
        <Cell term="Gateway">
          <Dot tone={connected && live.data?.state.gateway.version ? "live" : "muted"} />
          {connected && live.data?.state.gateway.version ? `Firmware ${live.data.state.gateway.version}` : "Not seen"}
        </Cell>
        <Cell term="TAGs ready">
          <Dot tone={!connected ? "muted" : ready ? "live" : "paddle"} />
          {connected ? `${ready} of ${known}` : "—"}
        </Cell>
        <Cell term="In the catalogue" big>
          {items.data ? catalogue.length : "–"}
        </Cell>
        <Cell term="Lots sold" big>
          {items.data ? sold.length : "–"}
        </Cell>
        <Cell term="Paid to the seller" big>
          {items.data ? (
            <>
              {unitsToEth(raised)}
              <span className="font-sans text-sm font-semibold text-ink-3">ETH</span>
            </>
          ) : (
            "–"
          )}
        </Cell>
      </Panel>

      {live.data && !connected ? <OfflineHelp /> : null}

      {liveLot ? (
        <NowLive
          lot={liveLot}
          now={now}
          items={list}
          next={nextItem}
          blockedWhy={blockedWhy}
          starting={starting && (!nextItem || starting.itemId === nextItem.id) ? starting : null}
          onStartNext={() => nextItem && start(nextItem)}
          onNew={() => setForm("new")}
        />
      ) : null}

      {/* the catalogue: what is still to sell */}
      <Panel className="mt-6 overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
          <h2 className="text-xl font-bold">Catalogue</h2>
          <span className="tabular text-sm text-ink-3">
            {catalogue.length} {catalogue.length === 1 ? "item" : "items"} to sell
          </span>
        </div>
        {items.isPending ? (
          <div className="flex flex-col gap-2 p-5">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : items.isError ? (
          <p className="p-6 text-ink-2">Could not load the catalogue. {(items.error as Error).message}</p>
        ) : catalogue.length === 0 ? (
          <div className="flex items-center justify-between gap-4 px-6 py-6">
            <p className="text-lg text-ink-2">{list.length ? "Everything listed has been sold." : "Nothing listed yet."} Add the next item to put it under the hammer.</p>
            <button onClick={() => setForm("new")} className={buttonClass("paddle", "md")}>
              + New item
            </button>
          </div>
        ) : (
          <ul className="grid grid-cols-1 lg:grid-cols-2">
            {catalogue.map((item) => (
              <CatalogueRow
                key={item.id}
                item={item}
                editing={form !== "new" && form?.id === item.id}
                blockedWhy={blockedWhy}
                starting={starting?.itemId === item.id ? starting : null}
                onStart={() => start(item)}
                onEdit={() => setForm(item)}
                onDelete={() => remove(item)}
              />
            ))}
            {catalogue.length % 2 === 1 ? (
              <li className="hidden items-center justify-center border-b border-line lg:flex">
                <button onClick={() => setForm("new")} className="flex size-full items-center justify-center gap-2 text-ink-3 transition-colors hover:bg-surface-2/50 hover:text-ink">
                  <span className="text-2xl leading-none" aria-hidden>
                    +
                  </span>
                  <span className="font-semibold">Add another item</span>
                </button>
              </li>
            ) : null}
          </ul>
        )}
      </Panel>

      {/* what has gone under the hammer */}
      <section className="mt-8">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-bold">Auction history</h2>
          <span className="tabular text-sm text-ink-3">
            {sold.length} sold · {unitsToEth(raised)} ETH paid
          </span>
        </div>
        {history.length === 0 ? (
          <Panel className="px-6 py-6 text-ink-2">Sold lots appear here with their hammer price, the winning TAG and the payment.</Panel>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {history.map((item) => (
              <HistoryCard key={item.id} item={item} onDelete={() => remove(item)} onRelist={() => relist(item)} />
            ))}
          </ul>
        )}
      </section>

      <Drawer open={form !== null} onClose={() => setForm(null)} title={form === "new" ? "New item" : "Edit item"}>
        {form !== null ? (
          <ItemForm
            key={form === "new" ? "new" : form.id}
            editing={form === "new" ? null : form}
            canStart={!blockedWhy}
            onDone={(saved, startNow) => {
              setForm(null);
              if (saved && startNow) start(saved);
            }}
          />
        ) : null}
      </Drawer>
    </div>
  );
}

function Cell({ term, big, title, children }: { term: string; big?: boolean; title?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 px-5 py-4" title={title}>
      <div className={label}>{term}</div>
      <div className={`mt-1.5 flex items-baseline gap-2 truncate ${big ? "font-narrow tabular text-3xl font-extrabold leading-none" : "items-center text-base font-semibold"}`}>
        {children}
      </div>
    </div>
  );
}

/**
 * Shown only while the laptop is offline: how to bring it back, and how to set up a new
 * auctioneer's Mac. The site reaches the gateway only through that laptop's BaoBid service
 * (tools/auctioneer-service.sh). Nothing here is secret: the operator key is only named, never shown.
 */
function OfflineHelp() {
  return (
    <Panel className="mt-4 border-halt/40 px-6 py-5" aria-labelledby="offline-help">
      <div>
        <div className="min-w-0">
          <h2 id="offline-help" className="flex items-center gap-2.5 text-lg font-bold">
            <Dot tone="halt" />
            The auctioneer&apos;s laptop is offline
          </h2>
          <p className="mt-1 text-ink-2">
            Wake the laptop the gateway is plugged into, and slide the gateway ON. Its BaoBid service reconnects within a few
            seconds, and this card goes away.
          </p>
          <p className="mt-4 text-sm font-semibold text-ink">Still offline? On that laptop, in the BaoBid folder:</p>
          <Command text="tools/auctioneer-service.sh status" />
          <Command text="tools/auctioneer-service.sh restart" />
          <details className="group mt-4">
            <summary className="cursor-pointer select-none text-sm font-semibold text-ink-2 hover:text-ink">
              First time on this laptop? One-time setup (macOS)
            </summary>
            <ol className="mt-3 flex list-decimal flex-col gap-3 pl-5 text-sm text-ink-2 marker:text-ink-3">
              <li>
                Get the code and the laptop tools (Python 3.10 or newer):
                <Command text={`git clone ${config.repo}.git ~/BaoBid && cd ~/BaoBid`} />
                <Command text="python3 -m venv tools/.venv && tools/.venv/bin/pip install -r tools/requirements.txt" />
              </li>
              <li>
                Copy the contract operator&apos;s key file from the current auctioneer&apos;s laptop to{" "}
                <code className="font-mono text-ink">~/.baobid/deployer.json</code> on this one. Move it privately (a USB stick or
                AirDrop), never by chat or email: this site only accepts the laptop that signs with that key.
              </li>
              <li>
                Install the service. It then starts at every login and finds the gateway whenever it is plugged in:
                <Command text="tools/auctioneer-service.sh install" />
              </li>
            </ol>
          </details>
        </div>
      </div>
    </Panel>
  );
}

/** One shell command, with a button that copies it. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* no clipboard (an insecure page or a refused permission): the command can still be selected by hand */
    }
  }
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-surface-2/60 py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[0.8125rem] text-ink">{text}</code>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold text-ink-2 hover:bg-surface hover:text-ink"
        aria-label={`Copy: ${text}`}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Dot({ tone }: { tone: "live" | "paddle" | "halt" | "muted" }) {
  const c = { live: "bg-live", paddle: "bg-paddle", halt: "bg-halt", muted: "bg-line-strong" }[tone];
  return <span className={`size-2.5 shrink-0 self-center rounded-full ${c}`} aria-hidden />;
}

function Thumb({ item, className }: { item: Item; className: string }) {
  const photo = imageUrl(item);
  return (
    <div className={`shrink-0 overflow-hidden rounded-lg bg-surface-2 ring-1 ring-inset ring-line ${className}`}>
      {photo ? <img src={photo} alt="" className="size-full object-cover" /> : null}
    </div>
  );
}

function NowLive({
  lot,
  now,
  items,
  next,
  blockedWhy,
  starting,
  onStartNext,
  onNew,
}: {
  lot: LiveLot;
  now: number | null;
  items: Item[];
  next: Item | undefined;
  blockedWhy: string | null;
  starting: Starting | null;
  onStartNext: () => void;
  onNew: () => void;
}) {
  const open = lot.phase === "open";
  const item = lot.itemId ? items.find((i) => i.id === lot.itemId) : undefined;
  const state = open
    ? lot.leader
      ? `TAG ${lot.leader} leads`
      : "No bids yet"
    : lot.phase === "sold"
      ? `Sold to TAG ${lot.winner?.tag}${lot.chain?.step === "paid" ? ", paid" : lot.chain?.step === "awaiting-pay" ? `, waiting for TAG ${lot.chain.payingTag} to pay` : ""}`
      : lot.phase === "unsold"
        ? "Closed without bids"
        : "Called off";
  return (
    <Panel className={`mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 ${open ? "border-halt/60" : ""}`}>
      {item ? <Thumb item={item} className="size-14" /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`rounded px-1.5 py-0.5 text-[0.6875rem] font-bold uppercase tracking-[0.12em] ${open ? "bg-halt text-white" : "bg-surface-2 text-ink-2"}`}>
            {open ? "Live" : lot.phase === "sold" ? "Sold" : "Closed"}
          </span>
          <span className={label}>Lot {lot.id}</span>
        </div>
        <div className="mt-1 truncate text-lg font-semibold">
          {lot.title} <span className="font-normal text-ink-2">· {state} · {lot.accepted} bids</span>
        </div>
      </div>
      <div className="text-right">
        <div className={label}>{open ? "Price" : "Final"}</div>
        <div className="font-narrow tabular text-3xl font-extrabold text-paddle">{lot.price.toLocaleString("en-US")}</div>
      </div>
      {open ? (
        <div className="text-right">
          <div className={label}>Left</div>
          <div className="font-narrow tabular w-16 text-3xl font-extrabold">{now === null ? "" : clock(lot.endsMs - now)}</div>
        </div>
      ) : null}
      <Link href="/live" target="baobid-live" className={buttonClass("outline", "sm")}>
        Watch ↗
      </Link>
      {open ? null : (
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <div className="min-w-0 text-sm text-ink-2" role="status">
            {starting ? (
              <span className={starting.tone === "halt" ? "text-halt" : starting.tone === "live" ? "text-live" : ""}>{starting.message}</span>
            ) : blockedWhy ? (
              `${blockedWhy}. The next lot can start once it is done.`
            ) : next ? (
              <>
                Up next: <b className="font-semibold text-ink">{next.title}</b> · opens at {next.startPrice.toLocaleString("en-US")}, {formatDuration(next.seconds)}
              </>
            ) : (
              "The catalogue is empty: add the next item to keep the auction going."
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={onNew} className={buttonClass(next ? "outline" : "paddle", "md")}>
              + New item
            </button>
            {next ? (
              <button onClick={onStartNext} disabled={!!blockedWhy} title={blockedWhy ?? `Open "${next.title}" as the next lot`} className={buttonClass("paddle", "md")}>
                Start next lot
              </button>
            ) : null}
          </div>
        </div>
      )}
    </Panel>
  );
}

function CatalogueRow({
  item,
  editing,
  blockedWhy,
  starting,
  onStart,
  onEdit,
  onDelete,
}: {
  item: Item;
  editing: boolean;
  blockedWhy: string | null;
  starting: Starting | null;
  onStart: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const live = item.lot?.status === "open";
  const again = item.lot && (item.lot.status === "unsold" || item.lot.status === "cancelled");
  return (
    <li className={`flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-4 sm:px-6 lg:odd:border-r ${editing ? "bg-paddle-soft/60" : ""}`}>
      <Thumb item={item} className="size-16 sm:size-20" />
      <div className="min-w-0 flex-1 basis-48">
        <div className="truncate text-lg font-semibold leading-snug">{item.title}</div>
        <div className="tabular mt-0.5 flex flex-wrap gap-x-4 text-sm text-ink-2">
          <span>
            Opens at <b className="font-semibold text-ink">{item.startPrice.toLocaleString("en-US")}</b>
            <span className="text-ink-3"> ({unitsToEth(item.startPrice)} ETH)</span>
          </span>
          <span>
            Step <b className="font-semibold text-ink">{item.step.toLocaleString("en-US")}</b>
          </span>
          <span>
            <b className="font-semibold text-ink">{formatDuration(item.seconds)}</b> on the clock
          </span>
        </div>
        {starting ? (
          <div className={`mt-1 text-sm font-medium ${starting.tone === "halt" ? "text-halt" : starting.tone === "live" ? "text-live" : "text-ink-2"}`} role="status">
            {starting.message}
          </div>
        ) : again ? (
          <div className="mt-1 text-sm text-ink-3">Lot {item.lot!.id} {item.lot!.status === "unsold" ? "had no bids" : "was called off"}: ready again</div>
        ) : null}
      </div>
      {/* on a narrow screen the actions take their own line, under the title */}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {live ? (
          <Pill tone="halt">Live · lot {item.lot!.id}</Pill>
        ) : (
          <button
            onClick={onStart}
            disabled={!!blockedWhy}
            title={blockedWhy ?? "Open this item as the next lot on the gateway"}
            className={buttonClass("paddle", "md")}
          >
            Start lot
          </button>
        )}
        <div className="flex">
          <IconButton label={`Edit ${item.title}`} onClick={onEdit}>
            <path d="M4 13.5V16h2.5L15 7.5 12.5 5 4 13.5ZM11.5 6l2.5 2.5" />
          </IconButton>
          <IconButton label={`Delete ${item.title}`} onClick={onDelete} danger>
            <path d="M5 6h10M8 6V4.5h4V6M6.5 6l.6 9.5h5.8l.6-9.5" />
          </IconButton>
        </div>
      </div>
    </li>
  );
}

const dayTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function HistoryCard({ item, onDelete, onRelist }: { item: Item; onDelete: () => void; onRelist: () => void }) {
  const lot = item.lot!;
  const sold = lot.status === "sold";
  const photo = imageUrl(item);
  return (
    <li className="group overflow-hidden rounded-xl border border-line bg-surface">
      <div className="relative aspect-[3/2] bg-surface-2">
        {photo ? <img src={photo} alt="" className="absolute inset-0 size-full object-cover" /> : null}
        <span className="absolute left-3 top-3 rounded bg-black/65 px-2 py-0.5 text-xs font-semibold text-white">Lot {lot.id}</span>
        <div className="absolute right-2 top-2 rounded-md bg-surface/90 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <IconButton label={`Delete ${item.title}`} onClick={onDelete} danger>
            <path d="M5 6h10M8 6V4.5h4V6M6.5 6l.6 9.5h5.8l.6-9.5" />
          </IconButton>
        </div>
      </div>
      <div className="p-4">
        <div className="line-clamp-2 min-h-[2.75rem] font-semibold leading-snug">{item.title}</div>
        <div className="mt-0.5 text-sm text-ink-3">{dayTime.format(lot.atMs)}</div>
        <div className="mt-3 flex items-end justify-between gap-3 border-t border-line pt-3">
          {sold ? (
            <>
              <div>
                <div className={label}>Hammer</div>
                <div className="font-narrow tabular text-3xl font-extrabold leading-none">{(lot.price ?? 0).toLocaleString("en-US")}</div>
              </div>
              <div className="text-right text-sm">
                <div className="font-semibold">TAG {lot.tag}</div>
                {lot.payUrl ? (
                  <a href={lot.payUrl} target="_blank" rel="noreferrer" className="font-semibold text-live hover:underline" title="The payment on Etherscan">
                    Paid ↗
                  </a>
                ) : lot.paid ? (
                  <span className="font-semibold text-live">Paid</span>
                ) : (
                  <span className="text-paddle">Awaiting payment</span>
                )}
              </div>
            </>
          ) : (
            <span className="text-sm text-ink-3">Closed with no bids</span>
          )}
        </div>
        <button onClick={onRelist} className={buttonClass("outline", "sm", "mt-3 w-full")} title="Put a copy back in the catalogue to auction it again">
          Auction again
        </button>
      </div>
    </li>
  );
}

function IconButton({ label: name, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      title={name}
      className={`grid size-9 place-items-center rounded-md text-ink-3 transition-colors hover:bg-surface-2 ${danger ? "hover:text-halt" : "hover:text-ink"}`}
    >
      <svg viewBox="0 0 20 20" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}

/**
 * A panel that slides in from the right, over the whole page. Escape or a click outside closes it.
 *
 * It is rendered into <body>: the page's <main> is its own stacking context (`isolate`), so a panel
 * inside it could never rise above the sticky site header, whose capsule then covered its title.
 */
function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    // keep the dashboard behind from scrolling, and start the keyboard inside the panel
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);
  if (!mounted) return null;
  return createPortal(
    <div className={`fixed inset-0 z-50 ${open ? "" : "pointer-events-none"}`} aria-hidden={!open} inert={!open}>
      <div className={`absolute inset-0 bg-black/45 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
      <aside
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`absolute inset-y-0 right-0 flex w-full max-w-[27rem] flex-col border-l border-line bg-surface shadow-lift outline-none transition-transform duration-300 ease-out ${open ? "translate-x-0" : "translate-x-full"}`}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-lg font-bold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <path d="M5 5l10 10M15 5 5 15" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ form */

const BLANK = { title: "", description: "", startPrice: "1000", step: "100", minutes: "1", secs: "0" };

/** A photo shrunk in the browser to at most 1200 px and well under the server's limit. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  for (const [edge, quality] of [
    [1200, 0.85],
    [1000, 0.78],
    [800, 0.72],
    [600, 0.65],
  ] as const) {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bitmap.width * scale);
    c.height = Math.round(bitmap.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff"; // a cut-out PNG keeps a white backdrop instead of turning black
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", quality);
    if (url.length < IMAGE_MAX_CHARS * 0.9) return url;
  }
  throw new Error("That photo is too large, even shrunk. Try another one.");
}

function ItemForm({ editing, canStart, onDone }: { editing: Item | null; canStart: boolean; onDone: (saved?: Item, startNow?: boolean) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState(() =>
    editing
      ? {
          title: editing.title,
          description: editing.description,
          startPrice: String(editing.startPrice),
          step: String(editing.step),
          minutes: String(Math.floor(editing.seconds / 60)),
          secs: String(editing.seconds % 60),
        }
      : BLANK,
  );
  /** undefined = unchanged, null = remove, string = new photo */
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof BLANK) => (e: { target: { value: string } }) => setF((old) => ({ ...old, [k]: e.target.value }));

  const startPrice = Number(f.startPrice);
  const step = Number(f.step);
  const seconds = Number(f.minutes || 0) * 60 + Number(f.secs || 0);
  const shown = photo === undefined ? (editing ? imageUrl(editing) : null) : photo;

  async function pick(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose a photo (JPEG, PNG, WebP or HEIC).");
    setError(null);
    try {
      setPhoto(await shrink(file));
    } catch (err) {
      setError((err as Error).message || "Could not read that photo.");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const startNow = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "start";
    const checked = checkItem({ title: f.title, description: f.description, startPrice, step, seconds });
    if ("error" in checked) return setError(checked.error);
    setBusy(true);
    setError(null);
    try {
      const body = JSON.stringify(checked.item satisfies ItemInput);
      const saved = editing
        ? await api<Item>(`/api/admin/items/${editing.id}`, { method: "PUT", body })
        : await api<Item>("/api/admin/items", { method: "POST", body });
      if (photo) await api(`/api/admin/items/${saved.id}/image`, { method: "PUT", body: JSON.stringify({ dataUrl: photo }) });
      else if (photo === null && editing?.image) await api(`/api/admin/items/${saved.id}/image`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["admin", "items"] });
      onDone(saved, startNow);
    } catch (err) {
      setError((err as Error).message);
      if ((err as ApiError).status === 401) await qc.invalidateQueries({ queryKey: ["admin", "session"] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {/* photo */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files[0]);
        }}
        className={`relative h-44 overflow-hidden rounded-xl border-2 border-dashed transition-colors ${dragging ? "border-paddle bg-paddle-soft" : "border-line-strong bg-surface-2/60"}`}
      >
        {shown ? (
          <>
            <img src={shown} alt="" className="size-full object-cover" />
            <div className="absolute bottom-2 right-2 flex gap-1.5">
              <button type="button" onClick={() => fileInput.current?.click()} className={buttonClass("outline", "sm", "bg-surface/90 backdrop-blur")}>
                Change
              </button>
              <button type="button" onClick={() => setPhoto(null)} className={buttonClass("outline", "sm", "bg-surface/90 text-halt backdrop-blur")}>
                Remove
              </button>
            </div>
          </>
        ) : (
          <button type="button" onClick={() => fileInput.current?.click()} className="flex size-full flex-col items-center justify-center gap-1.5 text-center">
            <svg viewBox="0 0 24 24" className="size-7 text-ink-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <rect x="3" y="5" width="18" height="14" rx="2.5" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="m21 16-5-5-8 8" />
            </svg>
            <span className="text-sm font-semibold">Drop a photo or click to choose</span>
            <span className="text-xs text-ink-3">Shrunk on this computer before saving</span>
          </button>
        )}
        <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      </div>

      <Field
        label="Title"
        note={
          <span className="flex justify-between gap-3">
            <span>Shown on every TAG and the gateway.</span>
            <span className={`tabular ${f.title.length >= TITLE_MAX ? "text-paddle" : ""}`}>
              {f.title.length}/{TITLE_MAX}
            </span>
          </span>
        }
      >
        <input value={f.title} onChange={set("title")} maxLength={TITLE_MAX} placeholder="Vintage camera" autoFocus className={`${inputClass} h-10 font-semibold`} />
      </Field>

      <Field label="Description" note="Optional. Shown on the live screen.">
        <textarea value={f.description} onChange={set("description")} maxLength={DESCRIPTION_MAX} rows={2} className={`${inputClass} resize-y py-2`} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Opening price" note={Number.isFinite(startPrice) ? `${unitsToEth(startPrice)} ETH` : " "}>
          <UnitsInput value={f.startPrice} onChange={set("startPrice")} />
        </Field>
        <Field label="Bid step" note={Number.isFinite(step) ? `${unitsToEth(step)} ETH` : " "}>
          <UnitsInput value={f.step} onChange={set("step")} />
        </Field>
      </div>
      {startPrice + step > TAG_BID_CAP ? (
        <p className="-mt-1 rounded-lg bg-paddle-soft px-3 py-2 text-sm">
          The first bid would be {(startPrice + step).toLocaleString("en-US")} units. A TAG never bids more than {TAG_BID_CAP.toLocaleString("en-US")} units (
          {unitsToEth(TAG_BID_CAP)} ETH) at once, so nobody could bid.
        </p>
      ) : null}

      <fieldset>
        <legend className="text-sm font-medium text-ink-2">Open for</legend>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Suffixed suffix="min">
            <input inputMode="numeric" value={f.minutes} onChange={set("minutes")} aria-label="Minutes" className={`${inputClass} tabular mt-0 h-10 pr-11`} />
          </Suffixed>
          <Suffixed suffix="sec">
            <input inputMode="numeric" value={f.secs} onChange={set("secs")} aria-label="Seconds" className={`${inputClass} tabular mt-0 h-10 pr-11`} />
          </Suffixed>
          {[30, 60, 120, 300].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setF((o) => ({ ...o, minutes: String(Math.floor(s / 60)), secs: String(s % 60) }))}
              aria-pressed={seconds === s}
              className="tabular h-10 shrink-0 rounded-lg border border-line-strong px-2 text-xs font-semibold text-ink-2 aria-pressed:border-paddle aria-pressed:bg-paddle-soft aria-pressed:text-ink"
            >
              {s < 60 ? `${s}s` : `${s / 60}m`}
            </button>
          ))}
        </div>
      </fieldset>

      <div>
        <span className="text-sm font-medium text-ink-2">On the TAG screen</span>
        <div className="mt-1 rounded-xl border border-line bg-[#0b0f16] p-2.5">
          <TagScreen
            lot={null}
            title={f.title || "Your title here"}
            price={Number.isFinite(startPrice) ? startPrice : 0}
            step={Number.isFinite(step) ? step : 0}
            left={Number.isFinite(seconds) ? formatDuration(seconds) : ""}
          />
        </div>
      </div>

      {error ? <p className="text-sm text-halt">{error}</p> : null}
      <div className="sticky bottom-0 -mx-5 grid grid-cols-2 gap-2 border-t border-line bg-surface px-5 py-3">
        {editing ? null : (
          <button type="submit" value="start" disabled={busy || !canStart} title={canStart ? "Add it and open it as the next lot" : "A lot is open or being paid"} className={buttonClass("paddle", "md", "min-w-0")}>
            {busy ? "Saving…" : "Add and start lot"}
          </button>
        )}
        <button type="submit" value="save" disabled={busy} className={buttonClass(editing ? "paddle" : "outline", "md", "min-w-0")}>
          {busy ? "Saving…" : editing ? "Save changes" : "Add to catalogue"}
        </button>
        {editing ? (
          <button type="button" onClick={() => onDone()} className={buttonClass("outline", "md", "min-w-0")}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

function Field({ label: name, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-ink-2">{name}</span>
      {children}
      {note ? <span className="mt-1 block text-xs text-ink-3">{note}</span> : null}
    </label>
  );
}

function Suffixed({ suffix, children }: { suffix: string; children: ReactNode }) {
  return (
    <label className="relative block min-w-[5.5rem] flex-1">
      {children}
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-3">{suffix}</span>
    </label>
  );
}

function UnitsInput({ value, onChange }: { value: string; onChange: (e: { target: { value: string } }) => void }) {
  return (
    <span className="relative block">
      <input
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange({ target: { value: e.target.value.replace(/[^\d]/g, "") } })}
        className={`${inputClass} tabular h-10 pr-12 font-semibold`}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 mt-[2px] -translate-y-1/2 text-xs text-ink-3">units</span>
    </span>
  );
}
