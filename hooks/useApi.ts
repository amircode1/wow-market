import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { CacheManager } from '@/lib/database';
import { useEditionStore, useRegionStore, useRealmStore } from '@/store';
import { FOREVER_DEFAULT_HOUSE_ID, type GameEdition } from '@/config/editions';
import { getAuctionUnitPrice, makePriceSnapshot } from '@/lib/market-data';
import type { ItemMarketSummary, SummarizedMarket } from '@/lib/auction-trim';
import type { 
  ConnectedRealm, 
  Item, 
  ItemMedia, 
  Recipe,
  SearchResponse,
  PriceSnapshot,
  WowTokenPrice
} from '@/types';

export type ItemSearchResultItem = Item & { iconUrl?: string | null };

export interface ItemPrices {
  /** Lowest unit price among the currently active listings. */
  minPrice: number;
  maxPrice: number;
  avgPrice: number;
  medianPrice: number;
  /** Current display price: the cheapest active listing. */
  marketPrice: number;
  totalListings: number;
  totalQuantity: number;
  source: 'commodities' | 'realm';
}

type PriceAuction = {
  quantity?: number;
  unit_price?: number;
  buyout?: number;
};

/**
 * Calculate prices from the current active auction response.
 *
 * Realm AH buyouts are the price of the complete stack, while commodities
 * expose a per-item unit_price. Keeping this conversion here makes minPrice
 * the current lowest live unit listing for both auction sources.
 */
export function calculateItemPrices(
  auctions: PriceAuction[],
  source: 'commodities' | 'realm'
): ItemPrices | null {
  const prices = auctions
    .map((auction) => {
      const quantity = auction.quantity && auction.quantity > 0 ? auction.quantity : 1;
      const price = source === 'commodities'
        ? auction.unit_price
        : getAuctionUnitPrice(auction);

      return { price, quantity };
    })
    .filter((entry): entry is { price: number; quantity: number } =>
      typeof entry.price === 'number' && Number.isFinite(entry.price) && entry.price > 0
    );

  if (prices.length === 0) return null;

  const sortedPrices = prices.map(({ price }) => price).sort((a, b) => a - b);
  const minPrice = sortedPrices[0];
  const maxPrice = sortedPrices[sortedPrices.length - 1];
  const medianPrice = sortedPrices[Math.floor(sortedPrices.length / 2)];
  const totalQuantity = prices.reduce((sum, entry) => sum + entry.quantity, 0);
  const totalValue = prices.reduce((sum, entry) => sum + entry.price * entry.quantity, 0);
  const avgPrice = totalQuantity > 0 ? totalValue / totalQuantity : minPrice;

  return {
    minPrice,
    maxPrice,
    avgPrice,
    medianPrice,
    marketPrice: minPrice,
    totalListings: prices.length,
    totalQuantity,
    source,
  };
}

// Query Keys
//
// The edition is part of every market key: retail and Forever prices, names
// and histories are different data and must never share a cache entry.
export const queryKeys = {
  realms: ['realms'] as const,
  realmDetails: (id: number) => ['realms', id] as const,
  auctions: (realmId: number) => ['auctions', realmId] as const,
  commodities: ['commodities'] as const,
  foreverAuctions: (houseId: number) => ['forever-auctions', houseId] as const,
  foreverRulesets: ['forever-rulesets'] as const,
  itemDetails: (id: number) => ['items', id] as const,
  itemMedia: (id: number) => ['items', id, 'media'] as const,
  itemSearch: (query: string, page: number) => ['items', 'search', query, page] as const,
  recipe: (id: number) => ['recipes', id] as const,
  priceHistory: (itemId: number, realmId: number) => ['priceHistory', itemId, realmId] as const,
  itemPrices: (itemId: number, realmId: number) => ['itemPrices', itemId, realmId] as const,
};

