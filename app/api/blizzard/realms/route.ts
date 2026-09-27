import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI } from '@/lib/blizzard-api-helper';

/**
 * Aggregate realm-list cache.
 *
 * This endpoint is a fan-out: it fetches the connected-realm index and then
 * hydrates up to 120 realm details with concurrency 4. That made it the slowest
 * route in the app and it ran on *every* page load (the header realm selector
 * mounts globally), so each visit paid the full cost twice — once per region.
 *
 * The response is CDN-cached for a day, but dev has no CDN, and even in
 * production the first visitor per region still waits. Caching the assembled
 * result in-process removes both problems.
 */
interface AggregateEntry {
  data: unknown;
  expires: number;
}
const aggregateCache = new Map<string, AggregateEntry>();
const AGGREGATE_TTL_MS = 60 * 60 * 1000;
const AGGREGATE_MAX_ENTRIES = 20;

async function fetchWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: NodeJS.Timeout;

  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout!));
}

async function fetchRealmDetailsWithConcurrency(api: ReturnType<typeof getBlizzardAPI>, realmIds: number[]) {
  const realms: unknown[] = [];
  const concurrency = 4;
  const timeoutMs = 12000;
  let index = 0;

  async function worker() {
    while (index < realmIds.length) {
      const currentIndex = index++;
      const realmId = realmIds[currentIndex];

      try {
        const realm = await fetchWithTimeout(api.getConnectedRealmDetails(realmId), timeoutMs);
        realms[currentIndex] = realm;
      } catch (error: any) {
        console.warn(`Skipping realm ${realmId}:`, error.message || error);
        realms[currentIndex] = null;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, realmIds.length) }, () => worker()));
  return realms.filter((realm): realm is NonNullable<typeof realm> => Boolean(realm));
}

export async function GET(request: NextRequest) {
  const region = new URL(request.url).searchParams.get('region') || 'us';
  const cacheKey = region;

  try {
    const cached = aggregateCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      return NextResponse.json(cached.data, {
        headers: {
          'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
          'X-Cache': 'HIT',
        },
      });
    }
    // An empty result means the fan-out failed; don't pin it for an hour.
    if (cached) aggregateCache.delete(cacheKey);

    const api = getBlizzardAPI(request);
    const index = await api.getConnectedRealms();
    const realmIds = (index.connected_realms || [])
      .map((link) => {
        const href = link?.href || '';
        const match = href.match(/connected-realm\/(\d+)/);
        return match ? parseInt(match[1], 10) : null;
      })
      .filter((id): id is number => Number.isInteger(id));

    // Fetch details with limited concurrency to avoid Blizzard 429/timeouts.
    // Partial fallback data keeps the realm selector usable when some details fail.
    const realmsToFetch = realmIds.slice(0, 120);
    const realms = await fetchRealmDetailsWithConcurrency(api, realmsToFetch);

    if (realms.length > 0) {
      if (aggregateCache.size >= AGGREGATE_MAX_ENTRIES) {
        const oldest = aggregateCache.keys().next();
        if (!oldest.done) aggregateCache.delete(oldest.value);
      }
      aggregateCache.set(cacheKey, { data: realms, expires: Date.now() + AGGREGATE_TTL_MS });
    }

    return NextResponse.json(realms, {
      headers: {
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
        'X-Cache': 'MISS',
      },
    });
  } catch (error: any) {
    console.error('Error fetching realms:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch realms' },
      { status: error.response?.status || 500 }
    );
  }
}
