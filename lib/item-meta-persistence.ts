/**
 * Durable snapshot for the item metadata cache.
 *
 * Item metadata is static, but resolving it costs one upstream request per
 * item — and a realm's auction house lists thousands of distinct items. The
 * in-process cache therefore has to survive a restart, otherwise every deploy
 * re-fetches the whole catalogue.
 *
 * **Deployment caveat:** this writes to the local filesystem, which is only
 * durable on a long-lived Node host. On serverless the write is at best
 * ephemeral, so every filesystem operation is wrapped and failures are
 * ignored — the cache simply stays in-memory, which is the previous
 * behaviour. Callers must never treat persistence as required.
 */

import { promises as fs } from 'fs';
import path from 'path';
import type { ItemMeta } from './item-meta-cache';

const SNAPSHOT_VERSION = 1;
const MAX_PERSISTED_ENTRIES = 30_000;
const WRITE_DEBOUNCE_MS = 10_000;

interface Snapshot {
  version: number;
  savedAt: number;
  entries: ItemMeta[];
}

let snapshotPath: string | null | undefined;
let pendingWrite: ReturnType<typeof setTimeout> | null = null;

function resolveSnapshotPath(): string | null {
  if (snapshotPath !== undefined) return snapshotPath;
  try {
    // `data/` survives `next build` (which wipes `.next/cache`) and is the
    // directory that gets committed/mounted, so the snapshot actually
    // persists across deploys on a long-lived host. On serverless the
    // write is still best-effort and the committed seed (below) covers
    // the cold start.
    const dir =
      process.env.WOW_MARKET_CACHE_DIR ||
      path.join(process.cwd(), 'data', 'item-meta');
    fs.mkdir(dir, { recursive: true }).catch(() => undefined);
    snapshotPath = path.join(dir, 'items.json');
  } catch {
    snapshotPath = null;
  }
  return snapshotPath;
}

/**
 * The committed seed snapshot shipped in the repository.
 *
 * On serverless the writable snapshot above is ephemeral, so a cold
 * instance would otherwise start with no item names at all — which is
 * exactly the "Item #117 / Unknown" bug on the deployed site. The seed is
 * read-only reference data: it is loaded when no writable snapshot exists
 * (or merged under it), so names are present on the very first request.
 */
function resolveSeedPath(): string | null {
  try {
    return path.join(process.cwd(), 'data', 'item-meta-seed.json');
  } catch {
    return null;
  }
}

async function readSnapshotFile(file: string | null): Promise<ItemMeta[]> {
  if (!file) return [];
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as Snapshot;
    if (parsed?.version !== SNAPSHOT_VERSION || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter(
      (entry): entry is ItemMeta =>
        Boolean(entry) &&
        Number.isInteger(entry.id) &&
        typeof entry.name === 'string' &&
        entry.name.length > 0
    );
  } catch {
    return [];
  }
}

/**
 * Loads previously resolved metadata. Never throws; a corrupt file is discarded.
 *
 * The writable snapshot wins; the committed seed fills in anything it does
 * not have (on serverless the writable snapshot is usually empty, so the
 * seed is what actually provides the names).
 */
export async function loadMetaSnapshot(): Promise<ItemMeta[]> {
  const [writable, seed] = await Promise.all([
    readSnapshotFile(resolveSnapshotPath()),
    readSnapshotFile(resolveSeedPath()),
  ]);
  if (seed.length === 0) return writable;
  if (writable.length === 0) return seed;

  const byId = new Map<number, ItemMeta>();
  for (const entry of seed) byId.set(entry.id, entry);
  for (const entry of writable) byId.set(entry.id, entry);
  return [...byId.values()];
}

/** Schedules a debounced write of the metadata snapshot. */
export function scheduleMetaSnapshot(entries: () => ItemMeta[]): void {
  if (pendingWrite) return;

  pendingWrite = setTimeout(() => {
    pendingWrite = null;
    void writeMetaSnapshot(entries());
  }, WRITE_DEBOUNCE_MS);

  // Do not keep the process alive for the snapshot.
  if (typeof pendingWrite === 'object' && 'unref' in pendingWrite) {
    (pendingWrite as unknown as { unref: () => void }).unref();
  }
}

/** Writes the metadata snapshot. Never throws. */
export async function writeMetaSnapshot(entries: ItemMeta[]): Promise<void> {
  const file = resolveSnapshotPath();
  if (!file) return;

  try {
    const payload: Snapshot = {
      version: SNAPSHOT_VERSION,
      savedAt: Date.now(),
      entries: entries.slice(0, MAX_PERSISTED_ENTRIES),
    };
    await fs.writeFile(file, JSON.stringify(payload), 'utf8');
  } catch {
    // Persistence is best-effort; the in-memory cache still works.
  }
}