// Realms
export function useRealms() {
  const { selectedRegion } = useRegionStore();
  return useQuery({
    queryKey: [...queryKeys.realms, selectedRegion],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/realms?region=${selectedRegion}`);
      if (!response.ok) throw new Error('Failed to fetch realms');
      return response.json() as Promise<ConnectedRealm[]>;
    },
    staleTime: 7 * 24 * 60 * 60 * 1000, // 7 days
    refetchOnWindowFocus: false,
  });
}

export function useRealmDetails(realmId: number) {
  const { selectedRegion } = useRegionStore();
  return useQuery({
    queryKey: [...queryKeys.realmDetails(realmId), selectedRegion],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/realms/${realmId}?region=${selectedRegion}`);
      if (!response.ok) throw new Error('Failed to fetch realm details');
      return response.json() as Promise<ConnectedRealm>;
    },
    enabled: !!realmId,
    staleTime: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
}

// Auctions
//
// Both auction routes now return pre-aggregated per-item summaries instead of
// raw listings (see lib/auction-trim.ts). The commodities payload used to be
// ~355,938 listings / ~33 MB per region; every consumer only grouped by item id
// and computed min/median/mean, so that work moved to the server.
export function useAuctionData(realmId: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.auctions(realmId), selectedRegion, selectedEdition],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/auctions/${realmId}?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch auctions');
      return response.json() as Promise<SummarizedMarket>;
    },
    enabled: !!realmId && selectedEdition === 'retail',
    staleTime: 5 * 60 * 1000, // 5 minutes
    refetchInterval: 5 * 60 * 1000, // Auto-refetch every 5 minutes
    refetchOnWindowFocus: true,
  });
}

export function useCommoditiesData(enabled = true) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.commodities, selectedRegion, selectedEdition],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/commodities?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch commodities');
      return response.json() as Promise<SummarizedMarket>;
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    enabled: enabled && selectedEdition === 'retail',
  });
}

/**
 * One WoW Forever auction house (non-stackables + commodities merged).
 *
 * Forever snapshots update roughly hourly upstream, so the client cache is
 * longer than retail's and there is no 5-minute polling churn.
 */
export function useForeverAuctions(houseId?: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition, selectedForeverHouseByRegion } = useEditionStore();
  const resolvedHouseId =
    houseId ?? selectedForeverHouseByRegion[selectedRegion] ?? FOREVER_DEFAULT_HOUSE_ID;

  return useQuery({
    queryKey: [...queryKeys.foreverAuctions(resolvedHouseId), selectedRegion],
    queryFn: async () => {
      const response = await fetch(
        `/api/blizzard/forever/auctions/${resolvedHouseId}?region=${selectedRegion}`
      );
      if (!response.ok) throw new Error('Failed to fetch Forever auctions');
      return response.json() as Promise<SummarizedMarket>;
    },
    enabled: selectedEdition === 'forever',
    staleTime: 15 * 60 * 1000,
    refetchInterval: 15 * 60 * 1000,
    refetchOnWindowFocus: true,
  });
}

/** Forever rulesets + the fixed auction-house catalogue for a region. */
export function useForeverRulesets() {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.foreverRulesets, selectedRegion],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/forever/rulesets?region=${selectedRegion}`);
      if (!response.ok) throw new Error('Failed to fetch Forever rulesets');
      return response.json() as Promise<{
        edition: GameEdition;
        region: string;
        rulesets: Array<{ id: number; name?: string; status?: string }>;
        houses: Array<{ id: number; faction: string; ruleset: string; label: string }>;
      }>;
    },
    enabled: selectedEdition === 'forever',
    staleTime: 60 * 60 * 1000,
  });
}

/** Indexes a market summary by item id for O(1) lookup. */
export function useItemPriceIndex(data: SummarizedMarket | undefined) {
  return useMemo(() => {
    const map = new Map<number, ItemMarketSummary>();
    for (const summary of data?.summaries ?? []) {
      // First entry wins so commodities keep precedence when both are merged.
      if (!map.has(summary.id)) map.set(summary.id, summary);
    }
    return map;
  }, [data]);
}

export function useWowTokenPrice() {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: ['wow-token', selectedRegion, selectedEdition],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/token?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch WoW Token price');
      return response.json() as Promise<WowTokenPrice>;
    },
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    enabled: selectedEdition === 'retail',
  });
}

// Items
export function useItemDetails(itemId: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.itemDetails(itemId), selectedRegion, selectedEdition],
    queryFn: async () => {
      try {
        const cached = await CacheManager.getCachedItem(itemId);
        if (cached) return cached;
      } catch {
        // Continue with the network request if local cache is unavailable.
      }
      const response = await fetch(`/api/blizzard/items/${itemId}?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch item details');
      const item = await response.json() as Item;
      await CacheManager.cacheItem(item).catch(() => undefined);
      return item;
    },
    enabled: !!itemId,
    staleTime: 24 * 60 * 60 * 1000, // 24 hours
  });
}

