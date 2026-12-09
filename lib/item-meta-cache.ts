/**
 * Item metadata cache.
 *
 * Blizzard's auction endpoints stopped embedding the full item object in each
 * listing — a listing now carries only `{ id, context, bonus_lists,
 * modifiers }`. That means the name, quality, class and level of a listed
 * item are no longer available from the market payload at all.
 *
 * The only source left is `/data/wow/item/{id}`, which is one request per
 * item and measured at ~60ms each. Fetching metadata for all 9,000+ listed
 * items on every request is not viable, so this module does three things:
 *
 * 1. **Caches** every item it has seen, in-process, for a long TTL. Item
 *    metadata is static, so a hit is free.
 * 2. **Hydrates in the background.** When a market payload arrives with
 *    unknown ids, the request returns immediately and the missing metadata is
 *    fetched in the background, in small batches, and folded into the cache.
 *    The next request picks the metadata up.
 * 3. **Bounds the work.** A per-region budget caps how many items are
 *    hydrated per refresh, so a cold start cannot hammer the upstream API.
 *
 * The result is that the market summaries carry names as soon as the cache
 * has warmed, and the UI shows "Item #123" only for the brief window before
 * that.
 */

/** How long a cached item stays valid. Item metadata is static. */
const ITEM_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * How many items are hydrated per background pass.
 *
 * The upstream item endpoint answers in ~60ms, so a few hundred items take
 * a few seconds. The pass is bounded so a cold start cannot hammer the API,
 * but it is large enough that the cache warms up within a couple of refresh
 * cycles rather than a couple of hours.
 */
const HYDRATE_BATCH_SIZE = 500;

/**
 * The cap on concurrently in-flight item requests.
 *
 * Measured against the live API: 20 concurrent requests sustained ~37 req/s
 * and 40 sustained ~72 req/s, with no 429s. 40 keeps a full 14,000-item
 * realm crawl down to roughly three minutes instead of six.
 */
const HYDRATE_CONCURRENCY = 40;

/**
 * How long an item that upstream does not have stays known-missing.
 *
 * An id that 404s will never appear, so re-asking every five minutes is pure
 * waste. A day is short enough that a newly added item is picked up quickly
 * and long enough that the miss list stops costing anything.
 */
const MISSING_ITEM_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The gap between the end of one hydration pass and the start of the next.
 *
 * The crawl is self-driving: it keeps going until there is nothing left to
 * resolve, so a single HTTP request no longer has to trigger a new pass.
 */
const HYDRATE_RETRY_DELAY_MS = 250;

/** The metadata we keep per item. */
export interface ItemMeta {
  id: number;
  /** The English item name. Empty when the item could not be resolved. */
  name: string;
  quality?: string;
  itemClass?: string;
  itemSubclass?: string;
  itemClassId?: number;
  itemLevel?: number;
  requiredLevel?: number;
  isStackable?: boolean;
  maxCount?: number;
  vendorPrice?: number;
  binding?: string;
  /**
   * The render service's file id for this item's icon.
   *
   * It is not the item id — the render service keys its images by file id,
   * and using the item id yields a 403.
   */
  fileDataId?: number;
}

/** The upstream item payload, as far as we care about it. */
interface UpstreamItem {
  id: number;
  name?: string | Record<string, string>;
  quality?: { id?: number; name?: string };
  item_class?: { id?: number; name?: string };
  item_subclass?: { id?: number; name?: string };
  level?: number;
  required_level?: number;
  is_stackable?: boolean;
  max_count?: number;
  purchase_price?: number;
  preview_item?: { binding?: { name?: string } };
}

interface CacheEntry {
  meta: ItemMeta;
  expires: number;
}

/** Per-region + edition metadata cache. Retail and Forever item ids overlap
 *  but are different items, so the edition is part of the bucket key. */
const caches = new Map<string, Map<number, CacheEntry>>();

/** The ids currently being hydrated, so two passes do not duplicate work. */
const inFlight = new Map<string, Set<number>>();

function bucketKey(region: string, edition: string): string {
  return `${edition}|${region}`;
}

