import type { Auction, PriceSnapshot, OHLCV } from '@/types';
import {
  getBucketSize,
  getBucketStart,
  normalizeTimeframe,
  type CandleInterval,
} from '@/lib/timeframes';

export interface PriceStats {
  minBuyout: number;
  maxBuyout: number;
  avgPrice: number;
  medianPrice: number;
  /**
   * The going rate: the cheapest live listing, i.e. what a buyer pays today.
   * The quantity-weighted mean is reported separately as `avgPrice`.
   */
  marketPrice: number;
  totalListings: number;
  totalQuantity: number;
  uniqueSellers: number;
  priceStdDev: number;
  priceRange: number;
}

export function calculatePriceStats(auctions: Auction[]): PriceStats | null {
  const validAuctions = auctions.filter(a => a.buyout && a.buyout > 0);
  
  if (validAuctions.length === 0) {
    return null;
  }
  
  const prices = validAuctions.map(a => a.buyout!);
  const sorted = [...prices].sort((a, b) => a - b);
  
  const totalQuantity = validAuctions.reduce((sum, a) => sum + a.quantity, 0);
  const weightedSum = validAuctions.reduce((sum, a) => sum + (a.buyout! * a.quantity), 0);
  
  // Calculate standard deviation
  const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
  const variance = prices.reduce((sum, price) => sum + Math.pow(price - mean, 2), 0) / prices.length;
  const stdDev = Math.sqrt(variance);
  
  // Count unique sellers (simplified - in real implementation you'd track seller IDs)
  const uniqueSellers = new Set(validAuctions.map(a => a.id)).size;
  
  return {
    minBuyout: sorted[0],
    maxBuyout: sorted[sorted.length - 1],
    avgPrice: totalQuantity > 0 ? weightedSum / totalQuantity : mean,
    medianPrice: sorted[Math.floor(sorted.length / 2)],
    // Market price is the cheapest active listing, not the weighted mean — see
    // the note on PriceStats.marketPrice.
    marketPrice: sorted[0],
    totalListings: validAuctions.length,
    totalQuantity,
    uniqueSellers,
    priceStdDev: stdDev,
    priceRange: sorted[sorted.length - 1] - sorted[0],
  };
}

/**
 * Aggregates price snapshots into OHLCV candles for a given timeframe.
 *
 * Notes on correctness, since the previous version produced misleading charts:
 *
 * 1. Buckets are computed with `getBucketStart`, which aligns day-and-larger
 *    intervals to calendar boundaries instead of a flat 30/90/365-day divisor.
 * 2. Open/close come from the first/last snapshot *in the bucket*, and
 *    high/low are taken across every snapshot's full price range — not just
 *    `minBuyout`, which ignored the actual market price entirely.
 * 3. Snapshots are sorted before bucketing, so a candle's open is genuinely
 *    the earliest observation rather than whatever order the store returned.
 * 4. Empty buckets inside the observed range are left as gaps (lightweight-
 *    charts renders them as gaps rather than fake flat candles) unless
 *    `fillGaps` is set.
 */
export function aggregateToOHLCV(
  snapshots: PriceSnapshot[],
  // Typed loosely on purpose: persisted settings and older stored values can
  // carry uppercase labels like '1M'. Normalisation below makes those safe
  // instead of silently aggregating them as something else.
  interval: CandleInterval | (string & {}),
  options: { fillGaps?: boolean } = {}
): OHLCV[] {
  if (snapshots.length === 0) return [];

  const { fillGaps = false } = options;
  const normalized = normalizeTimeframe(interval);

  const ordered = [...snapshots].sort((a, b) => a.timestamp - b.timestamp);
  const grouped = new Map<number, PriceSnapshot[]>();

  for (const snapshot of ordered) {
    if (!Number.isFinite(snapshot.timestamp)) continue;
    const key = getBucketStart(snapshot.timestamp, normalized);
    const bucket = grouped.get(key);
    if (bucket) bucket.push(snapshot);
    else grouped.set(key, [snapshot]);
  }

  const ohlcvData: OHLCV[] = [];

  for (const [time, bucket] of grouped) {
    if (bucket.length === 0) continue;

    // Each snapshot contributes a price; high/low are the extremes across all
    // of them, while open/close are the first/last *valid* observation in the
    // bucket. Resolving open/close from the resolved price list rather than
    // blindly from bucket[0]/bucket[last] matters because an item with no
    // listings logs zero-price snapshots, and one of those at the start of a
    // bucket used to discard the entire candle.
    const prices: number[] = [];
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;

    for (const snapshot of bucket) {
      const price = resolveSnapshotPrice(snapshot);
      if (price !== null) {
        prices.push(price);
        if (price > high) high = price;
        if (price < low) low = price;
      }
      const quantity = snapshot.totalQuantity;
      if (typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0) {
        volume += quantity;
      }
    }

    if (prices.length === 0) continue;

    const open = prices[0];
    const close = prices[prices.length - 1];

    ohlcvData.push({
      time,
      open,
      // Keep the wick consistent with the body when only one price was known.
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume,
    });
  }

  ohlcvData.sort((a, b) => a.time - b.time);

  return fillGaps ? fillMissingBuckets(ohlcvData, normalized) : ohlcvData;
}

