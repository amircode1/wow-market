import type { Auction, AuctionHouse, Modifier } from '@/types';
import { categorizeItem, type ItemCategory } from '@/lib/item-categories';
import { getCachedIconFileId, getCachedItemMeta } from '@/lib/item-meta-cache';
import type { GameEdition } from '@/config/editions';

/**
 * Auction payload trimming.
 *
 * Blizzard's `connected-realm/{id}/auctions` and `auctions/commodities`
 * responses embed a **full item object** — name, description, stats, media,
 * preview items, spell data, and so on — for every single listing. The
 * commodities response for a single region measured **33 MB**, which dominated
 * page load far more than any amount of request caching could.
 *
 * Nothing in the client uses that data. `calculateItemPrices` only reads
 * `item.id`, `quantity`, `buyout`/`unit_price`, and the market-data collector
 * needs `item.id` to match snapshots. Shipping 33 MB to compute a median price
 * is pure waste, so we project the payload down to the fields actually read.
 */

/** The minimal auction shape the client depends on. */
export interface TrimmedAuction {
  id: number;
  item: {
    id: number;
    context?: number;
    bonus_lists?: number[];
    modifiers?: Modifier[];
  };
  quantity: number;
  buyout?: number;
  bid?: number;
  unit_price?: number;
  time_left?: Auction['time_left'];
}

const RELEVANT_TIME_LEFT: ReadonlySet<Auction['time_left']> = new Set([
  'SHORT',
  'MEDIUM',
  'LONG',
  'VERY_LONG',
]);

/** Keeps an auction's price-bearing fields, discarding the embedded item blob. */
export function trimAuction(auction: Auction): TrimmedAuction {
  const trimmed: TrimmedAuction = {
    id: auction.id,
    item: { id: auction.item?.id },
    quantity: auction.quantity ?? 1,
  };

  if (auction.item?.context !== undefined) trimmed.item.context = auction.item.context;
  if (auction.item?.bonus_lists?.length) trimmed.item.bonus_lists = auction.item.bonus_lists;
  if (auction.item?.modifiers?.length) trimmed.item.modifiers = auction.item.modifiers;

  if (auction.buyout !== undefined) trimmed.buyout = auction.buyout;
  if (auction.bid !== undefined) trimmed.bid = auction.bid;
  if (auction.unit_price !== undefined) trimmed.unit_price = auction.unit_price;

  // Only forward a recognised value; unknown strings are dropped rather than
  // propagated into the UI where they'd render as raw text.
  if (auction.time_left && RELEVANT_TIME_LEFT.has(auction.time_left)) {
    trimmed.time_left = auction.time_left;
  }

  return trimmed;
}

/**
 * A single item's market state, pre-aggregated on the server.
 *
 * The commodities endpoint returns ~355,938 listings (~33 MB) for one region.
 * Every consumer in the app does the same thing with that data: group by
 * `item.id`, then compute min/median/weighted-mean/listing-count. So we do
 * that once on the server and ship one row per item instead of one row per
 * listing. For commodities this collapses ~356k rows into a few thousand.
 */
export interface ItemMarketSummary {
  id: number;
  /** Lowest unit price in copper. */
  minPrice: number;
  /**
   * The price a buyer actually pays today: the cheapest live listing.
   *
   * This is intentionally NOT the weighted mean. "Market price" means the
   * going rate — what you must pay to obtain one — which is the lowest
   * active listing. The weighted mean lives in `avgPrice`.
   */
  marketPrice: number;
  /** Quantity-weighted average unit price in copper. */
  avgPrice: number;
  /** Median unit price in copper. */
  medianPrice: number;
  maxPrice: number;
  totalListings: number;
  totalQuantity: number;
  /**
   * Item metadata lifted from the listing's embedded item object.
   *
   * Blizzard repeats the *entire* item object on every single listing. We
   * used to throw it away wholesale, which forced the client to fire one
   * detail request per item just to learn its name — the dashboard alone
   * issued a dozen of those per refresh. Hoisting the handful of fields the
   * UI actually renders removes that N+1 entirely.
   */
  name?: string;
  quality?: string;
  itemClass?: string;
  itemSubclass?: string;
  itemClassId?: number;
  itemLevel?: number;
  requiredLevel?: number;
  isStackable?: boolean;
  maxCount?: number;
  category?: ItemCategory;
  /** Bind type ("Binds when picked up", "BoE", …) when the item exposes one. */
  binding?: string;
  /** Vendor sell price in copper — the baseline for "is this overpriced?". */
  vendorPrice?: number;
  /**
   * The render service's file id for this item's icon.
   *
   * The icon URL is keyed by the file id rather than the item id, so a list
   * cannot build the URL itself without a media lookup.
   */
  fileDataId?: number;
}

