import type { Auction, AuctionHouse, Modifier } from '@/types';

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
}

export interface SummarizedMarket {
  summaries: ItemMarketSummary[];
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
}

export function summarizeAuctions(
  auctions: Auction[] | undefined,
  source: 'commodities' | 'realm'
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
  }

  const summaries: ItemMarketSummary[] = [];
  for (const [id, entry] of grouped) {
    if (entry.prices.length === 0) continue;

    entry.prices.sort((a, b) => a - b);
    const minPrice = entry.prices[0];

    summaries.push({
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
    });
  }

  return summaries;
}

/** Summarizes a realm auction house. */
export function summarizeAuctionHouse(house: AuctionHouse | null | undefined): SummarizedMarket {
  return { summaries: summarizeAuctions(house?.auctions, 'realm') };
}

/** Summarizes a commodities response. */
export function summarizeCommodities(
  data: { auctions?: Auction[] } | null | undefined
): SummarizedMarket {
  return { summaries: summarizeAuctions(data?.auctions, 'commodities') };
}
