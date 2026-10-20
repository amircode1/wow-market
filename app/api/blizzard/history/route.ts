import { NextResponse } from 'next/server';
import { getHistoryStats, getHistoryStoreStatus } from '@/lib/price-history-store';
import { getCollectorState } from '@/lib/history-collector';

/**
 * Health and coverage report for the server-side price history.
 *
 * Useful for verifying the collector is running and for showing how far back
 * the history actually goes, which is the honest answer to "why does this
 * chart only have one candle?".
 */
export async function GET() {
  const stats = await getHistoryStats();
  const collector = getCollectorState();
  const store = await getHistoryStoreStatus();

  return NextResponse.json(
    {
      available: store.available,
      unavailableReason: store.reason,
      store: {
        itemCount: stats.itemCount,
        snapshotCount: stats.snapshotCount,
        oldestTimestamp: stats.oldestTimestamp,
        newestTimestamp: stats.newestTimestamp,
        scopes: stats.scopes,
      },
      collector: {
        running: collector.running,
        lastRunAt: collector.lastRunAt,
        lastSuccessAt: collector.lastSuccessAt,
        lastError: collector.lastError,
        lastItemCount: collector.lastItemCount,
        totalRuns: collector.totalRuns,
        failedRuns: collector.failedRuns,
      },
      coverage:
        stats.oldestTimestamp && stats.newestTimestamp
          ? {
              from: stats.oldestTimestamp,
              to: stats.newestTimestamp,
              spanMs: stats.newestTimestamp - stats.oldestTimestamp,
            }
          : null,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