export function useItemMedia(itemId: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.itemMedia(itemId), selectedRegion, selectedEdition],
    queryFn: async () => {
      try {
        const cached = await CacheManager.getCachedItemMedia(itemId);
        if (cached) return cached;
      } catch {
        // Continue with the network request if local cache is unavailable.
      }
      const response = await fetch(`/api/blizzard/items/${itemId}/media?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch item media');
      const media = await response.json() as ItemMedia;
      await CacheManager.cacheItemMedia(itemId, media).catch(() => undefined);
      return media;
    },
    enabled: !!itemId,
    staleTime: 30 * 24 * 60 * 60 * 1000, // 30 days
  });
}

export function useItemSearch(query: string, page: number = 1) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.itemSearch(query, page), selectedRegion, selectedEdition],
    queryFn: async () => {
      const response = await fetch(`/api/blizzard/items/search?q=${encodeURIComponent(query)}&page=${page}&region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to search items');
      return response.json() as Promise<SearchResponse<ItemSearchResultItem>>;
    },
    enabled: !!query && query.length >= 2,
    staleTime: 60 * 60 * 1000, // 1 hour
  });
}

export function useInfiniteItemSearch(query: string) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  const trimmed = query.trim();
  return useInfiniteQuery({
    queryKey: [...queryKeys.itemSearch(trimmed, 1), 'infinite', selectedRegion, selectedEdition],
    queryFn: async ({ pageParam, signal }) => {
      const response = await fetch(
        `/api/blizzard/items/search?q=${encodeURIComponent(trimmed)}&page=${pageParam}&region=${selectedRegion}&edition=${selectedEdition}`,
        { signal }
      );
      if (!response.ok) throw new Error('Failed to search items');
      return response.json() as Promise<SearchResponse<ItemSearchResultItem>>;
    },
    initialPageParam: 1,
    // `pageCount` is now derived from the ranked result pool the server built,
    // so this reflects what the user can actually page through.
    getNextPageParam: (lastPage) =>
      lastPage.results.length > 0 && lastPage.page < lastPage.pageCount ? lastPage.page + 1 : undefined,
    enabled: trimmed.length >= 2,
    staleTime: 10 * 60 * 1000,
  });
}

// Recipes
export function useRecipe(recipeId: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();
  return useQuery({
    queryKey: [...queryKeys.recipe(recipeId), selectedRegion, selectedEdition],
    queryFn: async () => {
      // BUG FIX: region param was missing so recipes always came from 'us'.
      const response = await fetch(`/api/blizzard/recipes/${recipeId}?region=${selectedRegion}&edition=${selectedEdition}`);
      if (!response.ok) throw new Error('Failed to fetch recipe');
      return response.json() as Promise<Recipe>;
    },
    enabled: !!recipeId,
    staleTime: 24 * 60 * 60 * 1000, // 24 hours
  });
}

