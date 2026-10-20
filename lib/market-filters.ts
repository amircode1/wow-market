/**
 * The market browser filter and sort model.
 *
 * The filter state is serialised into the URL so a filtered view can be
 * shared, bookmarked and restored on reload. The parsing is deliberately
 * forgiving: an unknown or malformed parameter falls back to the default
 * rather than throwing, because the URL is user-editable.
 */

import type { ItemMarketSummary } from '@/lib/auction-trim';
import type { ItemCategory } from '@/lib/item-categories';

export type QualityFilter =
  | 'ALL'
  | 'POOR'
  | 'COMMON'
  | 'UNCOMMON'
  | 'RARE'
  | 'EPIC'
  | 'LEGENDARY'
  | 'ARTIFACT'
  | 'HEIRLOOM';

export const QUALITY_FILTERS: QualityFilter[] = [
  'ALL',
  'POOR',
  'COMMON',
  'UNCOMMON',
  'RARE',
  'EPIC',
  'LEGENDARY',
  'ARTIFACT',
  'HEIRLOOM',
];

/** Market activity buckets. */
export type ActivityFilter = 'ALL' | 'ACTIVE' | 'QUIET' | 'SOLE_SELLER' | 'COMPETITIVE';

export const ACTIVITY_FILTERS: ActivityFilter[] = [
  'ALL',
  'ACTIVE',
  'QUIET',
  'SOLE_SELLER',
  'COMPETITIVE',
];

/** Profitability buckets, derived from the price spread across listings. */
export type ProfitabilityFilter = 'ALL' | 'UNDERPRICED' | 'OVERPRICED' | 'FLIP';

export const PROFITABILITY_FILTERS: ProfitabilityFilter[] = [
  'ALL',
  'UNDERPRICED',
  'OVERPRICED',
  'FLIP',
];

export type SortKey =
  | 'name'
  | 'price'
  | 'priceDesc'
  | 'itemLevel'
  | 'quantity'
  | 'listings'
  | 'spread';

export const SORT_OPTIONS: Array<{ id: SortKey; label: string }> = [
  { id: 'name', label: 'Name (A-Z)' },
  { id: 'price', label: 'Price (low to high)' },
  { id: 'priceDesc', label: 'Price (high to low)' },
  { id: 'itemLevel', label: 'Item level' },
  { id: 'quantity', label: 'Quantity (high to low)' },
  { id: 'listings', label: 'Listing count' },
  { id: 'spread', label: 'Price spread' },
];

export interface MarketFilters {
  /** Free-text search over the item name. */
  search: string;
  quality: QualityFilter;
  categories: ItemCategory[];
  /** Item class name, e.g. "Consumable". */
  itemClass: string;
  /** Minimum price in copper. */
  minPrice: number | null;
  maxPrice: number | null;
  minItemLevel: number | null;
  maxItemLevel: number | null;
  /** Only items whose stack size is greater than one. */
  stackableOnly: boolean;
  /** Only items bound to the character (not tradable). */
  boundOnly: boolean;
  activity: ActivityFilter;
  profitability: ProfitabilityFilter;
  /** Only items with a vendor price and a market price below it. */
  belowVendorPrice: boolean;
  sort: SortKey;
}

export const DEFAULT_FILTERS: MarketFilters = {
  search: '',
  quality: 'ALL',
  categories: [],
  itemClass: 'ALL',
  minPrice: null,
  maxPrice: null,
  minItemLevel: null,
  maxItemLevel: null,
  stackableOnly: false,
  boundOnly: false,
  activity: 'ALL',
  profitability: 'ALL',
  belowVendorPrice: false,
  sort: 'name',
};

/**
 * Reads the filters out of the URL query string.
 *
 * Every value is validated against an allow-list, so a hand-edited URL can
 * never put an unexpected value into the filter state.
 */