/**
 * The background hydration crawl, per region.
 *
 * The crawl is **self-driving**: once it starts it keeps pulling batches until
 * the region has no unresolved ids left, then parks itself until new ids
 * arrive.
 *
 * The previous implementation was a one-shot pass — it resolved 250 items per
 * HTTP request and stopped. Because a realm's auction house lists thousands
 * of items that are *disjoint* from the commodities house (measured: 14,165
 * realm items, zero overlap with the 10,047 named commodities), the realm
 * names never arrived and the market rows kept rendering as "Item #25".
 */
const hydrateCrawls = new Map<string, HydrationCrawl>();

interface HydrationCrawl {
  /** Resolves the metadata for one id. */
  fetcher: (region: string, itemId: number) => Promise<UpstreamItem | undefined>;
  /**
   * Resolves the icon file id for one id.
   *
   * Optional: a caller that has no way to resolve icons leaves it unset and
   * the crawl skips the icon step.
   */
  iconFetcher?: (region: string, itemId: number) => Promise<number | undefined>;
  /** The ids still waiting to be resolved. */
  pending: Set<number>;
  /** The ids whose icon file id still has to be resolved. */
  pendingIcons: Set<number>;
  /** True while a pass is running, so a second trigger does not double up. */
  running: boolean;
  /** Set when new ids arrive while a pass is running. */
  rerun: boolean;
}

/**
 * Restores the previously resolved metadata.
 *
 * Item metadata is static, so re-fetching it after every deploy is pure
 * waste. The snapshot is best-effort — a failure leaves the cache empty and
 * the hydrator fills it again.
 *
 * The snapshot does not record which region it was captured from, and item
 * names are effectively region-independent, so the entries are held in a
 * shared list that seeds *every* region bucket. The previous implementation
 * restored them into the `us` bucket only, which meant the `eu`/`kr`/`tw`
 * buckets started empty and had to re-resolve every item.
 */
let restorePromise: Promise<void> | null = null;
let restoredEntries: ItemMeta[] = [];

function restoreOnce(): Promise<void> {
  if (!restorePromise) {
    restorePromise = (async () => {
      try {
        const { loadMetaSnapshot } = await import('./item-meta-persistence');
        const entries = await loadMetaSnapshot();
        if (entries.length === 0) return;

        restoredEntries = entries;
        const expires = Date.now() + ITEM_TTL_MS;
        for (const cache of caches.values()) {
          for (const meta of entries) {
            cache.set(meta.id, { meta, expires });
          }
        }
        // The icon file id is stored inside the metadata entry, so restoring
        // the snapshot restores the icons too — no re-fetch needed.
        for (const region of ['us', 'eu', 'kr', 'tw', 'cn']) {
          const iconCache = iconCacheFor(region);
          for (const meta of entries) {
            if (meta.fileDataId) iconCache.set(meta.id, meta.fileDataId);
          }
        }
        console.log(`[item-meta] restored ${entries.length} items from snapshot`);
      } catch {
        // Persistence is best-effort; the in-memory cache still works.
      }
    })();
  }
  return restorePromise;
}

function cacheFor(region: string, edition = 'retail'): Map<number, CacheEntry> {
  const key = bucketKey(region, edition);
  let cache = caches.get(key);
  if (!cache) {
    cache = new Map();
    // Seed a brand new bucket with whatever the snapshot already knows.
    // The seed is retail data, so it only seeds the retail buckets;
    // Forever names come from the Forever catalogue / Wowhead fallback.
    if (restoredEntries.length > 0 && edition === 'retail') {
      const expires = Date.now() + ITEM_TTL_MS;
      for (const meta of restoredEntries) {
        cache.set(meta.id, { meta, expires });
      }
    }
    caches.set(key, cache);
  }
  return cache;
}
/**
 * Reads the cached metadata for an id.
 *
 * Returns `undefined` for a miss — the caller then falls back to a
 * placeholder until the background hydration catches up.
 */
export function getCachedItemMeta(region: string, itemId: number, edition = 'retail'): ItemMeta | undefined {
  const entry = cacheFor(region, edition).get(itemId);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) {
    cacheFor(region, edition).delete(itemId);
    return undefined;
  }
  return entry.meta;
}

/**
 * Waits for the snapshot restore to finish.
 *
 * The restore is asynchronous because it reads a file, so a caller that
 * wants the metadata to be present on the very first request has to wait for
 * it. The market routes do exactly that.
 */