function positiveOr(...values: Array<number | undefined>): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/** Best available positive price for a single snapshot. */
function resolveSnapshotPrice(snapshot: PriceSnapshot): number | null {
  return positiveOr(snapshot.marketPrice, snapshot.minBuyout, snapshot.avgPrice, snapshot.medianPrice);
}

/**
 * Optionally carries the last close forward across empty buckets.
 *
 * Only used when a caller explicitly asks for it, because an auction item
 * with no listings for three days genuinely had no trades — drawing a flat
 * candle there would imply a price that never existed.
 */
function fillMissingBuckets(candles: OHLCV[], interval: CandleInterval): OHLCV[] {
  if (candles.length < 2) return candles;

  const bucketSize = getBucketSize(interval);
  if (bucketSize <= 0) return candles;

  const filled: OHLCV[] = [];
  for (let i = 0; i < candles.length; i++) {
    const current = candles[i];
    filled.push(current);

    if (i === candles.length - 1) break;
    const next = candles[i + 1];
    let expected = current.time + bucketSize;
    let previousClose = current.close;

    while (expected < next.time) {
      filled.push({ time: expected, open: previousClose, high: previousClose, low: previousClose, close: previousClose, volume: 0 });
      expected += bucketSize;
    }
  }
  return filled;
}

export function calculatePriceChange(current: number, previous: number): {
  absolute: number;
  percentage: number;
} {
  if (previous === 0) {
    return { absolute: 0, percentage: 0 };
  }
  
  const absolute = current - previous;
  const percentage = (absolute / previous) * 100;
  
  return { absolute, percentage };
}

export function calculateVolatility(prices: number[]): number {
  if (prices.length < 2) return 0;
  
  const returns = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1] > 0) {
      returns.push((prices[i] - prices[i - 1]) / prices[i - 1]);
    }
  }
  
  if (returns.length === 0) return 0;
  
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((sum, ret) => sum + Math.pow(ret - mean, 2), 0) / returns.length;
  
  return Math.sqrt(variance) * 100; // Return as percentage
}

export function detectTrend(prices: number[], period: number = 7): 'up' | 'down' | 'sideways' {
  if (prices.length < period) return 'sideways';
  
  const recent = prices.slice(-period);
  const first = recent[0];
  const last = recent[recent.length - 1];
  const change = (last - first) / first;
  
  if (change > 0.05) return 'up';
  if (change < -0.05) return 'down';
  return 'sideways';
}

export function calculateMovingAverage(prices: number[], period: number): number[] {
  const result: number[] = [];
  
  for (let i = period - 1; i < prices.length; i++) {
    const sum = prices.slice(i - period + 1, i + 1).reduce((a, b) => a + b, 0);
    result.push(sum / period);
  }
  
  return result;
}

export function calculateEMA(prices: number[], period: number): number[] {
  const result: number[] = [];
  const multiplier = 2 / (period + 1);
  
  if (prices.length === 0) return result;
  
  result.push(prices[0]); // First value is the same
  
  for (let i = 1; i < prices.length; i++) {
    const ema = (prices[i] * multiplier) + (result[i - 1] * (1 - multiplier));
    result.push(ema);
  }
  
  return result;
}
