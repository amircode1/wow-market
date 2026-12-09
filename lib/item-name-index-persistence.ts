import { promises as fs } from 'fs';
import path from 'path';
import type { CatalogEntry } from './item-name-index';

/**
 * Durable snapshot for the learned item-name index.
 *
 * The in-memory index is rebuilt from scratch whenever the server restarts,
 * which means prefix search degrades to whole-word search until a user happens
 * to type a full name again. Persisting the learned names keeps that warm.
 *
 * **Deployment caveat:** this writes to the local filesystem, which is only
 * durable on a long-lived Node host. On serverless (this project targets
 * Netlify) the write is at best ephemeral and at worst a read-only volume, so
 * every filesystem operation is wrapped and failures are ignored — the index
 * simply stays in-memory, which is the previous behaviour. Callers must never
 * treat persistence as required.
 */

const SNAPSHOT_VERSION = 1;
const MAX_PERSISTED_ENTRIES = 20_000;
const WRITE_DEBOUNCE_MS = 5_000;

interface Snapshot {
  version: number;
  savedAt: number;
  entries: CatalogEntry[];
}

let snapshotPath: string | null | undefined;
let pendingWrite: ReturnType<typeof setTimeout> | null = null;
let lastWrittenAt = 0;

function resolveSnapshotPath(): string | null {
  if (snapshotPath !== undefined) return snapshotPath;
  try {
    // `data/` survives `next build`; see item-meta-persistence.ts.
    const dir = process.env.WOW_MARKET_CACHE_DIR || path.join(process.cwd(), 'data', 'item-name-index');
    fs.mkdir(dir, { recursive: true }).catch(() => undefined);
    snapshotPath = path.join(dir, 'names.json');
  } catch {
    snapshotPath = null;
  }
  return snapshotPath;
}

function resolveSeedPath(): string | null {
  try {
    return path.join(process.cwd(), 'data', 'item-name-seed.json');
  } catch {
    return null;
  }
}

async function readSnapshotFile(file: string | null): Promise<CatalogEntry[]> {
  if (!file) return [];
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as Snapshot;
    if (parsed?.version !== SNAPSHOT_VERSION || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter(
      (entry): entry is CatalogEntry =>
        Boolean(entry) && Number.isInteger(entry.id) && typeof entry.name === 'string' && typeof entry.normalized === 'string'
    );
  } catch {
    return [];
  }
}

/** Loads previously learned names. Never throws; a corrupt file is discarded. */
export async function loadNameSnapshot(): Promise<CatalogEntry[]> {
  const [writable, seed] = await Promise.all([
    readSnapshotFile(resolveSnapshotPath()),
    readSnapshotFile(resolveSeedPath()),
  ]);
  if (seed.length === 0) return writable;
  if (writable.length === 0) return seed;

  const byId = new Map<number, CatalogEntry>();
  for (const entry of seed) byId.set(entry.id, entry);
  for (const entry of writable) byId.set(entry.id, entry);
  return [...byId.values()];
}

/**
 * Schedules a debounced write. Debouncing matters because `learn()` is called
 * on every search response, and each snapshot can be a few thousand names.
 */
export function scheduleSnapshot(entries: () => CatalogEntry[]): void {
  const file = resolveSnapshotPath();
  if (!file) return;

  if (pendingWrite) return;
  pendingWrite = setTimeout(() => {
    pendingWrite = null;
    const now = Date.now();
    // Never write more often than the debounce interval.
    if (now - lastWrittenAt < WRITE_DEBOUNCE_MS) return;

    const payload: Snapshot = {
      version: SNAPSHOT_VERSION,
      savedAt: now,
      entries: entries().slice(-MAX_PERSISTED_ENTRIES),
    };

    fs.writeFile(file, JSON.stringify(payload), 'utf8')
      .then(() => {
        lastWrittenAt = Date.now();
      })
      .catch(() => {
        // Read-only volume (common on serverless) — stay in-memory.
      });
  }, WRITE_DEBOUNCE_MS);

  // Never keep the process alive just to flush the snapshot.
  if (typeof pendingWrite.unref === 'function') pendingWrite.unref();
}
