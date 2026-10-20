import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI, getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { summarizeAuctionHouse } from '@/lib/auction-trim';
import { scheduleMetadataHydration, ensureMetaRestored } from '@/lib/item-meta-cache';
import { saveSnapshots, buildScope, type HistoryRow } from '@/lib/price-history-store';
import { isValidRegion } from '@/config/blizzard';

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

    const api = getBlizzardAPI(request);
    // The metadata snapshot is read from disk, so the restore has to finish
    // before the summaries are built — otherwise the first request after a
    // restart would come back without any item names.
    await ensureMetaRestored();

    // Aggregated server-side per item (see lib/auction-trim.ts). Upstream embeds
    // a full item object per listing and the client only reads item.id + prices.
    const raw = await api.getAuctions(realmId);
    const data = summarizeAuctionHouse(raw, region);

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
        const targetApi = getBlizzardAPIForRegion(targetRegion);
        return (await targetApi.getItemMeta(itemId)) ?? undefined;
      },
      // The icon is keyed by a file id, not the item id, so it needs its own
      // upstream lookup. Resolving it in the same pass means the summaries
      // carry a usable `fileDataId` instead of nothing at all.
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
    console.error('Error fetching auctions:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch auction data' },
      { status: error.response?.status || 500 }
    );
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