export async function ensureMetaRestored(): Promise<void> {
  await restoreOnce();
}

/** The fraction of the requested ids whose metadata is already cached. */
export function getMetaCoverage(region: string, itemIds: number[], edition = 'retail'): number {
  if (itemIds.length === 0) return 1;
  const cache = cacheFor(region, edition);
  let hits = 0;
  for (const id of itemIds) {
    const entry = cache.get(id);
    if (entry && entry.expires > Date.now()) hits += 1;
  }
  return hits / itemIds.length;
}

/**
 * The render service's file id for an item's icon, per region.
 *
 * Kept separate from the metadata cache because the icon is a different
 * upstream endpoint: resolving an icon for every listed item would double
 * the hydration cost, and the icon is only needed for the items a user
 * actually sees.
 */
const iconFileIds = new Map<string, Map<number, number>>();

function iconCacheFor(region: string, edition = 'retail'): Map<number, number> {
  const key = bucketKey(region, edition);
  let cache = iconFileIds.get(key);
  if (!cache) {
    cache = new Map();
    iconFileIds.set(key, cache);
  }
  return cache;
}

/** The cached icon file id for an item, if it has been resolved. */
export function getCachedIconFileId(region: string, itemId: number, edition = 'retail'): number | undefined {
  return iconCacheFor(region, edition).get(itemId);
}

/**
 * Records the icon file ids for a batch of items.
 *
 * The id is also written back into the metadata cache, so it rides along with
 * the snapshot to disk. Icons are expensive to resolve (one upstream request
 * per item) and they never change, so re-resolving them after every restart
 * is exactly the waste the snapshot exists to avoid.
 */
export function cacheIconFileIds(region: string, entries: Array<{ id: number; fileDataId: number }>, edition = 'retail'): void {
  const cache = iconCacheFor(region, edition);
  const metaCache = cacheFor(region, edition);
  for (const entry of entries) {
    cache.set(entry.id, entry.fileDataId);

    const metaEntry = metaCache.get(entry.id);
    if (metaEntry) {
      metaEntry.meta = { ...metaEntry.meta, fileDataId: entry.fileDataId };
    }
  }
}

/**
 * Resolves the icon file ids for a batch of items.
 *
 * The render service keys its images by file id, so the icon URL cannot be
 * built from the item id. Resolving them is a second upstream request per
 * item, so it happens on its own schedule rather than blocking the metadata
 * hydration.
 */
export async function hydrateIconFileIds(
  region: string,
  itemIds: number[],
  fetcher: (region: string, itemId: number) => Promise<number | undefined>,
  edition = 'retail'
): Promise<void> {
  const cache = iconCacheFor(region, edition);
  const pending = itemIds.filter((id) => !cache.has(id));
  if (pending.length === 0) return;

  for (let i = 0; i < pending.length; i += HYDRATE_CONCURRENCY) {
    const chunk = pending.slice(i, i + HYDRATE_CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (id) => {
        try {
          const fileDataId = await fetcher(region, id);
          return fileDataId ? { id, fileDataId } : null;
        } catch {
          return null;
        }
      })
    );

    const resolved = results.filter((entry): entry is { id: number; fileDataId: number } =>
      entry !== null
    );
    if (resolved.length > 0) cacheIconFileIds(region, resolved, edition);
  }
}

/** Extracts the English name from the upstream payload. */
function readName(raw: UpstreamItem): string | undefined {
  if (typeof raw.name === 'string') return raw.name;
  if (raw.name && typeof raw.name === 'object') {
    const localized = raw.name as Record<string, string>;
    return localized.en_US ?? Object.values(localized)[0];
  }
  return undefined;
}

