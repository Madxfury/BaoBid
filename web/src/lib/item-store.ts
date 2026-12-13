import { del, get, set, update } from "./kv";
import type { Item, ItemInput, ItemLot, OpenRequest } from "./items";

/*
 * The admin's item list, kept as one record in the shared key-value store:
 * a short list written by one person, so there is nothing to merge. Photos
 * are kept apart, one record each, so the list stays small. Every change
 * goes through update(), so the admin and the laptop (which records each
 * lot's result here) never overwrite each other.
 */

type Catalog = { next: number; items: Item[] };
const KEY = "baobid:items";
const imageKey = (id: number) => `baobid:item-image:${id}`;

async function load(): Promise<Catalog> {
  return (await get<Catalog>(KEY)) ?? { next: 1, items: [] };
}

/** Newest first. */
export async function listItems(): Promise<Item[]> {
  return [...(await load()).items].sort((a, b) => b.createdMs - a.createdMs);
}

export async function getItem(id: number): Promise<Item | null> {
  return (await load()).items.find((i) => i.id === id) ?? null;
}

async function patch(id: number, change: (old: Item) => Item): Promise<Item | null> {
  let item: Item | null = null;
  await update<Catalog>(KEY, (c) => {
    const old = c?.items.find((i) => i.id === id);
    if (!c || !old) {
      item = null;
      return undefined;
    }
    const changed = change(old);
    item = changed;
    return { ...c, items: c.items.map((i) => (i.id === id ? changed : i)) };
  });
  return item;
}

export async function addItem(input: ItemInput): Promise<Item> {
  let item!: Item;
  await update<Catalog>(KEY, (c) => {
    const cat = c ?? { next: 1, items: [] };
    const now = Date.now();
    item = { id: cat.next, ...input, createdMs: now, updatedMs: now };
    return { next: cat.next + 1, items: [...cat.items, item] };
  });
  return item;
}

export const updateItem = (id: number, input: ItemInput) => patch(id, (old) => ({ ...old, ...input, updatedMs: Date.now() }));

export const setItemLot = (id: number, lot: ItemLot) => patch(id, (old) => ({ ...old, lot }));

export async function deleteItem(id: number): Promise<boolean> {
  let found = false;
  await update<Catalog>(KEY, (c) => {
    found = !!c?.items.some((i) => i.id === id);
    return found && c ? { ...c, items: c.items.filter((i) => i.id !== id) } : undefined;
  });
  if (found) await del(imageKey(id));
  return found;
}

/** A photo as a data URL ("data:image/jpeg;base64,..."), or null to remove it. */
export async function setItemImage(id: number, dataUrl: string | null): Promise<Item | null> {
  if (!(await getItem(id))) return null;
  if (dataUrl) await set(imageKey(id), dataUrl);
  else await del(imageKey(id));
  return patch(id, (old) => ({ ...old, image: dataUrl ? { v: Date.now() } : undefined, updatedMs: Date.now() }));
}

export const getItemImage = (id: number) => get<string>(imageKey(id));

const OPEN_KEY = "baobid:open";
export const getOpenRequest = () => get<OpenRequest>(OPEN_KEY);
export const setOpenRequest = (r: OpenRequest) => set(OPEN_KEY, r, 10 * 60_000);