export function parseFiltersFromParams(params: URLSearchParams): MarketFilters {
  const quality = params.get('quality')?.toUpperCase() ?? 'ALL';
  const activity = params.get('activity')?.toUpperCase() ?? 'ALL';
  const profitability = params.get('profitability')?.toUpperCase() ?? 'ALL';
  const sort = params.get('sort') ?? 'name';

  const categories = (params.get('categories') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is ItemCategory =>
      [
        'consumables',
        'materials',
        'equipment',
        'recipes',
        'containers',
        'gems',
        'enchants',
        'misc',
      ].includes(value)
    );

  const numberOrNull = (key: string): number | null => {
    const raw = params.get(key);
    if (raw === null || raw.trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };

  return {
    search: params.get('search') ?? '',
    quality: (QUALITY_FILTERS as string[]).includes(quality)
      ? (quality as QualityFilter)
      : 'ALL',
    categories,
    itemClass: params.get('itemClass') ?? 'ALL',
    minPrice: numberOrNull('minPrice'),
    maxPrice: numberOrNull('maxPrice'),
    minItemLevel: numberOrNull('minItemLevel'),
    maxItemLevel: numberOrNull('maxItemLevel'),
    stackableOnly: params.get('stackable') === '1',
    boundOnly: params.get('bound') === '1',
    activity: (ACTIVITY_FILTERS as string[]).includes(activity)
      ? (activity as ActivityFilter)
      : 'ALL',
    profitability: (PROFITABILITY_FILTERS as string[]).includes(profitability)
      ? (profitability as ProfitabilityFilter)
      : 'ALL',
    belowVendorPrice: params.get('belowVendor') === '1',
    sort: (SORT_OPTIONS.some((option) => option.id === sort) ? sort : 'name') as SortKey,
  };
}

/** Serialises the filters back into a query string. */
export function filtersToParams(filters: MarketFilters): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.search.trim()) params.set('search', filters.search.trim());
  if (filters.quality !== 'ALL') params.set('quality', filters.quality);
  if (filters.categories.length > 0) params.set('categories', filters.categories.join(','));
  if (filters.itemClass !== 'ALL') params.set('itemClass', filters.itemClass);
  if (filters.minPrice != null) params.set('minPrice', String(filters.minPrice));
  if (filters.maxPrice != null) params.set('maxPrice', String(filters.maxPrice));
  if (filters.minItemLevel != null) params.set('minItemLevel', String(filters.minItemLevel));
  if (filters.maxItemLevel != null) params.set('maxItemLevel', String(filters.maxItemLevel));
  if (filters.stackableOnly) params.set('stackable', '1');
  if (filters.boundOnly) params.set('bound', '1');
  if (filters.activity !== 'ALL') params.set('activity', filters.activity);
  if (filters.profitability !== 'ALL') params.set('profitability', filters.profitability);
  if (filters.belowVendorPrice) params.set('belowVendor', '1');
  if (filters.sort !== 'name') params.set('sort', filters.sort);

  return params;
}

/** True when the filters differ from the defaults in a way that matters. */
export function hasActiveFilters(filters: MarketFilters): boolean {
  return (
    filters.search.trim() !== '' ||
    filters.quality !== 'ALL' ||
    filters.categories.length > 0 ||
    filters.itemClass !== 'ALL' ||
    filters.minPrice != null ||
    filters.maxPrice != null ||
    filters.minItemLevel != null ||
    filters.maxItemLevel != null ||
    filters.stackableOnly ||
    filters.boundOnly ||
    filters.activity !== 'ALL' ||
    filters.profitability !== 'ALL' ||
    filters.belowVendorPrice
  );
}

/** A single chip representing one active filter. */
export interface FilterChip {
  id: string;
  label: string;
  /** Removes this chip when clicked. */
  clear: () => void;
}

/**
 * Applies the filters and sort to a list of market summaries.
 *
 * All the work happens here rather than in the component so the same logic
 * can be reused by the comparison page and the saved-filter presets.
 */
