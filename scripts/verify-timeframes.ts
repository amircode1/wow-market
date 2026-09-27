/**
 * Ad-hoc verification for the timeframe/OHLCV fixes.
 *
 * Run with:
 *   npx tsc scripts/verify-timeframes.ts --outDir .verify --module commonjs --target es2020 --moduleResolution node --skipLibCheck
 *   node .verify/verify-timeframes.js
 */
import { aggregateToOHLCV } from '../lib/price-calculator';
import { getBucketStart, normalizeTimeframe, getDefaultBarCount } from '../lib/timeframes';
import type { PriceSnapshot } from '../types';

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures++;
    console.log(`FAIL ${label}\n  actual:   ${JSON.stringify(actual)}\n  expected: ${JSON.stringify(expected)}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

function snap(timestamp: number, price: number, qty = 1): PriceSnapshot {
  return {
    itemId: 1,
    realmId: 1,
    timestamp,
    minBuyout: price,
    maxBuyout: price,
    avgPrice: price,
    medianPrice: price,
    marketPrice: price,
    totalListings: 1,
    totalQuantity: qty,
    uniqueSellers: 1,
    priceStdDev: 0,
    listings: [],
  } as PriceSnapshot;
}

// 1. Distinct hourly candles across a 3h window.
{
  const base = Date.UTC(2026, 0, 5, 0, 0, 0);
  const data = aggregateToOHLCV(
    [snap(base + 10 * 60_000, 100), snap(base + 30 * 60_000, 120), snap(base + 2 * HOUR + 5 * 60_000, 90)],
    '1h'
  );
  check('1h produces 2 candles', data.length, 2);
  check('1h first open is earliest price', data[0]?.open, 100);
  check('1h first close is latest price', data[0]?.close, 120);
  check('1h high is max', data[0]?.high, 120);
  check('1h low is min', data[0]?.low, 100);
  check('1h second candle', data[1]?.close, 90);
  check('times strictly ascending', data[0]!.time < data[1]!.time, true);
}

// 2. Out-of-order input must still produce correct open/close.
{
  const base = Date.UTC(2026, 0, 5, 0, 0, 0);
  const data = aggregateToOHLCV(
    [snap(base + 50 * 60_000, 500), snap(base + 10 * 60_000, 100), snap(base + 30 * 60_000, 300)],
    '1h'
  );
  check('unsorted input -> 1 candle', data.length, 1);
  check('unsorted open = earliest (100)', data[0]?.open, 100);
  check('unsorted close = latest (500)', data[0]?.close, 500);
  check('unsorted high', data[0]?.high, 500);
  check('unsorted low', data[0]?.low, 100);
}

// 3. Case-insensitive timeframe normalisation (the '1M' vs '1m' bug).
{
  check("normalizeTimeframe('1M') is 1m", normalizeTimeframe('1M'), '1m');
  check("normalizeTimeframe('1W') is 1w", normalizeTimeframe('1W'), '1w');
  check("normalizeTimeframe('4h') is 4h", normalizeTimeframe('4h'), '4h');
  check('unknown falls back to 1d', normalizeTimeframe('nonsense'), '1d');

  // 1M must aggregate monthly, not daily.
  const data = aggregateToOHLCV(
    [snap(Date.UTC(2026, 0, 10), 10), snap(Date.UTC(2026, 1, 10), 20), snap(Date.UTC(2026, 2, 10), 30)],
    '1M'
  );
  check('1M groups Jan/Feb/Mar into 3 candles', data.length, 3);
  check('1M first bucket is Jan 1', data[0]?.time, Date.UTC(2026, 0, 1));
  check('1M second bucket is Feb 1', data[1]?.time, Date.UTC(2026, 1, 1));
}

// 4. 4h actually works (previously fell back to 1d silently).
{
  const base = Date.UTC(2026, 0, 5, 0, 0, 0);
  const data = aggregateToOHLCV(
    [snap(base, 1), snap(base + HOUR, 2), snap(base + 5 * HOUR, 3), snap(base + 9 * HOUR, 4)],
    '4h'
  );
  check('4h produces 3 candles', data.length, 3);
}

// 5. Weekly buckets align to Monday.
{
  const monday = Date.UTC(2026, 0, 5); // Jan 5 2026 is a Monday
  check('week bucket aligns to Monday', getBucketStart(monday + 3 * DAY + 6 * HOUR, '1w'), monday);
}

// 6. Visible-bar windows are sane per timeframe.
{
  check('1h caps at 72', getDefaultBarCount('1h', 5000), 72);
  check('1d caps at 90', getDefaultBarCount('1d', 5000), 90);
  check('1y caps at 40', getDefaultBarCount('1y', 5000), 40);
  check('never exceeds availability', getDefaultBarCount('1h', 10), 10);
  check('minimum 2', getDefaultBarCount('1h', 0), 2);
}

// 7. Invalid prices are dropped rather than rendering broken candles.
{
  const base = Date.UTC(2026, 0, 5);
  const bad = snap(base, 0);
  const data = aggregateToOHLCV([bad, snap(base + HOUR, 50)], '1d');
  check('zero-price snapshot dropped', data.length, 1);
  check('surviving candle closes at 50', data[0]?.close, 50);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