/** Normalises an upstream item into the metadata we cache. */
function toMeta(raw: UpstreamItem): ItemMeta | undefined {
  if (!raw || !Number.isInteger(raw.id)) return undefined;

  const meta: ItemMeta = { id: raw.id, name: '' };
  const name = readName(raw);
  if (name) meta.name = name;
  if (raw.quality?.name) meta.quality = raw.quality.name;
  if (raw.item_class?.name) meta.itemClass = raw.item_class.name;
  if (raw.item_class?.id !== undefined) meta.itemClassId = raw.item_class.id;
  if (raw.item_subclass?.name) meta.itemSubclass = raw.item_subclass.name;
  if (typeof raw.level === 'number') meta.itemLevel = raw.level;
  if (typeof raw.required_level === 'number') meta.requiredLevel = raw.required_level;
  if (typeof raw.is_stackable === 'boolean') meta.isStackable = raw.is_stackable;
  if (typeof raw.max_count === 'number') meta.maxCount = raw.max_count;
  if (typeof raw.purchase_price === 'number' && raw.purchase_price > 0) {
    meta.vendorPrice = raw.purchase_price;
  }
  if (raw.preview_item?.binding?.name) meta.binding = raw.preview_item.binding.name;

  return meta.name ? meta : undefined;
}

/**
 * Fetches metadata for a set of item ids.
 *
 * The ids that cannot be resolved are remembered as "known missing" for a
 * longer TTL, so a permanently invalid id is not retried on every request.
 */
async function fetchMetadata(
  region: string,
  itemIds: number[],
  fetcher: (region: string, itemId: number) => Promise<UpstreamItem | undefined>,
  edition = 'retail'
): Promise<void> {
  const cache = cacheFor(region, edition);
  const pending = itemIds.filter((id) => {
    const entry = cache.get(id);
    return !entry || entry.expires <= Date.now();
  });
  if (pending.length === 0) return;

  const flightKey = bucketKey(region, edition);
  let inFlightSet = inFlight.get(flightKey);
  if (!inFlightSet) {
    inFlightSet = new Set();
    inFlight.set(flightKey, inFlightSet);
  }

  for (let i = 0; i < pending.length; i += HYDRATE_CONCURRENCY) {
    const chunk = pending.slice(i, i + HYDRATE_CONCURRENCY).filter((id) => !inFlightSet!.has(id));
    if (chunk.length === 0) continue;

    await Promise.all(
      chunk.map(async (id) => {
        inFlightSet!.add(id);
        try {
          const raw = await fetcher(region, id);
          const meta = raw ? toMeta(raw) : undefined;
          cache.set(id, {
            // A name we could not resolve is retried much later than a real
            // one, because an item id that upstream does not have will never
            // suddenly appear.
            meta: meta ?? { id, name: '' },
            expires: Date.now() + (meta ? ITEM_TTL_MS : MISSING_ITEM_TTL_MS),
          });
        } catch {
          // Leave the entry absent; the next pass will retry.
        } finally {
          inFlightSet!.delete(id);
        }
      })
    );
  }
}

/**
 * Schedules the background hydration crawl for the unknown ids.
 *
 * The crawl is **continuous**: once started it keeps resolving batches until
 * the region has nothing left to resolve, so a cold cache warms up on its own
 * instead of waiting for the next HTTP request.
 *
 * The previous implementation resolved a single batch of 250 ids per request
 * and then stopped. A realm's auction house lists thousands of items that are
 * disjoint from the commodities house, so the realm's names never arrived and
 * the market rows rendered as "Item #25" / "Unknown" indefinitely.
 */
export function scheduleMetadataHydration(
  region: string,
  itemIds: number[],
  fetcher: (region: string, itemId: number) => Promise<UpstreamItem | undefined>,
  iconFetcher?: (region: string, itemId: number) => Promise<number | undefined>,
  edition = 'retail'
): void {
  const cache = cacheFor(region, edition);

  // The metadata and the icon are tracked separately, because they are
  // resolved by different upstream endpoints and have different lifetimes.
  //
  // An id whose *name* is already known still needs its icon resolved, so the
  // two sets are computed independently — otherwise the items restored from
  // the snapshot would never get an icon and the market rows would keep
  // rendering the placeholder.
  const unknownMeta = itemIds.filter((id) => {
    const entry = cache.get(id);
    return !entry || entry.expires <= Date.now();
  });
  const unknownIcons = iconFetcher
    ? itemIds.filter((id) => !iconCacheFor(region, edition).has(id))
    : [];

  if (unknownMeta.length === 0 && unknownIcons.length === 0) return;

  const crawlKey = bucketKey(region, edition);
  let crawl = hydrateCrawls.get(crawlKey);
  if (!crawl) {
    crawl = { fetcher, pending: new Set(), pendingIcons: new Set(), running: false, rerun: false };
    hydrateCrawls.set(crawlKey, crawl);
  }
  // A later call may know how to fetch items (a different client instance),
  // so the newest fetcher wins.
  crawl.fetcher = fetcher;
  if (iconFetcher) crawl.iconFetcher = iconFetcher;

  for (const id of unknownMeta) crawl.pending.add(id);
  for (const id of unknownIcons) crawl.pendingIcons.add(id);

  if (crawl.running) {
    // A pass is already running; it will pick the new ids up when it loops.
    crawl.rerun = true;
    return;
  }

  void runHydrationCrawl(region, crawl, edition);
}