// Price History
/**
 * The price history for an item, merged from two sources.
 *
 * 1. **The server store** — the background collector writes a snapshot for
 *    every listed item every 15 minutes, and that history is shared by all
 *    visitors and survives a browser cache clear. It is the source of truth
 *    for the long-term series.
 * 2. **The browser store** — IndexedDB, written by the client-side
 *    collector. It is fresher (it updates on every page view, not every 15
 *    minutes) and covers the realm the visitor is actually looking at, so it
 *    is merged in as well.
 *
 * The two are merged on `timestamp`, so a point that exists in both is kept
 * once. When they disagree on the price, the browser's copy wins: it is the
 * more recent observation of the same instant.
 *
 * `source` selects which market the series belongs to. The two are stored
 * separately on the server because a realm's gear and the region-wide trade
 * goods are different markets with different prices.
 */
export function usePriceHistory(
  itemId: number,
  realmId: number,
  limit?: number,
  source: 'realm' | 'commodities' | 'forever' = 'realm'
) {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition, selectedForeverHouseByRegion } = useEditionStore();

  // The scope is the market the series belongs to. It has to match the
  // server's scope exactly, otherwise the two histories would never be
  // merged and the chart would only ever show one of them.
  const foreverHouseId =
    selectedForeverHouseByRegion[selectedRegion] ?? FOREVER_DEFAULT_HOUSE_ID;
  const scope =
    selectedEdition === 'forever' || source === 'forever'
      ? `${selectedRegion}:forever:${foreverHouseId}`
      : source === 'commodities'
        ? `${selectedRegion}:commodities`
        : `${selectedRegion}:realm:${realmId}`;

  return useQuery({
    queryKey: [...queryKeys.priceHistory(itemId, realmId), scope],
    queryFn: async () => {
      // The browser store is keyed by realm id and scope, so a visitor who
      // switches region or realm does not get a series stitched together
      // from two different markets.
      const local = await CacheManager.getPriceHistory(itemId, realmId, limit, scope).catch(() => []);

      // The server store is the important one, but a failure there must not
      // wipe out the local history — so it degrades to an empty list.
      const remote = await fetchServerHistory(itemId, realmId, limit, source, selectedRegion, selectedEdition);

      return mergeSnapshots(local, remote, limit);
    },
    // The commodities house is region-wide, so its history exists even when
    // no realm has been selected. The realm house obviously needs a realm.
    // Forever houses need no realm at all.
    enabled:
      !!itemId &&
      (selectedEdition === 'forever' || source === 'commodities' || source === 'forever' || !!realmId),
    // Deliberately short. This reads a local IndexedDB store that the market
    // collector writes to continuously, so a long staleTime just means a chart
    // that stays empty long after its data exists.
    staleTime: 5 * 1000,
  });
}

/**
 * Fetches the server-side history for an item.
 *
 * The endpoint is optional infrastructure: on a platform without a
 * persistent filesystem (serverless) it answers with an empty list, and on
 * a network error we simply fall back to whatever the browser has.
 */
async function fetchServerHistory(
  itemId: number,
  realmId: number,
  limit: number | undefined,
  source: 'realm' | 'commodities' | 'forever',
  region: string,
  edition: GameEdition = 'retail'
): Promise<PriceSnapshot[]> {
  try {
    const params = new URLSearchParams({
      realmId: String(realmId),
      source,
      region,
      edition,
      limit: String(limit ?? 1000),
    });
    const response = await fetch(`/api/blizzard/history/${itemId}?${params.toString()}`);
    if (!response.ok) return [];

    const payload = (await response.json()) as { snapshots?: PriceSnapshot[] };
    return Array.isArray(payload.snapshots) ? payload.snapshots : [];
  } catch {
    return [];
  }
}

/**
 * Merges two snapshot lists, newest first, one entry per timestamp.
 *
 * The first list wins on a timestamp collision, so the caller must pass the
 * preferred source first.
 */
