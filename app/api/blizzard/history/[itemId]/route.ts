import { NextRequest, NextResponse } from 'next/server';
import { getSnapshots, getHistoryStats, buildScope } from '@/lib/price-history-store';
import { aggregateToOHLCV } from '@/lib/price-calculator';
import { normalizeTimeframe, getBucketStart } from '@/lib/timeframes';
import { isValidRegion } from '@/config/blizzard';
import { FOREVER_DEFAULT_HOUSE_ID, normalizeEdition } from '@/config/editions';
import type { CandleInterval } from '@/lib/timeframes';

/**
 * Price history for a single item.
 *
 * Returns both the raw snapshots and the aggregated candles, so the client
 * can render the chart and the history table from one request.
 *
 * Query parameters:
 *   - `region` — the market region (`us`, `eu`, …). Default `us`.
 *   - `realmId` — the realm whose auction house to read. Default 11.
 *   - `source` — `realm` or `commodities`. Default `realm`.
 *   - `timeframe` — the candle interval (`1h`, `6h`, `1d`, `1w`, `1m`, …)
 *   - `limit` — maximum number of snapshots to return (default 1000)
 *   - `since` — only snapshots at or after this unix timestamp (ms)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ itemId: string }> }
) {
  try {
    const { itemId: itemIdStr } = await params;
    const itemId = parseInt(itemIdStr);

    if (!Number.isFinite(itemId) || itemId <= 0) {
      return NextResponse.json({ error: 'Invalid item ID' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);

    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const edition = normalizeEdition(searchParams.get('edition'));
    const realmId = parseInt(searchParams.get('realmId') || '', 10) || 11;
    const sourceParam = searchParams.get('source');
    const source: 'realm' | 'commodities' | 'forever' =
      edition === 'forever' || sourceParam === 'forever'
        ? 'forever'
        : sourceParam === 'commodities'
          ? 'commodities'
          : 'realm';
    const timeframe = normalizeTimeframe(searchParams.get('timeframe'));
    const limit = Math.max(1, Math.min(parseInt(searchParams.get('limit') || '', 10) || 1000, 5000));
    const sinceParam = parseInt(searchParams.get('since') || '', 10);
    const since = Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : undefined;

    const houseId = parseInt(searchParams.get('houseId') || '', 10) || FOREVER_DEFAULT_HOUSE_ID;
    const scope =
      source === 'forever'
        ? buildScope(region, 'forever', houseId)
        : buildScope(region, source, realmId);
    const snapshots = await getSnapshots({ itemId, scope, limit, since });

    // The chart wants candles, and the history table wants the raw points.
    // Both come from the same snapshot list, so they can never disagree.
    const candles = aggregateToOHLCV(snapshots, timeframe);

    const stats = await getHistoryStats();

    return NextResponse.json(
      {
        itemId,
        realmId,
        region,
        edition,
        source,
        scope,
        timeframe,
        snapshots,
        candles,
        // The window the stored history actually covers, so the client can
        // say "collecting since X" instead of showing a blank chart.
        coverage:
          snapshots.length > 0
            ? {
                from: snapshots[snapshots.length - 1].timestamp,
                to: snapshots[0].timestamp,
                points: snapshots.length,
              }
            : null,
        store: {
          itemCount: stats.itemCount,
          snapshotCount: stats.snapshotCount,
          oldestTimestamp: stats.oldestTimestamp,
          newestTimestamp: stats.newestTimestamp,
        },
        // The bucket boundary is included so the client can align its own
        // aggregation with the server's, if it ever needs to recompute.
        bucketStart: getBucketStart(Date.now(), timeframe as CandleInterval),
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching price history:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch price history' },
      { status: 500 }
    );
  }
}