/** Per-category rollup, computed server-side alongside the summaries. */
export interface CategorySummary {
  category: ItemCategory;
  itemCount: number;
  totalListings: number;
  totalQuantity: number;
  /** Quantity-weighted mean unit price across the category, in copper. */
  avgPrice: number;
  marketValue: number;
  minPrice: number;
  maxPrice: number;
}

export interface SummarizedMarket {
  summaries: ItemMarketSummary[];
  /** Present when the source could supply item metadata for the rollup. */
  categories?: CategorySummary[];
  /** Server timestamp, so the client can show "updated N minutes ago". */
  generatedAt?: number;
}

function unitPriceOf(auction: Auction, source: 'commodities' | 'realm'): number | null {
  if (source === 'commodities') {
    const price = auction.unit_price;
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
  }
  // A realm buyout is the price of the whole stack, so the unit price divides by
  // quantity. This mirrors `getAuctionUnitPrice` in hooks/useApi.ts.
  const buyout = auction.buyout;
  if (typeof buyout !== 'number' || !Number.isFinite(buyout) || buyout <= 0) return null;
  const quantity = auction.quantity && auction.quantity > 0 ? auction.quantity : 1;
  const unit = buyout / quantity;
  return unit > 0 ? unit : null;
}

interface Accumulator {
  prices: number[];
  weightedSum: number;
  totalQuantity: number;
  totalListings: number;
   /** First-seen metadata for the item, carried through to the summary. */
   meta?: ItemMeta;
}

/**
  * The item metadata a listing's embedded item object carries.
  *
  * Extracted once per item (not per listing) and attached to the summary.
  */
interface ItemMeta {
   name?: string;
   quality?: string;
   itemClass?: string;
   itemSubclass?: string;
   itemClassId?: number;
   itemLevel?: number;
   requiredLevel?: number;
   isStackable?: boolean;
   maxCount?: number;
   binding?: string;
   vendorPrice?: number;
}

/**
  * Pulls display metadata for an item.
  *
  * The auction payload no longer embeds the item object — a listing carries
  * only `{ id, context, bonus_lists, modifiers }` — so the metadata comes
  * from the shared item-meta cache instead. The cache is populated in the
  * background by `scheduleMetadataHydration`, so this returns `undefined`
  * for items that have not been resolved yet.
  */
function extractItemMeta(auction: Auction, region: string, edition: GameEdition = 'retail'): ItemMeta | undefined {
   const itemId = auction?.item?.id;
   if (!itemId) return undefined;

   const cached = getCachedItemMeta(region, itemId, edition);
   if (!cached || !cached.name) return undefined;

   const meta: ItemMeta = { name: cached.name };
   if (cached.quality) meta.quality = cached.quality;
   if (cached.itemClass) meta.itemClass = cached.itemClass;
   if (cached.itemClassId !== undefined) meta.itemClassId = cached.itemClassId;
   if (cached.itemSubclass) meta.itemSubclass = cached.itemSubclass;
   if (cached.itemLevel !== undefined) meta.itemLevel = cached.itemLevel;
   if (cached.requiredLevel !== undefined) meta.requiredLevel = cached.requiredLevel;
   if (cached.isStackable !== undefined) meta.isStackable = cached.isStackable;
   if (cached.maxCount !== undefined) meta.maxCount = cached.maxCount;
   if (cached.binding) meta.binding = cached.binding;
   if (cached.vendorPrice !== undefined) meta.vendorPrice = cached.vendorPrice;

   return meta;
}

