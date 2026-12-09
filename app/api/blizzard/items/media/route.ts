import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { isValidRegion } from '@/config/blizzard';
import { normalizeEdition } from '@/config/editions';
import { cacheIconFileIds } from '@/lib/item-meta-cache';

/**
 * Item icons for a batch of items.
 *
 * The item detail route fetches one icon at a time, which is one request per
 * row in a list. This route resolves a whole batch in parallel and returns
 * the icon URL for each id, so a list of 50 items costs one request from the
 * browser instead of 50.
 *
 * The icon URL comes from the media endpoint's `icon` asset, which is keyed
 * by the *file* id rather than the item id — building the URL from the item
 * id yields a 403 from the render service.
 */

/** How many ids a single request may ask for. */
const MAX_IDS = 200;

/** How many upstream media requests run at once. */
const CONCURRENCY = 12;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const edition = normalizeEdition(searchParams.get('edition'));

    const raw = searchParams.get('ids') ?? '';
    const ids = raw
      .split(',')
      .map((value) => Number.parseInt(value.trim(), 10))
      .filter((value) => Number.isInteger(value) && value > 0)
      .slice(0, MAX_IDS);

    // An empty result is not an error: the caller simply has nothing to
    // resolve yet (no items are on screen, or the realm is not selected).
    // Answering 400 here made the browser log a failure for every page that
    // has no items to show.
    if (ids.length === 0) {
      return NextResponse.json(
        { icons: {}, fileIds: {} },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=2592000, stale-while-revalidate=5184000', // 30 days
          },
        }
      );
    }

    const api = getBlizzardAPIForRegion(region, edition);

    const icons: Record<string, string> = {};
    const fileIds: Record<string, number> = {};

    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      const chunk = ids.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (id) => {
          try {
            const media = await api.getItemMedia(id);
            const icon = media.assets?.find((asset) => asset.key === 'icon');
            if (icon?.value) icons[String(id)] = icon.value;
            if (icon?.file_data_id) fileIds[String(id)] = icon.file_data_id;
          } catch {
            // A missing icon is not worth failing the whole batch over.
          }
        })
      );
    }

    // Keep the resolved file ids in the server-side cache, so the summaries
    // that the market routes build carry a real `fileDataId` and the
    // server-rendered icon URLs stop falling back to the placeholder.
    const resolved = Object.entries(fileIds).map(([id, fileDataId]) => ({
      id: Number(id),
      fileDataId,
    }));
    if (resolved.length > 0) cacheIconFileIds(region, resolved, edition);

    return NextResponse.json(
      { icons, fileIds },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=2592000, stale-while-revalidate=5184000', // 30 days
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching item media batch:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch item media' },
      { status: error.response?.status || 500 }
    );
  }
}
