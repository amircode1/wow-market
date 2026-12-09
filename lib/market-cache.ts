/**
 * In-process stale-while-revalidate cache for market summaries.
 *
 * The auction endpoints take 10-30s upstream. Serving that latency on every
 * request is what made the pages feel stuck on a skeleton long after the
 * shell had loaded. This cache keeps the last good summaries per market
 * (edition + region + source + realm/house) and serves them instantly;
 * the route refreshes them in the background and the next request picks
 * up the fresh data.
 *
 * On serverless the cache lives only as long as the instance, but that is
 * still enough to absorb the repeat-visit cost, and the CDN
 * `Cache-Control` headers on the routes cover the rest.
 */

import type { SummarizedMarket } from '@/lib/auction-trim';

interface Entry {
  data: SummarizedMarket;
  /** When the entry was stored. */
  storedAt: number;
  /** When it stops being served without a refresh. */
  expiresAt: number;
}

const entries = new Map<string, Entry>();

/** How long a cached market is served as-is before a refresh is triggered. */
const FRESH_MS = 5 * 60 * 1000;
/** How long a cached market may be served stale while refreshing. */
const STALE_MS = 30 * 60 * 1000;
/** Upper bound so a long-lived instance cannot grow without limit. */
const MAX_ENTRIES = 64;

export function marketCacheKey(
  edition: string,
  region: string,
  source: 'realm' | 'commodities' | 'forever',
  id?: number
): string {
  return `${edition}|${region}|${source}|${id ?? 0}`;
}

/** The cached market for a key, or null when nothing usable is stored. */
export function getCachedMarket(key: string): SummarizedMarket | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    entries.delete(key);
    return null;
  }
  return entry.data;
}

/** True when the cached entry exists but is past its fresh window. */
export function isMarketStale(key: string): boolean {
  const entry = entries.get(key);
  if (!entry) return true;
  return entry.storedAt + FRESH_MS <= Date.now();
}

/** Stores a market payload under a key, evicting the oldest entry if full. */
export function setCachedMarket(key: string, data: SummarizedMarket): void {
  if (entries.size >= MAX_ENTRIES && !entries.has(key)) {
    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  }
  const now = Date.now();
  entries.set(key, { data, storedAt: now, expiresAt: now + STALE_MS });
}

/** Drops a cached market (used by tests and manual invalidation). */
export function clearMarketCache(key?: string): void {
  if (key) entries.delete(key);
  else entries.clear();
}