function mergeSnapshots(
  preferred: PriceSnapshot[],
  secondary: PriceSnapshot[],
  limit?: number
): PriceSnapshot[] {
  const byTimestamp = new Map<number, PriceSnapshot>();

  for (const snapshot of secondary) {
    if (Number.isFinite(snapshot.timestamp)) byTimestamp.set(snapshot.timestamp, snapshot);
  }
  for (const snapshot of preferred) {
    if (Number.isFinite(snapshot.timestamp)) byTimestamp.set(snapshot.timestamp, snapshot);
  }

  const merged = [...byTimestamp.values()].sort((a, b) => b.timestamp - a.timestamp);
  return limit ? merged.slice(0, limit) : merged;
}
// Item Prices from Auction House (uses cached auction data)
export function useItemPrices(itemId: number) {
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const { selectedEdition } = useEditionStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  // First get the auction house data
  const {
    data: auctionHouse,
    isLoading: auctionsLoading,
    error: auctionsError,
  } = useAuctionData(selectedRealmId || 0);
  const {
    data: commodities,
    isLoading: commoditiesLoading,
    error: commoditiesError,
  } = useCommoditiesData();
  const foreverQuery = useForeverAuctions();

  // Derive prices directly from the latest auction query data. A nested
  // useQuery here used to keep a separate 5-minute cache, so a refreshed
  // auction response could leave Min Price showing an older listing.
  //
  // Both sources now arrive pre-aggregated per item, so this is a map lookup
  // instead of a filter over hundreds of thousands of listings.
  const prices = useMemo<ItemPrices | null>(() => {
    const fromSummary = (
      summary: ItemMarketSummary | undefined,
      source: 'commodities' | 'realm'
    ): ItemPrices | null => {
      if (!summary || !Number.isFinite(summary.minPrice) || summary.minPrice <= 0) return null;
      return {
        minPrice: summary.minPrice,
        maxPrice: summary.maxPrice,
        medianPrice: summary.medianPrice,
        avgPrice: summary.avgPrice,
        marketPrice: summary.marketPrice,
        totalListings: summary.totalListings,
        totalQuantity: summary.totalQuantity,
        source,
      };
    };

    if (selectedEdition === 'forever') {
      const forever = foreverQuery.data?.summaries?.find((entry) => entry.id === itemId);
      return fromSummary(forever, 'realm');
    }

    // Prefer commodities when available (trade goods are region-wide).
    const commodity = commodities?.summaries?.find((entry) => entry.id === itemId);
    if (commodity) return fromSummary(commodity, 'commodities');

    const realm = selectedRealmId
      ? auctionHouse?.summaries?.find((entry) => entry.id === itemId)
      : undefined;
    return fromSummary(realm, 'realm');
  }, [auctionHouse, commodities, foreverQuery.data, itemId, selectedRealmId, selectedEdition]);

  return {
    data: prices,
    isLoading:
      selectedEdition === 'forever'
        ? foreverQuery.isLoading
        : auctionsLoading || commoditiesLoading,
    error:
      selectedEdition === 'forever'
        ? foreverQuery.error
        : auctionsError || commoditiesError || null,
  };
}

/**
 * Individual listings for one item.
 *
 * Backed by `/api/blizzard/listings/[realmId]/[itemId]`, which returns the raw
 * listings rather than the per-item aggregates the market endpoints provide.
 * The item detail page needs them for the sellers table and the market-depth
 * histogram.
 */
export interface ItemListing {
  id: number;
  unitPrice: number;
  buyout: number;
  quantity: number;
  timeLeft: 'SHORT' | 'MEDIUM' | 'LONG' | 'VERY_LONG' | null;
  owner: string | null;
}

export interface ItemListingsResponse {
  itemId: number;
  source: 'realm' | 'commodities';
  realmId: number | null;
  totalListings: number;
  listings: ItemListing[];
  truncated: boolean;
}

