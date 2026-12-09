import { NextResponse } from 'next/server';
import { getHistoryStoreStatus } from '@/lib/price-history-store';
import { ensureMetaRestored } from '@/lib/item-meta-cache';

/**
 * Lightweight health / keep-alive endpoint.
 *
 * Pinging this on a schedule (e.g. an external cron) keeps a serverless
 * instance warm, so the in-process caches (OAuth token, item metadata,
 * market summaries) survive between visits instead of cold-starting on
 * every request — which was a large part of the perceived loading time.
 */
export async function GET() {
  const startedAt = Date.now();
  await ensureMetaRestored();
  const store = await getHistoryStoreStatus();

  return NextResponse.json(
    {
      ok: true,
      uptimeMs: Math.round(process.uptime() * 1000),
      nodeVersion: process.version,
      historyStoreAvailable: store.available,
      checkedInMs: Date.now() - startedAt,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
