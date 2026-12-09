import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { isValidRegion } from '@/config/blizzard';
import { FOREVER_AUCTION_HOUSES } from '@/config/editions';

/**
 * WoW Forever rulesets for a region.
 *
 * Forever has no realms: the market is organised by ruleset (PvP, Normal,
 * RP, Hardcore, RP PvP). This route returns the live ruleset list from
 * Blizzard plus the fixed auction-house catalogue (ids 110-125), so the UI
 * can offer a house picker without hardcoding which houses exist.
 *
 * The upstream call is best-effort: if Blizzard's ruleset index is
 * unavailable the static house catalogue is still returned, because the
 * house ids are fixed and the auction endpoints work without the index.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    const region = isValidRegion(regionParam) ? regionParam : 'us';

    const api = getBlizzardAPIForRegion(region, 'forever');

    let rulesets: Array<{ id: number; name?: string; status?: string }> = [];
    try {
      const index = await api.getForeverRulesets();
      const hrefs = index?.rulesets ?? [];
      const ids = hrefs
        .map((link) => {
          const match = /ruleset\/(\d+)/.exec(link?.href ?? '');
          return match ? parseInt(match[1], 10) : null;
        })
        .filter((id): id is number => Number.isInteger(id));

      // Hydrate the names/statuses in parallel; a failed detail must not
      // take the whole list down.
      rulesets = await Promise.all(
        ids.map(async (id) => {
          try {
            const detail = await api.getForeverRuleset(id);
            const name =
              typeof (detail as { name?: unknown })?.name === 'string'
                ? ((detail as { name: string }).name)
                : undefined;
            const status =
              typeof (detail as { status?: unknown })?.status === 'string'
                ? ((detail as { status: string }).status)
                : undefined;
            return { id, name, status };
          } catch {
            return { id };
          }
        })
      );
    } catch (error) {
      console.warn('[forever/rulesets] upstream index unavailable, serving static catalogue:', error);
    }

    return NextResponse.json(
      {
        edition: 'forever',
        region,
        rulesets,
        houses: FOREVER_AUCTION_HOUSES,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching Forever rulesets:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch Forever rulesets' },
      { status: error.response?.status || 500 }
    );
  }
}