export function applyFilters(
  summaries: ItemMarketSummary[],
  filters: MarketFilters
): ItemMarketSummary[] {
  const term = filters.search.trim().toLowerCase();

  const filtered = summaries.filter((summary) => {
    if (term && !(summary.name ?? '').toLowerCase().includes(term)) {
      // Items with no name yet cannot be matched by text.
      if (summary.name) return false;
    }

    if (filters.quality !== 'ALL' && (summary.quality ?? 'COMMON') !== filters.quality) {
      return false;
    }

    if (filters.categories.length > 0) {
      const category = summary.category ?? 'misc';
      if (!filters.categories.includes(category)) return false;
    }

    if (filters.itemClass !== 'ALL' && (summary.itemClass ?? 'Unknown') !== filters.itemClass) {
      return false;
    }

    if (filters.minPrice != null && summary.marketPrice < filters.minPrice) return false;
    if (filters.maxPrice != null && summary.marketPrice > filters.maxPrice) return false;

    if (filters.minItemLevel != null) {
      const level = summary.itemLevel;
      if (level == null || level < filters.minItemLevel) return false;
    }
    if (filters.maxItemLevel != null) {
      const level = summary.itemLevel;
      if (level == null || level > filters.maxItemLevel) return false;
    }

    if (filters.stackableOnly && !summary.isStackable) return false;

    if (filters.boundOnly) {
      // "Bound" means the item is not freely tradable. Blizzard's binding
      // strings contain "Binds when picked up" or "Binds to account".
      const binding = summary.binding ?? '';
      if (!/bind/i.test(binding)) return false;
    }

    switch (filters.activity) {
      case 'ACTIVE':
        if (summary.totalListings < 5) return false;
        break;
      case 'QUIET':
        if (summary.totalListings >= 5) return false;
        break;
      case 'SOLE_SELLER':
        if (summary.totalListings !== 1) return false;
        break;
      case 'COMPETITIVE':
        if (summary.totalListings < 3) return false;
        break;
      case 'ALL':
      default:
        break;
    }

    switch (filters.profitability) {
      case 'UNDERPRICED': {
        // Priced below the average of its own listings.
        if (!(summary.avgPrice > 0)) return false;
        if (summary.marketPrice >= summary.avgPrice) return false;
        break;
      }
      case 'OVERPRICED': {
        if (!(summary.avgPrice > 0)) return false;
        if (summary.marketPrice <= summary.avgPrice) return false;
        break;
      }
      case 'FLIP': {
        // A wide spread between the cheapest and the average listing suggests
        // a flip opportunity.
        if (!(summary.maxPrice > 0)) return false;
        const spread = (summary.maxPrice - summary.marketPrice) / summary.maxPrice;
        if (spread < 0.25) return false;
        break;
      }
      case 'ALL':
      default:
        break;
    }

    if (filters.belowVendorPrice) {
      if (!summary.vendorPrice || summary.vendorPrice <= 0) return false;
      if (summary.marketPrice >= summary.vendorPrice) return false;
    }

    return true;
  });

  return sortSummaries(filtered, filters.sort);
}

/** Sorts summaries by the requested key. */
export function sortSummaries(
  summaries: ItemMarketSummary[],
  sort: SortKey
): ItemMarketSummary[] {
  const sorted = [...summaries];
  switch (sort) {
    case 'price':
      sorted.sort((a, b) => a.marketPrice - b.marketPrice);
      break;
    case 'priceDesc':
      sorted.sort((a, b) => b.marketPrice - a.marketPrice);
      break;
    case 'itemLevel':
      sorted.sort((a, b) => (b.itemLevel ?? 0) - (a.itemLevel ?? 0));
      break;
    case 'quantity':
      sorted.sort((a, b) => b.totalQuantity - a.totalQuantity);
      break;
    case 'listings':
      sorted.sort((a, b) => b.totalListings - a.totalListings);
      break;
    case 'spread':
      sorted.sort(
        (a, b) => b.maxPrice - b.marketPrice - (a.maxPrice - a.marketPrice)
      );
      break;
    case 'name':
    default:
      sorted.sort((a, b) => {
        // Items whose name could not be resolved sort last. An empty name
        // sorts before every real name, which put the handful of items that
        // upstream does not carry at the very top of the list — the first
        // screenful was all "Item #123865" while the named items were below
        // the fold.
        const nameA = a.name ?? '';
        const nameB = b.name ?? '';
        if (!nameA && nameB) return 1;
        if (nameA && !nameB) return -1;
        return nameA.localeCompare(nameB) || a.id - b.id;
      });
      break;
  }
  return sorted;
}
