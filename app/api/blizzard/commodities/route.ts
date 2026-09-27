import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI } from '@/lib/blizzard-api-helper';
import { summarizeCommodities } from '@/lib/auction-trim';

export async function GET(request: NextRequest) {
  try {
    const api = getBlizzardAPI(request);
    // Aggregated server-side per item. The raw response is ~355,938 listings
    // (~33 MB) for one region, and every consumer only ever groups by item id
    // and computes min/median/mean — so we do that once here and ship a few
    // thousand rows instead.
    const raw = await api.getCommodities();
    const data = summarizeCommodities(raw);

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