export function useItemListings(itemId: number, source: 'realm' | 'commodities' = 'realm') {
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const { selectedEdition } = useEditionStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  return useQuery({
    queryKey: ['item-listings', itemId, source, selectedRealmId, selectedRegion, selectedEdition],
    queryFn: async () => {
      if (source === 'realm' && !selectedRealmId && selectedEdition === 'retail') {
        return {
          itemId,
          source,
          realmId: null,
          totalListings: 0,
          listings: [],
          truncated: false,
        } as ItemListingsResponse;
      }
      const realmSegment = source === 'realm' ? selectedRealmId : 0;
      const response = await fetch(
        `/api/blizzard/listings/${realmSegment}/${itemId}?region=${selectedRegion}&source=${source}&edition=${selectedEdition}`
      );
      if (!response.ok) throw new Error('Failed to fetch item listings');
      return response.json() as Promise<ItemListingsResponse>;
    },
    enabled: !!itemId && (selectedEdition === 'forever' || source === 'commodities' || !!selectedRealmId),
    staleTime: 5 * 60 * 1000,
  });
}

// Mutations
export function useSavePriceSnapshot() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (snapshot: PriceSnapshot) => {
      await CacheManager.savePriceSnapshot(snapshot);
    },
    onSuccess: (_, snapshot) => {
      // Invalidate price history queries
      queryClient.invalidateQueries({
        queryKey: queryKeys.priceHistory(snapshot.itemId, snapshot.realmId),
      });
    },
  });
}

export function useCacheAuctions() {
  return useMutation({
    mutationFn: async ({ realmId, auctions, timestamp }: {
      realmId: number;
      auctions: any[];
      timestamp: number;
    }) => {
      await CacheManager.cacheAuctions(realmId, auctions, timestamp);
    },
  });
}

// Utility hooks
/**
 * The icon URL for a single item.
 *
 * The render service keys its images by *file* id, not by item id, so the URL
 * cannot be built from the item id — that always produced the placeholder.
 * The item's media asset carries the real URL, which this hook resolves.
 */
export function useItemIcon(itemId: number): string | undefined {
  const { data: media } = useItemMedia(itemId);
  return (
    media?.assets?.find((asset) => asset.key.toLowerCase() === 'icon')?.value ??
    media?.assets?.[0]?.value
  );
}

/** The high-resolution variant of the same icon. */
export function useItemIconHighRes(itemId: number): string | undefined {
  const icon = useItemIcon(itemId);
  if (!icon) return undefined;
  return icon.replace('/icons/56/', '/icons/256/');
}

// Prefetch utilities
export function usePrefetchItemDetails() {
  const queryClient = useQueryClient();
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();

  return (itemId: number) => {
    queryClient.prefetchQuery({
      // BUG FIX: prefetch keys were missing the selectedRegion suffix used by
      // the main hooks, so prefetched data was never matched/reused.
      queryKey: [...queryKeys.itemDetails(itemId), selectedRegion, selectedEdition],
      queryFn: async () => {
        const cached = await CacheManager.getCachedItem(itemId);
        if (cached) return cached;

        const response = await fetch(`/api/blizzard/items/${itemId}?region=${selectedRegion}&edition=${selectedEdition}`);
        if (!response.ok) throw new Error('Failed to fetch item details');
        const item = await response.json() as Item;

        await CacheManager.cacheItem(item);
        return item;
      },
      staleTime: 24 * 60 * 60 * 1000,
    });
  };
}

export function usePrefetchItemMedia() {
  const queryClient = useQueryClient();
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();

  return (itemId: number) => {
    queryClient.prefetchQuery({
      // BUG FIX: include selectedRegion in the key to match useItemMedia.
      queryKey: [...queryKeys.itemMedia(itemId), selectedRegion, selectedEdition],
      queryFn: async () => {
        const cached = await CacheManager.getCachedItemMedia(itemId);
        if (cached) return cached;

        const response = await fetch(`/api/blizzard/items/${itemId}/media?region=${selectedRegion}&edition=${selectedEdition}`);
        if (!response.ok) throw new Error('Failed to fetch item media');
        const media = await response.json() as ItemMedia;

        await CacheManager.cacheItemMedia(itemId, media);
        return media;
      },
      staleTime: 30 * 24 * 60 * 60 * 1000,
    });
  };
}
