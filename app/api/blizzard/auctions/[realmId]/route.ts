import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI } from '@/lib/blizzard-api-helper';
import { summarizeAuctionHouse } from '@/lib/auction-trim';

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

    const api = getBlizzardAPI(request);
    // Aggregated server-side per item (see lib/auction-trim.ts). Upstream embeds
    // a full item object per listing and the client only reads item.id + prices.
    const raw = await api.getAuctions(realmId);
    const data = summarizeAuctionHouse(raw);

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
