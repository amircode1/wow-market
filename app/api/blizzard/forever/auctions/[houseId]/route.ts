import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { summarizeAuctions, summarizeCategories } from '@/lib/auction-trim';
import {
  ensureMetaRestored,
  getCachedItemMeta,
  hydrateMetadataNow,
  scheduleMetadataHydration,
} from '@/lib/item-meta-cache';
import { getCachedMarket, isMarketStale, marketCacheKey, setCachedMarket } from '@/lib/market-cache';
import { saveSnapshots, buildScope, type HistoryRow } from '@/lib/price-history-store';
import { isValidRegion } from '@/config/blizzard';
import {
  FOREVER_DEFAULT_RULESET_ID,
  foreverHouseById,
} from '@/config/editions';
import type { SummarizedMarket } from '@/lib/auction-trim';

/**
 * One WoW Forever auction house, pre-aggregated per item.
 *
 * Forever splits each house into non-stackable listings and stackable
 * commodities, fetched from two endpoints. Both are summarised with the
 * same aggregator the retail routes use, then merged keeping the cheapest
 * price per item, so the client sees one `SummarizedMarket` exactly like
 * the retail endpoints return.
 *
 * The ruleset id in the path does not filter the data (every ruleset lists
 * the same 15 houses), so a fixed valid id is used and each house is
 * fetched once per region.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ houseId: string }> }
) {
  try {
    const { houseId: houseIdStr } = await params;
    const houseId = parseInt(houseIdStr, 10);

    if (!Number.isInteger(houseId) || !foreverHouseById(houseId)) {
      return NextResponse.json(
        { error: 'Invalid Forever auction house ID' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const rulesetParam = parseInt(searchParams.get('ruleset') || '', 10);
    const rulesetId =
      Number.isInteger(rulesetParam) && rulesetParam > 0
        ? rulesetParam
        : FOREVER_DEFAULT_RULESET_ID;

    const cacheKey = marketCacheKey('forever', region, 'forever', houseId);

    // Stale-while-revalidate (see lib/market-cache.ts). Forever snapshots
    // update roughly hourly upstream, so a 5-minute fresh window is safe.
    const cached = getCachedMarket(cacheKey);
    if (cached && !isMarketStale(cacheKey)) {
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200',
          'X-Cache': 'HIT',
        },
      });
    }
    if (cached) {
      void refreshForeverHouse(region, houseId, rulesetId, cacheKey);
      return NextResponse.json(cached, {
        headers: {
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200',
          'X-Cache': 'STALE',
        },
      });
    }

    await ensureMetaRestored();

    const api = getBlizzardAPIForRegion(region, 'forever');

    // Both halves of the house in parallel: non-stackables and commodities.
    // A house with no commodities (or no auctions key) is an empty list,
    // not an error.
    const [houseRaw, commoditiesRaw] = await Promise.all([
      api.getForeverAuctions(houseId, rulesetId).catch(() => ({ auctions: [] })),
      api.getForeverCommodities(houseId, rulesetId).catch(() => ({ auctions: [] })),
    ]);

    const nonStackable = summarizeAuctions(houseRaw?.auctions, 'realm', region, 'forever');
    const stackable = summarizeAuctions(commoditiesRaw?.auctions, 'commodities', region, 'forever');

    // Merge by item id, keeping the cheapest market price across both halves.
    const byId = new Map<number, (typeof nonStackable)[number]>();
    for (const summary of [...stackable, ...nonStackable]) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }
    const summaries = [...byId.values()];

    const data: SummarizedMarket = {
      summaries,
      categories: summarizeCategories(summaries),
      generatedAt: Date.now(),
    };

    // Inline-hydrate the visible page so the first response already carries
    // names (Forever catalogue first, Wowhead tooltip as fallback).
    await hydrateVisiblePage(region, summaries);
    setCachedMarket(cacheKey, data);

    void recordForeverHistory(region, houseId, summaries);

    scheduleMetadataHydration(
      region,
      summaries.map((summary) => summary.id),
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion, 'forever');
        const meta = await targetApi.getItemMeta(itemId);
        if (meta) return meta;
        // ~43% of Forever item ids 404 in the Forever catalogue. Fall back
        // to Wowhead's Forever tooltip data for the display name so the row
        // never renders as "Item #123".
        const tooltip = await targetApi.getForeverWowheadTooltip(itemId);
        return tooltip?.name
          ? ({ id: itemId, name: tooltip.name, quality: tooltip.quality ? { name: tooltip.quality } : undefined } as never)
          : undefined;
      },
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion, 'forever');
        const media = await targetApi.getItemMedia(itemId);
        return media?.assets?.find((asset) => asset.key === 'icon')?.file_data_id;
      },
      'forever'
    );

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200',
        'X-Cache': 'MISS',
      },
    });
  } catch (error: any) {
    console.error('Error fetching Forever auctions:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch Forever auction data' },
      { status: error.response?.status || 500 }
    );
  }
}

/** How many leading summaries are hydrated inline per cold response. */
const INLINE_HYDRATE_LIMIT = 60;
/** How many highest-volume summaries are hydrated inline (dashboard widgets). */
const INLINE_HYDRATE_TOP_VOLUME = 25;

