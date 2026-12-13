/*
 * Items the auctioneer lists from the admin dashboard, before they go
 * under the hammer. The gateway's open command takes a starting price, a
 * bid step and a duration, all in auction units (1 unit = 10^12 wei), and
 * a title of up to 42 printable ASCII characters, which is all a TAG's two
 * title rows can show. These limits match gateway/baobid_gateway/auction.h.
 */

export const TITLE_MAX = 42;
export const DESCRIPTION_MAX = 600;
/** Largest price or step the gateway and the TAG accept, in units. */
export const PRICE_MAX = 1_000_000_000;
export const SECONDS_MIN = 5;
export const SECONDS_MAX = 86_400;
/** A claimed TAG may bid at most this much per bid (the firmware's cap): 0.05 ETH. */
export const TAG_BID_CAP = 50_000;

export type Item = {
  id: number;
  title: string;
  description: string;
  /** Starting price, in auction units. */
  startPrice: number;
  /** Smallest raise, in auction units. */
  step: number;
  /** How long the lot stays open, in seconds. */
  seconds: number;
  createdMs: number;
  updatedMs: number;
  /** Set when a photo was added; v changes with each new photo, so browsers fetch the new one. */
  image?: { v: number };
  /** The lot it went under the hammer as, once opened on the gateway. */
  lot?: ItemLot;
};

export type ItemLot = {
  id: number;
  status: "open" | "sold" | "unsold" | "cancelled";
  /** Sold: the winning TAG and price. */
  tag?: number;
  price?: number;
  paid?: boolean;
  payUrl?: string;
  atMs: number;
};

/** A request from the dashboard to open an item as a lot, waiting for the laptop. */
export type OpenRequest = {
  id: number;
  itemId: number;
  title: string;
  startPrice: number;
  step: number;
  seconds: number;
  status: "waiting" | "sent" | "open" | "failed";
  lot?: number;
  detail?: string;
  createdMs: number;
  updatedMs: number;
};
/** How long a request may wait for the laptop to pick it up. */
export const OPEN_TTL_MS = 60_000;

export const imageUrl = (item: Pick<Item, "id" | "image">) => (item.image ? `/api/items/${item.id}/image?v=${item.image.v}` : null);
/** Photos are resized in the browser before upload; this is the most the server takes (as a data URL). */
export const IMAGE_MAX_CHARS = 700_000;

export type ItemInput = Pick<Item, "title" | "description" | "startPrice" | "step" | "seconds">;

const PRINTABLE = /^[\x20-\x7e]*$/;

/** The input cleaned up, or what is wrong with it. Used by the form and checked again by the server. */
export function checkItem(raw: Partial<Record<keyof ItemInput, unknown>>): { item: ItemInput } | { error: string } {
  const title = typeof raw.title === "string" ? raw.title.trim().replace(/\s+/g, " ") : "";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const startPrice = Number(raw.startPrice);
  const step = Number(raw.step);
  const seconds = Number(raw.seconds);
  if (!title) return { error: "Give the item a title." };
  if (title.length > TITLE_MAX) return { error: `The title can have at most ${TITLE_MAX} characters, which is what fits on a TAG's screen.` };
  if (!PRINTABLE.test(title)) return { error: "The TAG screen shows only plain letters, digits and punctuation: no accents or emoji in the title." };
  if (description.length > DESCRIPTION_MAX) return { error: `Keep the description under ${DESCRIPTION_MAX} characters.` };
  if (!Number.isInteger(startPrice) || startPrice < 0 || startPrice > PRICE_MAX) return { error: "The starting price must be a whole number of units." };
  if (!Number.isInteger(step) || step < 1 || step > PRICE_MAX) return { error: "The bid step must be a whole number of units, at least 1." };
  if (startPrice > PRICE_MAX - step) return { error: "The starting price and step are too large for the gateway." };
  if (!Number.isInteger(seconds) || seconds < SECONDS_MIN || seconds > SECONDS_MAX) {
    return { error: `The duration must be between ${SECONDS_MIN} seconds and 24 hours.` };
  }
  return { item: { title, description, startPrice, step, seconds } };
}

/** 90 → "1:30", 3600 → "1:00:00" */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