export function summarizeAuctions(
   auctions: Auction[] | undefined,
   source: 'commodities' | 'realm',
   region = 'us',
   edition: GameEdition = 'retail'
): ItemMarketSummary[] {
   const grouped = new Map<number, Accumulator>();

   for (const auction of auctions ?? []) {
     const itemId = auction?.item?.id;
     if (!itemId) continue;

     const unitPrice = unitPriceOf(auction, source);
     if (unitPrice === null) continue;

     const quantity =
       typeof auction.quantity === 'number' && auction.quantity > 0 ? auction.quantity : 1;

     let entry = grouped.get(itemId);
     if (!entry) {
       entry = { prices: [], weightedSum: 0, totalQuantity: 0, totalListings: 0 };
       grouped.set(itemId, entry);
     }

     entry.prices.push(unitPrice);
     entry.weightedSum += unitPrice * quantity;
     entry.totalQuantity += quantity;
     entry.totalListings += 1;
     // Keep the first metadata blob we see. Every listing for an item repeats
     // the same object, so the first one is representative.
     if (!entry.meta) {
       const meta = extractItemMeta(auction, region, edition);
       if (meta) entry.meta = meta;
     }
   }

   const summaries: ItemMarketSummary[] = [];
   for (const [id, entry] of grouped) {
     if (entry.prices.length === 0) continue;

     entry.prices.sort((a, b) => a - b);
     const minPrice = entry.prices[0];

     const summary: ItemMarketSummary = {
       id,
       minPrice,
       // Market price = cheapest live listing, not the weighted mean. See the
       // note on ItemMarketSummary.marketPrice.
       marketPrice: minPrice,
       avgPrice: entry.totalQuantity > 0 ? entry.weightedSum / entry.totalQuantity : minPrice,
       medianPrice: entry.prices[Math.floor(entry.prices.length / 2)],
       maxPrice: entry.prices[entry.prices.length - 1],
       totalListings: entry.totalListings,
       totalQuantity: entry.totalQuantity,
     };

     const meta = entry.meta;
     if (meta) {
       summary.name = meta.name;
       summary.quality = meta.quality;
       summary.itemClass = meta.itemClass;
       summary.itemSubclass = meta.itemSubclass;
       summary.itemClassId = meta.itemClassId;
       summary.itemLevel = meta.itemLevel;
       summary.requiredLevel = meta.requiredLevel;
       summary.isStackable = meta.isStackable;
       summary.maxCount = meta.maxCount;
       summary.binding = meta.binding;
       summary.vendorPrice = meta.vendorPrice;
       summary.category = categorizeItem(
         meta.itemClass ? { id: meta.itemClassId, name: meta.itemClass } : undefined,
         meta.itemSubclass ? { name: meta.itemSubclass } : undefined
       );
     }

     // The icon file id lives in its own cache, because resolving an icon
     // costs a second upstream request per item.
     const fileDataId = getCachedIconFileId(region, id, edition);
     if (fileDataId) summary.fileDataId = fileDataId;

     summaries.push(summary);
   }

   return summaries;
}

/**
  * Rolls the per-item summaries up into one row per market category.
  *
  * The dashboard's category grid and heatmap need this; computing it on the
  * client would mean walking thousands of summaries on every render for no
  * reason when the server already has them all in hand.
  */
export function summarizeCategories(summaries: ItemMarketSummary[]): CategorySummary[] {
   const grouped = new Map<ItemCategory, {
     itemCount: number;
     totalListings: number;
     totalQuantity: number;
     weightedSum: number;
     marketValue: number;
     minPrice: number;
     maxPrice: number;
   }>();

   for (const summary of summaries) {
     const category = summary.category ?? 'misc';
     let entry = grouped.get(category);
     if (!entry) {
       entry = {
         itemCount: 0,
         totalListings: 0,
         totalQuantity: 0,
         weightedSum: 0,
         marketValue: 0,
         minPrice: Number.POSITIVE_INFINITY,
         maxPrice: 0,
       };
       grouped.set(category, entry);
     }

     entry.itemCount += 1;
     entry.totalListings += summary.totalListings;
     entry.totalQuantity += summary.totalQuantity;
     entry.weightedSum += summary.avgPrice * summary.totalQuantity;
     entry.marketValue += summary.marketPrice * summary.totalQuantity;
     entry.minPrice = Math.min(entry.minPrice, summary.minPrice);
     entry.maxPrice = Math.max(entry.maxPrice, summary.maxPrice);
   }

   const result: CategorySummary[] = [];
   for (const [category, entry] of grouped) {
     if (entry.itemCount === 0) continue;
     result.push({
       category,
       itemCount: entry.itemCount,
       totalListings: entry.totalListings,
       totalQuantity: entry.totalQuantity,
       avgPrice: entry.totalQuantity > 0 ? entry.weightedSum / entry.totalQuantity : 0,
       marketValue: entry.marketValue,
       minPrice: Number.isFinite(entry.minPrice) ? entry.minPrice : 0,
       maxPrice: entry.maxPrice,
     });
   }

   // Largest market first — that is the order the dashboard renders.
   return result.sort((a, b) => b.marketValue - a.marketValue);
}

/** Summarizes a realm auction house. */
export function summarizeAuctionHouse(
   house: AuctionHouse | null | undefined,
   region = 'us',
   edition: GameEdition = 'retail'
): SummarizedMarket {
   const summaries = summarizeAuctions(house?.auctions, 'realm', region, edition);
   return { summaries, categories: summarizeCategories(summaries), generatedAt: Date.now() };
}

/** Summarizes a commodities response. */
export function summarizeCommodities(
   data: { auctions?: Auction[] } | null | undefined,
   region = 'us',
   edition: GameEdition = 'retail'
): SummarizedMarket {
   const summaries = summarizeAuctions(data?.auctions, 'commodities', region, edition);
   return { summaries, categories: summarizeCategories(summaries), generatedAt: Date.now() };
}
