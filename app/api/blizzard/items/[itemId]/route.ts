import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI, getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { hydrateIconFileIds, hydrateMetadataNow } from '@/lib/item-meta-cache';
import { isValidRegion } from '@/config/blizzard';
import { normalizeEdition } from '@/config/editions';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ itemId: string }> }
) {
  try {
    const { itemId: itemIdStr } = await params;
    const itemId = parseInt(itemIdStr);

    if (isNaN(itemId)) {
      return NextResponse.json(
        { error: 'Invalid item ID' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const edition = normalizeEdition(searchParams.get('edition'));

    const api = getBlizzardAPI(request);
    const data = await api.getItemDetails(itemId);

    // Cache the metadata so the market summaries can pick it up. The item
    // detail page is the one place that waits for a single item, so it is the
    // right place to pay the round trip.
    await hydrateMetadataNow(region, [itemId], async (targetRegion, targetId) => {
      const targetApi = getBlizzardAPIForRegion(targetRegion, edition);
      return (await targetApi.getItemMeta(targetId)) ?? undefined;
    }, edition);

    // Resolve the icon file id too, so the market rows for this item get a
    // real icon instead of the placeholder.
    void hydrateIconFileIds(region, [itemId], async (targetRegion, targetId) => {
      const targetApi = getBlizzardAPIForRegion(targetRegion, edition);
      const media = await targetApi.getItemMedia(targetId);
      return media?.assets?.find((asset) => asset.key === 'icon')?.file_data_id;
    }, edition);

    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=172800', // 24 hours
      },
    });
  } catch (error: any) {
    console.error('Error fetching item details:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch item details' },
      { status: error.response?.status || 500 }
    );
  }
}
