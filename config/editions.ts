/**
 * Game editions: Retail and WoW Forever.
 *
 * Retail is the live game. Forever is Blizzard's permanent vanilla-rooted
 * edition (launched 2026-11-04, client build 1.60.1.x, product code `wowf`).
 * It is a *separate game* with its own Battle.net namespaces, its own item
 * catalogue and its own auction houses, so the edition is part of every
 * market key: a price, a name or a history series from one edition must
 * never be shown as if it belonged to the other.
 *
 * Forever namespaces are live but undocumented by Blizzard (verified by
 * community probes against the real API in Nov 2026):
 *
 *   dynamic-forever-{region}   rulesets, auction houses
 *   static-forever-{region}    items, media (current catalogue)
 *   static-{version}-forever-{region}  version-pinned static data
 *
 * Forever has no realms and no connected realms. It uses *rulesets*
 * (PvP / Normal / RP / Hardcore / RP PvP) and 15 auction houses per region
 * with fixed ids 110-121 and 123-125. The ruleset id in the auction path
 * does not filter anything — every ruleset lists the same 15 houses — so
 * each house is fetched once per region.
 */

export type GameEdition = 'retail' | 'forever';

export const GAME_EDITIONS: GameEdition[] = ['retail', 'forever'];

export function isValidEdition(value: string | null | undefined): value is GameEdition {
  return value === 'retail' || value === 'forever';
}

export function normalizeEdition(value: string | null | undefined): GameEdition {
  return isValidEdition(value) ? value : 'retail';
}

/** Display metadata for the edition switcher. */
export const EDITION_META: Record<
  GameEdition,
  { label: string; shortLabel: string; description: string }
> = {
  retail: {
    label: 'Retail',
    shortLabel: 'Retail',
    description: 'The live game — connected realms and the region-wide commodities house.',
  },
  forever: {
    label: 'WoW Forever',
    shortLabel: 'Forever',
    description: 'Blizzard’s permanent vanilla-rooted edition — rulesets and 15 auction houses.',
  },
};

/** Dynamic namespace for an edition + region. */
export function dynamicNamespace(edition: GameEdition, region: string): string {
  return edition === 'forever' ? `dynamic-forever-${region}` : `dynamic-${region}`;
}

/** Static namespace for an edition + region (current catalogue). */
export function staticNamespace(edition: GameEdition, region: string): string {
  return edition === 'forever' ? `static-forever-${region}` : `static-${region}`;
}

/**
 * The namespaces an item may live in, in the order they are tried.
 *
 * Retail listings can carry items from the live catalogue or from Classic
 * Era, and the listing does not say which, so both are tried. Forever items
 * live in the Forever catalogue; the retail catalogue is only a last-resort
 * fallback for the display name (stats may differ, so it is never preferred).
 */
export function itemNamespacesFor(edition: GameEdition, region: string): string[] {
  if (edition === 'forever') {
    return [`static-forever-${region}`, `static-${region}`];
  }
  return [`static-${region}`, `static-classic-${region}`];
}

/** One Forever auction house. Ids are fixed by Blizzard (110-121, 123-125). */
export interface ForeverAuctionHouse {
  id: number;
  faction: 'Alliance' | 'Horde' | 'Blackwater';
  ruleset: 'PvP' | 'Normal' | 'Hardcore' | 'RP' | 'RP PvP';
  label: string;
}

const FOREVER_HOUSE_DEFS: Array<[number, ForeverAuctionHouse['faction'], ForeverAuctionHouse['ruleset']]> = [
  [110, 'Alliance', 'PvP'],
  [111, 'Alliance', 'Normal'],
  [112, 'Alliance', 'Hardcore'],
  [113, 'Horde', 'PvP'],
  [114, 'Horde', 'Normal'],
  [115, 'Horde', 'Hardcore'],
  [116, 'Blackwater', 'PvP'],
  [117, 'Blackwater', 'Normal'],
  [118, 'Blackwater', 'Hardcore'],
  [119, 'Alliance', 'RP'],
  [120, 'Horde', 'RP'],
  [121, 'Blackwater', 'RP'],
  [123, 'Alliance', 'RP PvP'],
  [124, 'Horde', 'RP PvP'],
  [125, 'Blackwater', 'RP PvP'],
];

export const FOREVER_AUCTION_HOUSES: ForeverAuctionHouse[] = FOREVER_HOUSE_DEFS.map(
  ([id, faction, ruleset]) => ({
    id,
    faction,
    ruleset,
    label: `${faction} ${ruleset}`,
  })
);

export function foreverHouseById(id: number): ForeverAuctionHouse | undefined {
  return FOREVER_AUCTION_HOUSES.find((house) => house.id === id);
}

/**
 * A ruleset id that is valid in every region, used in the auction path.
 *
 * The path id does not filter the data (every ruleset returns the same 15
 * houses), so any valid id works; 1 (PvP) exists in every region.
 */
export const FOREVER_DEFAULT_RULESET_ID = 1;

/** Default Forever house when the user has not picked one (Alliance PvP). */
export const FOREVER_DEFAULT_HOUSE_ID = 110;

/**
 * The market scope for a series.
 *
 * Retail scopes are unchanged (`us:realm:11`, `us:commodities`) so existing
 * history stays valid. Forever scopes carry the edition and the house id
 * (`us:forever:110`), which can never collide with a retail scope.
 */
export function buildEditionScope(
  edition: GameEdition,
  region: string,
  source: 'realm' | 'commodities' | 'forever',
  realmOrHouseId?: number
): string {
  if (edition === 'forever') {
    return `${region}:forever:${realmOrHouseId ?? FOREVER_DEFAULT_HOUSE_ID}`;
  }
  if (source === 'realm' && realmOrHouseId) {
    return `${region}:realm:${realmOrHouseId}`;
  }
  return `${region}:commodities`;
}
