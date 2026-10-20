/**
 * Verification for the server-side price history.
 *
 * Run with:
 *   npx tsx scripts/verify-history.ts
 */
import { buildScope, realmIdFromScope } from '../lib/price-history-store';
import { aggregateToOHLCV } from '../lib/price-calculator';
import { getBucketStart, normalizeTimeframe } from '../lib/timeframes';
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

function snap(timestamp: number, price: number, itemId = 1, scope = 'us:realm:11'): PriceSnapshot {
  return {
    id: `${itemId}-${scope}-${timestamp}`,
    itemId,
    realmId: realmIdFromScope(scope),
    scope,
    timestamp,
    minBuyout: price,
    maxBuyout: price,
    avgPrice: price,
    medianPrice: price,
    marketPrice: price,
    totalListings: 1,
    totalQuantity: 1,
    uniqueSellers: 0,
    priceStdDev: 0,
    listings: [],
  } as PriceSnapshot;
}

// 1. Scope keys distinguish the region, the auction house and the realm.
check('realm scope', buildScope('us', 'realm', 11), 'us:realm:11');
check('commodities scope', buildScope('us', 'commodities', 11), 'us:commodities');
check('eu realm scope', buildScope('eu', 'realm', 3391), 'eu:realm:3391');
check('eu commodities scope', buildScope('eu', 'commodities', 3391), 'eu:commodities');
check('realm scope without id falls back to commodities', buildScope('us', 'realm'), 'us:commodities');

// 2. The realm id survives the round trip through the scope.
check('realm id from scope', realmIdFromScope('us:realm:11'), 11);
check('realm id from eu scope', realmIdFromScope('eu:realm:3391'), 3391);
check('realm id from commodities scope is 0', realmIdFromScope('us:commodities'), 0);

// 3. Two markets must never collapse into one scope.
check('eu and us realm scopes differ', buildScope('eu', 'realm', 11) === buildScope('us', 'realm', 11), false);
check('realm and commodities scopes differ', buildScope('us', 'realm', 11) === buildScope('us', 'commodities'), false);

// 4. The candles built from a series are the ones the chart needs.
{
  const base = Date.UTC(2026, 0, 5, 0, 0, 0);
  const data = aggregateToOHLCV(
    [snap(base + 10 * 60_000, 100), snap(base + 20 * 60_000, 120), snap(base + 2 * 3600_000, 90)],
    '1h'
  );
  check('two hourly candles', data.length, 2);
  check('first candle opens at the earliest price', data[0]?.open, 100);
  check('first candle closes at the latest price', data[0]?.close, 120);
  check('second candle closes at 90', data[1]?.close, 90);
}

// 5. A single snapshot still produces a usable candle (the chart must never
//    be empty just because the collector has only run once).
{
  const data = aggregateToOHLCV([snap(Date.UTC(2026, 0, 5), 250)], '1d');
  check('single snapshot -> one candle', data.length, 1);
  check('candle open equals close', data[0]?.open === data[0]?.close, true);
  check('candle high equals the price', data[0]?.high, 250);
}

// 6. The bucket a snapshot lands in is the one the timeframe expects.
{
  const base = Date.UTC(2026, 0, 5, 13, 47, 0);
  check('hourly bucket is aligned', getBucketStart(base, '1h'), Date.UTC(2026, 0, 5, 13, 0, 0));
  check('daily bucket is UTC midnight', getBucketStart(base, '1d'), Date.UTC(2026, 0, 5, 0, 0, 0));
  check('timeframe normalisation is case-insensitive', normalizeTimeframe('1M'), '1m');
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
