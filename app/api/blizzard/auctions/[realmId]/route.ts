import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI, getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { summarizeAuctionHouse } from '@/lib/auction-trim';
import {
  ensureMetaRestored,
  getCachedItemMeta,
  hydrateMetadataNow,
  scheduleMetadataHydration,
} from '@/lib/item-meta-cache';
import { getCachedMarket, isMarketStale, marketCacheKey, setCachedMarket } from '@/lib/market-cache';
import { saveSnapshots, buildScope, type HistoryRow } from '@/lib/price-history-store';
import { isValidRegion } from '@/config/blizzard';
import { normalizeEdition } from '@/config/editions';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ realmId: string }> }
) {
  try {
    const { realmId: realmIdStr } = await params;
    const realmId = parseInt(realmIdStr);

    if (isNaN(realmId)) {
      return NextResponse.json(
        { error: 'Invalid realm ID' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const edition = normalizeEdition(searchParams.get('edition'));
    const cacheKey = marketCacheKey(edition, region, 'realm', realmId);

    // Stale-while-revalidate: serve the last good payload instantly and
    // refresh in the background (see lib/market-cache.ts).
    const cached = getCachedMarket(cacheKey);
    if (cached && !isMarketStale(cacheKey)) {
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
          'X-Cache': 'HIT',
        },
      });
    }
    if (cached) {
      void refreshRealmAuctions(region, edition, realmId, cacheKey);
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
          'X-Cache': 'STALE',
        },
      });
    }

    const api = getBlizzardAPI(request);
    // The metadata snapshot is read from disk, so the restore has to finish
    // before the summaries are built — otherwise the first request after a
    // restart would come back without any item names.
    await ensureMetaRestored();

    // Aggregated server-side per item (see lib/auction-trim.ts). Upstream embeds
    // a full item object per listing and the client only reads item.id + prices.
    const raw = await api.getAuctions(realmId);
    const data = summarizeAuctionHouse(raw, region, edition);

    // Inline-hydrate the visible page so the first response already carries
    // names (see the commodities route for why the background crawl alone
    // is not enough on serverless).
    await hydrateVisiblePage(region, edition, data.summaries);
    setCachedMarket(cacheKey, data);

    // Record the market for this realm as a price snapshot.
    //
    // The background collector only polls one realm every 15 minutes, so the
    // realms a visitor actually looks at would otherwise have a coarse
    // series. Writing here — the response is already being computed, so the
    // extra cost is a bulk insert — gives every visited realm a point on
    // every refresh.
    void recordRealmHistory(region, realmId, data.summaries);

    // The auction payload no longer carries item names, so the metadata for
    // the listed items is resolved in the background. The next request picks
    // up whatever has been cached by then.
    scheduleMetadataHydration(
      region,
      data.summaries.map((summary) => summary.id),
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion, edition);
        return (await targetApi.getItemMeta(itemId)) ?? undefined;
      },
      // The icon is keyed by a file id, not the item id, so it needs its own
      // upstream lookup. Resolving it in the same pass means the summaries
      // carry a usable `fileDataId` instead of nothing at all.
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion, edition);
        const media = await targetApi.getItemMedia(itemId);
        return media?.assets?.find((asset) => asset.key === 'icon')?.file_data_id;
      },
      edition
    );

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'X-Cache': 'MISS',
      },
    });
  } catch (error: any) {
    console.error('Error fetching auctions:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch auction data' },
      { status: error.response?.status || 500 }
    );
  }
}

/** How many leading summaries are hydrated inline per cold response. */
const INLINE_HYDRATE_LIMIT = 60;
/** How many highest-volume summaries are hydrated inline (dashboard widgets). */
const INLINE_HYDRATE_TOP_VOLUME = 25;

/**
 * Resolves metadata for the summaries the browser will actually render
 * (the first page, plus the highest-volume items the dashboard widgets
 * show), synchronously, and folds the names back into the summaries
 * before they are cached and returned.
 */
async function hydrateVisiblePage(
  region: string,
  edition: 'retail' | 'forever',
  summaries: Array<{ id: number; name?: string; totalQuantity?: number }>
): Promise<void> {
  const unnamed = summaries.filter(
    (summary) => !summary.name && !getCachedItemMeta(region, summary.id, edition)?.name
  );
  const firstPage = unnamed.slice(0, INLINE_HYDRATE_LIMIT);
  const topVolume = [...unnamed]
    .sort((a, b) => (b.totalQuantity ?? 0) - (a.totalQuantity ?? 0))
    .slice(0, INLINE_HYDRATE_TOP_VOLUME);
  const missing = [...new Map([...firstPage, ...topVolume].map((s) => [s.id, s.id])).values()];
  if (missing.length === 0) return;

  try {
    await hydrateMetadataNow(
      region,
      missing,
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion, edition);
        const meta = await targetApi.getItemMeta(itemId);
        if (meta) return meta;
        if (edition === 'forever') {
          const tooltip = await targetApi.getForeverWowheadTooltip(itemId);
          return tooltip?.name
            ? ({ id: itemId, name: tooltip.name, quality: tooltip.quality ? { name: tooltip.quality } : undefined } as never)
            : undefined;
        }
        return undefined;
      },
      edition
    );
  } catch {
    // Inline hydration is best-effort; the background crawl continues.
  }

  for (const summary of summaries) {
    if (summary.name) continue;
    const meta = getCachedItemMeta(region, summary.id, edition);
    if (meta?.name) summary.name = meta.name;
  }
}

/**
 * Refreshes the cached realm payload in the background.
 */
async function refreshRealmAuctions(
  region: string,
  edition: 'retail' | 'forever',
  realmId: number,
  cacheKey: string
): Promise<void> {
  try {
    await ensureMetaRestored();
    const api = getBlizzardAPIForRegion(region, edition);
    const raw = await api.getAuctions(realmId);
    const data = summarizeAuctionHouse(raw, region, edition);
    setCachedMarket(cacheKey, data);
    void recordRealmHistory(region, realmId, data.summaries);
  } catch (error) {
    console.error('[auctions] background refresh failed:', error);
  }
}

/**
 * Stores the per-item market state of a realm as price snapshots.
 *
 * Fire-and-forget: a history write must never delay or fail the auction
 * response the page is waiting for.
 */
async function recordRealmHistory(
  region: string,
  realmId: number,
  summaries: Array<{ id: number; minPrice: number; maxPrice: number; avgPrice: number; medianPrice: number; marketPrice: number; totalListings: number; totalQuantity: number }>
): Promise<void> {
  try {
    const timestamp = Date.now();
    const scope = buildScope(region, 'realm', realmId);
    const rows: HistoryRow[] = [];

    for (const summary of summaries) {
      if (!summary?.id) continue;
      if (!(summary.marketPrice > 0) && !(summary.minPrice > 0)) continue;

      rows.push({
        itemId: summary.id,
        scope,
        timestamp,
        minBuyout: summary.minPrice,
        maxBuyout: summary.maxPrice,
        avgPrice: summary.avgPrice,
        medianPrice: summary.medianPrice,
        marketPrice: summary.marketPrice > 0 ? summary.marketPrice : summary.minPrice,
        totalListings: summary.totalListings,
        totalQuantity: summary.totalQuantity,
        uniqueSellers: 0,
        priceStdDev: 0,
        listings: [],
      });
    }

    await saveSnapshots(rows);
  } catch (error) {
    console.error('[history] failed to record realm history:', error);
  }
}
