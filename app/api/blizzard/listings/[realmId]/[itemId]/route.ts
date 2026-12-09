import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI, getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { getAuctionUnitPrice } from '@/lib/market-data';
import { isValidRegion } from '@/config/blizzard';
import { FOREVER_DEFAULT_HOUSE_ID, normalizeEdition } from '@/config/editions';
import type { Auction } from '@/types';

/**
 * Individual listings for one item.
 *
 * The market endpoints return per-item aggregates, which is all the dashboard
 * needs — but the item detail page also needs the *individual* listings so it
 * can render a sellers table and a market-depth histogram.
 *
 * `source=commodities` reads the region-wide commodities auction house
 * (trade goods, which often have no realm listings at all); otherwise the
 * selected realm's auction house is used.
 *
 * Results are sorted by unit price ascending and capped, because a popular
 * item can have thousands of listings and the page only shows a page of them.
 */

interface ListingRow {
  id: number;
  /** Unit price in copper — the price of a single item, not the whole stack. */
  unitPrice: number;
  /** Total stack price in copper. */
  buyout: number;
  quantity: number;
  timeLeft: 'SHORT' | 'MEDIUM' | 'LONG' | 'VERY_LONG' | null;
  /** Seller name when the listing exposes one. */
  owner: string | null;
}

const MAX_LISTINGS = 500;

function readOwner(auction: Auction): string | null {
  const raw = auction as unknown as { owner?: string; owner_name?: string };
  const owner = raw.owner ?? raw.owner_name;
  return typeof owner === 'string' && owner ? owner : null;
}

function readTimeLeft(auction: Auction): ListingRow['timeLeft'] {
  const value = auction.time_left;
  if (value === 'SHORT' || value === 'MEDIUM' || value === 'LONG' || value === 'VERY_LONG') {
    return value;
  }
  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ realmId: string; itemId: string }> }
) {
  try {
    const { realmId: realmIdStr, itemId: itemIdStr } = await params;
    const realmId = parseInt(realmIdStr);
    const itemId = parseInt(itemIdStr);

    if (!Number.isInteger(itemId) || itemId <= 0) {
      return NextResponse.json({ error: 'Invalid item ID' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const edition = normalizeEdition(searchParams.get('edition'));
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';
    const source = searchParams.get('source') === 'commodities' ? 'commodities' : 'realm';

    const api = getBlizzardAPI(request);

    let auctions: Auction[] = [];
    if (edition === 'forever') {
      // Forever listings come from the selected house's two endpoints.
      const houseId = parseInt(searchParams.get('houseId') || '', 10) || FOREVER_DEFAULT_HOUSE_ID;
      const foreverApi = getBlizzardAPIForRegion(region, 'forever');
      const [houseRaw, commoditiesRaw] = await Promise.all([
        foreverApi.getForeverAuctions(houseId).catch(() => ({ auctions: [] })),
        foreverApi.getForeverCommodities(houseId).catch(() => ({ auctions: [] })),
      ]);
      auctions = [...(houseRaw.auctions ?? []), ...(commoditiesRaw.auctions ?? [])];
    } else if (source === 'commodities') {
      const response = await api.getCommodities();
      auctions = response.auctions ?? [];
    } else {
      if (!Number.isInteger(realmId) || realmId <= 0) {
        return NextResponse.json({ error: 'Invalid realm ID' }, { status: 400 });
      }
      const response = await api.getAuctions(realmId);
      auctions = response.auctions ?? [];
    }

    const listings: ListingRow[] = [];
    for (const auction of auctions) {
      if (auction?.item?.id !== itemId) continue;

      const unitPrice = getAuctionUnitPrice(auction);
      if (!(unitPrice > 0)) continue;

      listings.push({
        id: auction.id ?? listings.length,
        unitPrice: Math.round(unitPrice),
        buyout: auction.buyout ?? Math.round(unitPrice * (auction.quantity ?? 1)),
        quantity: auction.quantity ?? 1,
        timeLeft: readTimeLeft(auction),
        owner: readOwner(auction),
      });
    }

    // Cheapest first — that is the order a buyer cares about, and it is also
    // the order the market-depth histogram consumes.
    listings.sort((a, b) => a.unitPrice - b.unitPrice);

    const totalListings = listings.length;

    return NextResponse.json(
      {
        itemId,
        edition,
        source,
        realmId: edition === 'forever' ? null : source === 'realm' ? realmId : null,
        totalListings,
        listings: listings.slice(0, MAX_LISTINGS),
        truncated: totalListings > MAX_LISTINGS,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching item listings:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch item listings' },
      { status: error.response?.status || 500 }
    );
  }
}