/**
 * Resolves metadata for the summaries the browser will actually render,
 * synchronously, folding names back into the summaries. Forever catalogue
 * first; Wowhead's Forever tooltip data when the catalogue 404s.
 *
 * Two slices are covered: the first page (what the items list renders) and
 * the highest-volume items (what the dashboard's Most Traded widget shows),
 * because the volume leaders are scattered through the payload.
 */
async function hydrateVisiblePage(
  region: string,
  summaries: Array<{ id: number; name?: string; totalQuantity?: number }>
): Promise<void> {
  const unnamed = summaries.filter(
    (summary) => !summary.name && !getCachedItemMeta(region, summary.id, 'forever')?.name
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
        const targetApi = getBlizzardAPIForRegion(targetRegion, 'forever');
        const meta = await targetApi.getItemMeta(itemId);
        if (meta) return meta;
        const tooltip = await targetApi.getForeverWowheadTooltip(itemId);
        return tooltip?.name
          ? ({ id: itemId, name: tooltip.name, quality: tooltip.quality ? { name: tooltip.quality } : undefined } as never)
          : undefined;
      },
      'forever'
    );
  } catch {
    // Inline hydration is best-effort; the background crawl continues.
  }

  for (const summary of summaries) {
    if (summary.name) continue;
    const meta = getCachedItemMeta(region, summary.id, 'forever');
    if (meta?.name) summary.name = meta.name;
  }
}

/**
 * Refreshes the cached Forever house payload in the background.
 */
async function refreshForeverHouse(
  region: string,
  houseId: number,
  rulesetId: number,
  cacheKey: string
): Promise<void> {
  try {
    await ensureMetaRestored();
    const api = getBlizzardAPIForRegion(region, 'forever');
    const [houseRaw, commoditiesRaw] = await Promise.all([
      api.getForeverAuctions(houseId, rulesetId).catch(() => ({ auctions: [] })),
      api.getForeverCommodities(houseId, rulesetId).catch(() => ({ auctions: [] })),
    ]);
    const nonStackable = summarizeAuctions(houseRaw?.auctions, 'realm', region, 'forever');
    const stackable = summarizeAuctions(commoditiesRaw?.auctions, 'commodities', region, 'forever');
    const byId = new Map<number, (typeof nonStackable)[number]>();
    for (const summary of [...stackable, ...nonStackable]) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }
    const summaries = [...byId.values()];
    const data: SummarizedMarket = {
      summaries,
      categories: summarizeCategories(summaries),
      generatedAt: Date.now(),
    };
    setCachedMarket(cacheKey, data);
    void recordForeverHistory(region, houseId, summaries);
  } catch (error) {
    console.error('[forever] background refresh failed:', error);
  }
}

/**
 * Stores one Forever house's per-item state as price snapshots.
 *
 * Scoped as `{region}:forever:{houseId}` so Forever history can never be
 * merged into a retail series. Fire-and-forget: a history write must never
 * delay or fail the response.
 */
async function recordForeverHistory(
  region: string,
  houseId: number,
  summaries: Array<{ id: number; minPrice: number; maxPrice: number; avgPrice: number; medianPrice: number; marketPrice: number; totalListings: number; totalQuantity: number }>
): Promise<void> {
  try {
    const timestamp = Date.now();
    const scope = buildScope(region, 'forever', houseId);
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
    console.error('[history] failed to record Forever history:', error);
  }
}