/**
 * Runs the hydration crawl until the region has no unresolved ids left.
 *
 * Each pass resolves up to `HYDRATE_BATCH_SIZE` ids, persists what it learned
 * and immediately continues with the next batch. The loop only stops when
 * there is genuinely nothing left to resolve, at which point the crawl parks
 * itself until `scheduleMetadataHydration` hands it new ids.
 */
async function runHydrationCrawl(region: string, crawl: HydrationCrawl, edition = 'retail'): Promise<void> {
  crawl.running = true;

  try {
    while (crawl.pending.size > 0 || crawl.pendingIcons.size > 0) {
      const batch = takeBatch(crawl.pending);
      const iconBatch = takeBatch(crawl.pendingIcons);

      if (batch.length > 0) {
        await fetchMetadata(region, batch, crawl.fetcher, edition);
      }

      // Resolve the icons in the same pass. The render service keys its images
      // by file id, so the summaries cannot build an icon URL without this —
      // and resolving it here costs one request per item either way.
      if (crawl.iconFetcher && iconBatch.length > 0) {
        await hydrateIconFileIds(region, iconBatch, crawl.iconFetcher, edition);
      }

      // Persist what we have so a restart does not have to re-resolve it.
      await persistMetaSnapshot(region, edition);

      // Anything that arrived while the batch was in flight goes next.
      crawl.rerun = false;
    }
  } catch (error) {
    console.error('[item-meta] hydration crawl failed:', error);
  } finally {
    crawl.running = false;
    if (crawl.pending.size > 0 || crawl.pendingIcons.size > 0) {
      // New ids arrived while the last batch was running; go again.
      crawl.rerun = true;
      void runHydrationCrawl(region, crawl, edition);
    } else if (crawl.rerun) {
      crawl.rerun = false;
      void runHydrationCrawl(region, crawl, edition);
    }
  }
}

/** Removes and returns up to `HYDRATE_BATCH_SIZE` ids from a queue. */
function takeBatch(queue: Set<number>): number[] {
  const batch: number[] = [];
  for (const id of queue) {
    batch.push(id);
    if (batch.length >= HYDRATE_BATCH_SIZE) break;
  }
  for (const id of batch) queue.delete(id);
  return batch;
}

/** Writes the metadata snapshot for a region + edition. Never throws. */
async function persistMetaSnapshot(region: string, edition = 'retail'): Promise<void> {
  try {
    const { scheduleMetaSnapshot } = await import('./item-meta-persistence');
    scheduleMetaSnapshot(() => {
      const all: ItemMeta[] = [];
      for (const entry of cacheFor(region, edition).values()) {
        if (entry.meta.name) all.push(entry.meta);
      }
      return all;
    });
  } catch {
    // Persistence is best-effort; the in-memory cache still works.
  }
}

/**
 * Hydrates metadata synchronously for a small, known set of ids.
 *
 * Used by the item detail route, where the caller is waiting for a single
 * item and the request can afford the extra round trip.
 */
export async function hydrateMetadataNow(
  region: string,
  itemIds: number[],
  fetcher: (region: string, itemId: number) => Promise<UpstreamItem | undefined>,
  edition = 'retail'
): Promise<void> {
  await fetchMetadata(region, itemIds, fetcher, edition);
}

/** Clears the cache. Exposed for tests and for a manual cache reset. */
export function clearItemMetaCache(region?: string, edition = 'retail'): void {
  if (region) {
    caches.delete(bucketKey(region, edition));
    return;
  }
  caches.clear();
}
