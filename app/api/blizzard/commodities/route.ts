import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI, getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { summarizeCommodities } from '@/lib/auction-trim';
import { ensureMetaRestored, scheduleMetadataHydration } from '@/lib/item-meta-cache';
import { saveSnapshots, buildScope, type HistoryRow } from '@/lib/price-history-store';
import { isValidRegion } from '@/config/blizzard';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';

    // The metadata snapshot is read from disk, so the restore has to finish
    // before the summaries are built — otherwise the first request after a
    // restart would come back without any item names.
    await ensureMetaRestored();

    const api = getBlizzardAPI(request);
    // Aggregated server-side per item. The raw response is ~355,938 listings
    // (~33 MB) for one region, and every consumer only ever groups by item id
    // and computes min/median/mean — so we do that once here and ship a few
    // thousand rows instead.
    const raw = await api.getCommodities();
    const data = summarizeCommodities(raw, region);

    // Record the market as price snapshots.
    //
    // The commodities house is region-wide, so its history is stored under a
    // single scope (`<region>:commodities`) rather than once per realm — the
    // prices are the same for every realm in the region, and storing them
    // per realm would have made a visitor on another realm see an empty
    // chart for every trade good.
    void recordCommodityHistory(region, data.summaries);

    // The auction payload no longer carries item names, so the metadata for
    // the listed items is resolved in the background.
    scheduleMetadataHydration(
      region,
      data.summaries.map((summary) => summary.id),
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion);
        return (await targetApi.getItemMeta(itemId)) ?? undefined;
      },
      // The icon is keyed by a file id, not the item id, so it needs its own
      // upstream lookup.
      async (targetRegion, itemId) => {
        const targetApi = getBlizzardAPIForRegion(targetRegion);
        const media = await targetApi.getItemMedia(itemId);
        return media?.assets?.find((asset) => asset.key === 'icon')?.file_data_id;
      }
    );

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (error: any) {
    console.error('Error fetching commodities:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch commodities' },
      { status: error.response?.status || 500 }
    );
  }
}

/**
 * Stores the per-item market state of the commodities house as price snapshots.
 *
 * Fire-and-forget: a history write must never delay or fail the response the
 * page is waiting for.
 */
async function recordCommodityHistory(
  region: string,
  summaries: Array<{ id: number; minPrice: number; maxPrice: number; avgPrice: number; medianPrice: number; marketPrice: number; totalListings: number; totalQuantity: number }>
): Promise<void> {
  try {
    const timestamp = Date.now();
    const scope = buildScope(region, 'commodities');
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
    console.error('[history] failed to record commodity history:', error);
  }
}

