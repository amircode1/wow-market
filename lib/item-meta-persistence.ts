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
    const dir =
      process.env.WOW_MARKET_CACHE_DIR ||
      path.join(process.cwd(), '.next', 'cache', 'item-meta');
    fs.mkdir(dir, { recursive: true }).catch(() => undefined);
    snapshotPath = path.join(dir, 'items.json');
  } catch {
    snapshotPath = null;
  }
  return snapshotPath;
}

/** Loads previously resolved metadata. Never throws; a corrupt file is discarded. */
export async function loadMetaSnapshot(): Promise<ItemMeta[]> {
  const file = resolveSnapshotPath();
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
