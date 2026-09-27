/**
 * Learned item-name index.
 *
 * The Blizzard `/search/item` endpoint's `name.en_US` filter only matches
 * *complete words* — `Boulder` returns 21 results while `Bould` and
 * `Boulderfi` both return zero. That makes as-you-type prefix matching
 * impossible through the API alone, and it also means a user who types
 * "obsid" gets nothing at all while "obsidium" returns 27.
 *
 * This index is a side-effect of the searches we already perform: every name we
 * see upstream is remembered, so subsequent *partial* queries can be answered
 * locally with zero upstream calls. It is a cache, not a source of truth — a
 * cold index simply falls back to the upstream whole-word search, so results
 * degrade gracefully instead of breaking.
 *
 * Names are also snapshotted to disk (best-effort) so the index survives a
 * restart on a long-lived Node host; see `item-name-index-persistence.ts`.
 */
import { loadNameSnapshot, scheduleSnapshot } from './item-name-index-persistence';

export interface CatalogEntry {
  id: number;
  name: string;
  /** Lowercased, punctuation-stripped name, for prefix/substring matching. */
  normalized: string;
}

export class ItemNameIndex {
  private entries = new Map<number, CatalogEntry>();
  /** name-normalized -> ids, so prefix scans don't walk every entry. */
  private byName = new Map<string, number[]>();

  private readonly maxEntries: number;
  /** Invoked whenever new names are learned, so the host can persist them. */
  onChanged?: () => void;

  constructor(maxEntries = 20000) {
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Records items seen upstream. Duplicate names are ignored. */
  learn(items: Array<{ id: number; name: string }>): void {
    let added = false;

    for (const item of items) {
      if (!Number.isInteger(item.id) || !item.name) continue;
      if (this.entries.has(item.id)) continue;

      const normalized = item.name.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
      if (!normalized) continue;

      const entry: CatalogEntry = { id: item.id, name: item.name, normalized };
      this.entries.set(item.id, entry);

      const bucket = this.byName.get(normalized);
      if (bucket) bucket.push(item.id);
      else this.byName.set(normalized, [item.id]);

      if (this.entries.size > this.maxEntries) this.evictOldest();
      added = true;
    }

    if (added) this.onChanged?.();
  }

  /**
   * Rebuilds the index from persisted entries. Existing entries win, so this is
   * safe to call even after names have already been learned this process.
   */
  hydrate(entries: CatalogEntry[]): number {
    let restored = 0;
    for (const entry of entries) {
      if (this.entries.has(entry.id)) continue;
      if (!entry.normalized) continue;
      this.entries.set(entry.id, entry);

      const bucket = this.byName.get(entry.normalized);
      if (bucket) bucket.push(entry.id);
      else this.byName.set(entry.normalized, [entry.id]);
      restored++;
    }
    return restored;
  }

  /** Entries for persistence, in insertion order. */
  snapshot(): CatalogEntry[] {
    return [...this.entries.values()];
  }

  private evictOldest(): void {
    const oldest = this.entries.keys().next();
    if (oldest.done) return;
    const removed = this.entries.get(oldest.value);
    this.entries.delete(oldest.value);
    if (!removed) return;
    const bucket = this.byName.get(removed.normalized);
    if (!bucket) return;
    const index = bucket.indexOf(removed.id);
    if (index !== -1) bucket.splice(index, 1);
    if (bucket.length === 0) this.byName.delete(removed.normalized);
  }

  /**
   * Finds known items whose name starts with the query, ranked by how close the
   * match is: exact name, then prefix, then a word-boundary prefix, then
   * substring. Shorter names win ties so typing "obsid" surfaces
   * "Obsidium Bar" before "Obsidian Blade of Cunning".
   */
  findByPrefix(query: string, limit = 20): CatalogEntry[] {
    const needle = query.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    if (needle.length < 2) return [];

    const scored: Array<{ entry: CatalogEntry; score: number }> = [];
    // Blizzard has many distinct ids sharing one display name (variants, tokens
    // of the same spell set). Showing them repeatedly is pure noise in a
    // dropdown, so we keep only the best-scoring id per name.
    const bestByName = new Map<string, { entry: CatalogEntry; score: number }>();

    for (const entry of this.entries.values()) {
      const { normalized } = entry;
      let score: number;

      if (normalized === needle) score = 0;
      else if (normalized.startsWith(needle)) score = 1;
      else if (normalized.includes(` ${needle}`)) score = 2;
      else if (normalized.includes(needle)) score = 3;
      else continue;

      // Prefer names that are not far longer than the query.
      const lengthPenalty = Math.min(30, Math.abs(normalized.length - needle.length) / 4);
      const total = score * 100 + lengthPenalty;

      const existing = bestByName.get(normalized);
      if (!existing || total < existing.score) {
        bestByName.set(normalized, { entry, score: total });
      }
    }

    scored.push(...bestByName.values());
    scored.sort((a, b) => a.score - b.score || a.entry.name.localeCompare(b.entry.name));
    return scored.slice(0, limit).map((item) => item.entry);
  }

  /**
   * True when the query looks like an unfinished prefix, i.e. the upstream
   * whole-word search is unlikely to return anything for it.
   *
   * We use this to decide whether to lead with the local index instead of
   * spending an upstream call that we already know will come back empty.
   */
  static looksLikePrefix(query: string): boolean {
    const trimmed = query.trim();
    if (trimmed.length < 3) return false;
    // A query that already ends on a word boundary is more likely complete.
    // There's no reliable way to know, so we simply treat the last token as
    // potentially unfinished and let the index speak for itself.
    return !/\s/.test(trimmed) ? trimmed.length >= 3 : true;
  }
}

/**
 * Process-wide index. Serverless runtimes recycle instances freely, so the
 * index is intentionally best-effort — worst case it is empty and we behave
 * exactly like the old whole-word-only search.
 */
const globalForIndex = globalThis as unknown as {
  __wowItemNameIndex?: ItemNameIndex;
  __wowItemNameIndexReady?: Promise<void>;
};

function createIndex(): ItemNameIndex {
  const index = new ItemNameIndex();
  index.onChanged = () => {
    void scheduleSnapshot(() => index.snapshot());
  };
  return index;
}

export const itemNameIndex: ItemNameIndex =
  globalForIndex.__wowItemNameIndex ?? (globalForIndex.__wowItemNameIndex = createIndex());

/**
 * Restores previously learned names exactly once per process. Exposed as a
 * promise so routes can await it without blocking module evaluation, but they
 * treat failure as non-fatal.
 */
export const itemNameIndexReady: Promise<void> =
  globalForIndex.__wowItemNameIndexReady ??
  (globalForIndex.__wowItemNameIndexReady = loadNameSnapshot()
    .then((entries) => {
      if (entries.length > 0) {
        const restored = itemNameIndex.hydrate(entries);
        if (restored > 0) {
          console.log(`[item-name-index] restored ${restored} names from snapshot`);
        }
      }
    })
    .catch(() => {
      // Persistence is best-effort; the in-memory index still works.
    }));
