import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { useEditionStore, useRegionStore, useRealmStore } from '@/store';
import { useAuctionData, useCommoditiesData, useForeverAuctions } from '@/hooks/useApi';
import { useItemIcons } from '@/hooks/useItemIcons';
import { useMarketDataCollector } from '@/hooks/useMarketDataCollector';
import { CacheManager } from '@/lib/database';
import { blizzardAPI } from '@/lib/blizzard-api';
import type { Item } from '@/types';
import type { ItemMarketSummary, CategorySummary } from '@/lib/auction-trim';
import type { BlizzardRegion } from '@/config/blizzard';

/**
 * Stable empty collections.
 *
 * A fresh `[]` or `{}` literal on every render is what caused the dashboard to
 * re-render wholesale on each market refresh: these values end up either in a
 * `useEffect` dep array (retriggering the collector's effect forever) or as
 * props to a memoized child (defeating the memo comparison). Module-level
 * constants give them a stable identity.
 */
const EMPTY_SUMMARIES: ItemMarketSummary[] = [];
const EMPTY_MOVERS: TopMover[] = [];
const EMPTY_PRICE_MOVERS: PriceMover[] = [];
const EMPTY_NAMES = new Map<number, string>();
const EMPTY_CATEGORIES: CategorySummary[] = [];
const EMPTY_TRADED: TradedItem[] = [];

/** How many movers to show per list. */
const MOVER_LIMIT = 5;
/** How many trending cards to show. */
const TRENDING_LIMIT = 3;
/** How many items to hydrate details/names for. */
const CANDIDATE_LIMIT = 12;

/**
 * Percentage change between two prices.
 *
 * Returns null rather than NaN/Infinity when there is no usable baseline, so
 * callers filter instead of rendering "NaN%".
 */
function percentChange(current: number, previous: number): number | null {
  if (!(current > 0) || !(previous > 0)) return null;
  const change = ((current - previous) / previous) * 100;
  return Number.isFinite(change) ? change : null;
}

export interface DashboardStats {
  totalItems: number;
  totalAuctions: number;
  marketValue: number;
  /** Distinct sellers. Blizzard does not expose seller ids on every listing. */
  activeSellers: number | null;
  /** Total quantity of all listed units. */
  totalQuantity: number;
  /** Number of distinct item categories with listings. */
  categoryCount: number;
}
/** A mover as stored, before the name/icon are resolved for display. */
export interface PriceMover { id: number; price: number; volume: number; change: number; }
export interface TopMover extends PriceMover { name: string; icon?: string; }
/** An item ranked by traded volume. */
export interface TradedItem {
  id: number;
  name: string;
  marketPrice: number;
  totalQuantity: number;
  totalListings: number;
  quality?: string;
}
export interface DashboardData {
  stats: DashboardStats | null;
  topGainers: TopMover[];
  topLosers: TopMover[];
  trending: TopMover[];
  /**
   * True once at least one *previous* snapshot exists for the realm, i.e. once
   * a real percentage change can be computed. The movers widgets show their
   * "No data available" state until this flips.
   */
  hasHistory: boolean;
  isLoading: boolean;
  error: string | null;
  /** Per-category rollup, computed server-side. */
  categories: CategorySummary[];
  /** The most-traded items by quantity. */
  mostTraded: TradedItem[];
  /** The most-traded items by number of listings. */
  mostListed: TradedItem[];
  /** Server timestamp of the market snapshot currently displayed. */
  updatedAt: number | null;
  /**
   * The selected region.
   *
   * The dashboard needs it to look up the realm: the realm is stored per
   * region, so "is a realm selected?" is
   * `selectedRealmByRegion[selectedRegion]`.
   */
  selectedRegion: BlizzardRegion;
  /** The selected realm id per region. */
  selectedRealmByRegion: Record<BlizzardRegion, number | null>;
  /** The realm id for the selected region, or null when none is selected. */
  selectedRealmId: number | null;
  /**
   * True once the persisted realm selection has been read from storage.
   *
   * Until it flips, "no realm" only means "not read yet", so the dashboard
   * must not show its empty state.
   */
  hasHydrated: boolean;
}

export function useDashboardData(): DashboardData {
  // Narrow selectors: subscribing to the whole store re-rendered the entire
  // dashboard whenever any unrelated field changed (e.g. pushing a toast).
  const selectedRegion = useRegionStore((state) => state.selectedRegion);
  const selectedRealmByRegion = useRealmStore((state) => state.selectedRealmByRegion);
  const hasHydrated = useRealmStore((state) => state.hasHydrated);
  const selectedRealmId = selectedRealmByRegion[selectedRegion];
  const selectedEdition = useEditionStore((state) => state.selectedEdition);
  const isForever = selectedEdition === 'forever';

  const auctionsQuery = useAuctionData(selectedRealmId || 0);
  const commoditiesQuery = useCommoditiesData(Boolean(selectedRealmId));
  const foreverQuery = useForeverAuctions();
  // The route now returns per-item summaries rather than raw listings, so
  // these aggregates are already computed server-side. In Forever mode the
  // market is the selected house; retail uses the realm house.
  const summaries = isForever
    ? (foreverQuery.data?.summaries ?? EMPTY_SUMMARIES)
    : (auctionsQuery.data?.summaries ?? EMPTY_SUMMARIES);
  const commoditySummaries = useMemo(
    () => commoditiesQuery.data?.summaries ?? EMPTY_SUMMARIES,
    [commoditiesQuery.data?.summaries]
  );
  const hasRealm = isForever ? true : Boolean(selectedRealmId);

  // The collector still needs raw listings to build price snapshots, so it
  // keeps using the summary's per-item totals as its input.
  const collectorInput = useMemo(
    () =>
      summaries.map((summary) => ({
        id: summary.id,
        item: { id: summary.id },
        quantity: summary.totalQuantity,
        buyout: Math.round(summary.minPrice * Math.max(summary.totalQuantity, 1)),
        time_left: 'LONG' as const,
      })),
    [summaries]
  );
  const collectorState = useMarketDataCollector({
    realmId: selectedRealmId,
    auctions: collectorInput,
    // Trade goods frequently have no realm listings, so the collector also needs
    // commodities — otherwise their price charts never get a data point.
    commodities: commoditySummaries,
    enabled: hasRealm && !isForever,
  });
  const lastCollectedAt = collectorState.lastCollectedAt;

  const stats = useMemo(() => {
    const marketValue = summaries.reduce(
      (sum, summary) => sum + summary.marketPrice * summary.totalQuantity,
      0
    );
    const totalAuctions = summaries.reduce((sum, summary) => sum + summary.totalListings, 0);
    const totalQuantity = summaries.reduce((sum, summary) => sum + summary.totalQuantity, 0);
    const categoryCount = new Set(
      summaries.map((summary) => summary.category ?? 'misc')
    ).size;
    return {
      totalItems: summaries.length,
      totalAuctions,
      marketValue,
      // Blizzard does not expose a seller id on every listing, so a distinct
      // seller count cannot be computed reliably from the aggregate payload.
      activeSellers: null,
      totalQuantity,
      categoryCount,
    };
  }, [summaries]);

  /**
   * Stale-while-revalidate.
   *
   * Persist the aggregates so a revisit paints real numbers on the first frame
   * instead of skeletons, then let the network response overwrite them.
   */
  useEffect(() => {
    if (isForever || !selectedRealmId || summaries.length === 0) return;
    const topByVolume = [...summaries]
      .filter((summary) => summary.marketPrice > 0)
      .sort((a, b) => b.totalQuantity - a.totalQuantity)
      .slice(0, CANDIDATE_LIMIT)
      .map((summary) => ({
        id: summary.id,
        price: summary.marketPrice,
        volume: summary.totalQuantity,
      }));

    void CacheManager.cacheMarketSummary({
      realmId: selectedRealmId,
      totalItems: summaries.length,
      totalAuctions: summaries.reduce((sum, summary) => sum + summary.totalListings, 0),
      marketValue: summaries.reduce(
        (sum, summary) => sum + summary.marketPrice * summary.totalQuantity,
        0
      ),
      topItems: topByVolume,
    });
  }, [selectedRealmId, summaries]);

  /** Last known aggregates, shown until the network responds. */
  const cachedSummary = useQuery({
    queryKey: ['market-summary-cache', selectedRealmId],
    queryFn: () => CacheManager.getCachedMarketSummary(selectedRealmId!),
    enabled: hasRealm && !isForever,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const isNetworkReady = isForever
    ? Boolean(foreverQuery.data)
    : hasRealm && Boolean(auctionsQuery.data);
  const displayStats =
    stats && isNetworkReady
      ? stats
      : cachedSummary.data
      ? {
          totalItems: cachedSummary.data.totalItems,
          totalAuctions: cachedSummary.data.totalAuctions,
          marketValue: cachedSummary.data.marketValue,
          activeSellers: null,
          totalQuantity: 0,
          categoryCount: 0,
        }
      : null;

  /**
   * Items ranked by traded volume (quantity) and by listing count.
   *
   * The summaries now carry the item name, so no extra detail request is
   * needed to label them — the dashboard used to hydrate a dozen items just
   * to print their names.
   */
  const { mostTraded, mostListed } = useMemo(() => {
    const toTraded = (summary: (typeof summaries)[number]): TradedItem => ({
      id: summary.id,
      name: summary.name ?? `Item #${summary.id}`,
      marketPrice: summary.marketPrice,
      totalQuantity: summary.totalQuantity,
      totalListings: summary.totalListings,
      quality: summary.quality,
    });

    const byQuantity = summaries
      .filter((summary) => summary.totalQuantity > 0 && summary.marketPrice > 0)
      .sort((a, b) => b.totalQuantity - a.totalQuantity)
      .slice(0, 10)
      .map(toTraded);

    const byListings = summaries
      .filter((summary) => summary.totalListings > 0 && summary.marketPrice > 0)
      .sort((a, b) => b.totalListings - a.totalListings)
      .slice(0, 10)
      .map(toTraded);

    return { mostTraded: byQuantity, mostListed: byListings };
  }, [summaries]);

  /** item id -> { marketPrice, volume }, derived from the server summaries. */
  const grouped = useMemo(() => {
    const map = new Map<number, { price: number; volume: number }>();
    for (const summary of summaries) {
      if (!summary.minPrice || summary.minPrice <= 0) continue;
      // `marketPrice` is the going rate (cheapest live listing), which is what
      // the item detail panel shows. Using it here keeps the movers list
      // consistent with the price shown everywhere else.
      map.set(summary.id, { price: summary.marketPrice, volume: summary.totalQuantity });
    }
    return map;
  }, [summaries]);

  const candidates = useMemo(
    () =>
      [...grouped.entries()]
        .map(([id, value]) => ({ id, price: value.price, volume: value.volume }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, CANDIDATE_LIMIT),
    [grouped]
  );

  /**
   * Trending seeds from the cache on a cold load so the widget shows real items
   * while the network is still in flight. Already newest-first, so no sort.
   */
  const trendingCandidates = useMemo(() => {
    if (candidates.length > 0) return candidates.slice(0, TRENDING_LIMIT);
    return (cachedSummary.data?.topItems ?? EMPTY_PRICE_MOVERS).slice(0, TRENDING_LIMIT);
  }, [candidates, cachedSummary.data?.topItems]);

  /**
   * Percentage movers, compared against the previous collected snapshot.
   *
   * The key deliberately excludes `auctionsQuery.data`. Embedding the whole
   * market payload meant every 5-minute refetch produced a new key, forcing a
   * full recompute and fresh array identities for the movers lists. Keying on
   * `lastCollectedAt` ties the recompute to an actual new collection instead.
   */
  const moversQuery = useQuery({
    queryKey: ['market-movers', selectedRegion, selectedRealmId, selectedEdition, lastCollectedAt],
    queryFn: async () => {
      if (!isForever && !selectedRealmId) return { gainers: [], losers: [], hasHistory: false };

      // The scope has to match the market the dashboard is showing, or a
      // realm price would be compared against a region-wide commodity price.
      // Forever movers compare against the server-side Forever history.
      if (isForever) return { gainers: [], losers: [], hasHistory: false };
      const scope = `${selectedRegion}:realm:${selectedRealmId}`;
      const snapshotsByItem = await CacheManager.getLatestSnapshotsByItem(
        selectedRealmId!,
        scope
      );
      let itemsWithHistory = 0;

      const movers = [...grouped.entries()].flatMap(([id, value]) => {
        const currentPrice = value.price;
        const snapshots = snapshotsByItem.get(id) ?? [];
        if (snapshots.length < 2) return [];

        // `getLatestSnapshotsByItem` returns newest-first. If the newest
        // snapshot already equals the live price then it *is* the current
        // reading, not a baseline, so step back one more.
        const latest = snapshots[0];
        const previous =
          latest && Math.round(latest.marketPrice) === Math.round(currentPrice)
            ? snapshots[1]
            : latest;
        if (!previous) return [];

        const change = percentChange(currentPrice, previous.marketPrice);
        if (change === null) return [];

        itemsWithHistory += 1;
        return [{ id, price: currentPrice, volume: value.volume, change }];
      });

      return {
        gainers: movers
          .filter((item) => item.change > 0)
          .sort((a, b) => b.change - a.change)
          .slice(0, MOVER_LIMIT),
        losers: movers
          .filter((item) => item.change < 0)
          .sort((a, b) => a.change - b.change)
          .slice(0, MOVER_LIMIT),
        hasHistory: itemsWithHistory > 0,
      };
    },
    enabled: !isForever && hasRealm && Boolean(auctionsQuery.data) && lastCollectedAt !== null,
    staleTime: 60 * 1000,
  });

  const itemCandidates = useMemo(() => {
    const moverCandidates = [
      ...(moversQuery.data?.gainers ?? EMPTY_MOVERS),
      ...(moversQuery.data?.losers ?? EMPTY_MOVERS),
    ];
    return [
      ...new Map([...trendingCandidates, ...moverCandidates].map((item) => [item.id, item])).values(),
    ];
  }, [trendingCandidates, moversQuery.data?.gainers, moversQuery.data?.losers]);

  const itemQueries = useQueries({
    queries: itemCandidates.map((item) => ({
      queryKey: ['dashboard-item', selectedRegion, selectedEdition, item.id],
      queryFn: async () => {
        try {
          const cached = await CacheManager.getCachedItem(item.id);
          if (cached) return cached;
        } catch {
          // Continue with the network request if local cache is unavailable.
        }
        const response = await fetch(`/api/blizzard/items/${item.id}?region=${selectedRegion}&edition=${selectedEdition}`);
        if (!response.ok) throw new Error('Failed to fetch item details');
        return response.json() as Promise<Item>;
      },
      staleTime: 24 * 60 * 60 * 1000,
      enabled: hasRealm,
    })),
  });

  const itemNames = useMemo(() => {
    if (itemCandidates.length === 0) return EMPTY_NAMES;
    const map = new Map<number, string>();
    itemCandidates.forEach((item, index) => {
      map.set(item.id, itemQueries[index]?.data?.name ?? `Item #${item.id}`);
    });
    return map;
  }, [itemCandidates, itemQueries]);

  /**
   * The icons for the items shown in the movers and trending widgets.
   *
   * The render service keys its images by *file* id, not by item id, so an
   * icon URL cannot be built from the item id alone — the old code did
   * exactly that and every widget rendered the placeholder. The summaries
   * carry the file id once the background crawl has resolved it; the rest are
   * fetched in one batch request.
   */
  const iconFileIds = useMemo(() => {
    const map = new Map<number, number>();
    for (const summary of summaries) {
      if (summary.fileDataId) map.set(summary.id, summary.fileDataId);
    }
    return map;
  }, [summaries]);

  const iconUrls = useItemIcons(
    useMemo(() => itemCandidates.map((item) => item.id), [itemCandidates]),
    iconFileIds
  );

  const trending = useMemo(
    () =>
      trendingCandidates.map((item) => ({
        id: item.id,
        name: itemNames.get(item.id) ?? `Item #${item.id}`,
        price: item.price,
        change: 0,
        volume: item.volume,
        icon: iconUrls[String(item.id)] ?? blizzardAPI.getItemIconUrl(item.id),
      })),
    [trendingCandidates, itemNames, iconUrls]
  );

  const withNames = useMemo(() => {
    // The movers query returns bare `{ id, price, volume, change }` records;
    // the name and icon are resolved here from the hydrated item queries.
    const decorate = (items: PriceMover[]): TopMover[] =>
      items.map((item) => ({
        ...item,
        name: itemNames.get(item.id) ?? `Item #${item.id}`,
        icon: iconUrls[String(item.id)] ?? blizzardAPI.getItemIconUrl(item.id),
      }));

    return {
      topGainers: decorate(moversQuery.data?.gainers ?? EMPTY_PRICE_MOVERS),
      topLosers: decorate(moversQuery.data?.losers ?? EMPTY_PRICE_MOVERS),
    };
  }, [itemNames, iconUrls, moversQuery.data?.gainers, moversQuery.data?.losers]);

  return {
    stats: displayStats,
    topGainers: withNames.topGainers,
    topLosers: withNames.topLosers,
    trending: hasRealm ? trending : EMPTY_MOVERS,
    hasHistory: moversQuery.data?.hasHistory ?? false,
    isLoading: isForever
      ? foreverQuery.isLoading
      : hasRealm && (auctionsQuery.isLoading || moversQuery.isLoading),
    error: isForever
      ? ((foreverQuery.error as Error | null)?.message ?? null)
      : hasRealm
        ? ((auctionsQuery.error as Error | null)?.message ?? null)
        : null,
    categories: hasRealm
      ? ((isForever ? foreverQuery.data?.categories : auctionsQuery.data?.categories) ?? EMPTY_CATEGORIES)
      : EMPTY_CATEGORIES,
    mostTraded: hasRealm ? mostTraded : EMPTY_TRADED,
    mostListed: hasRealm ? mostListed : EMPTY_TRADED,
    updatedAt: (isForever ? foreverQuery.data?.generatedAt : auctionsQuery.data?.generatedAt) ?? null,
    selectedRegion,
    selectedRealmByRegion,
    selectedRealmId: selectedRealmId ?? null,
    hasHydrated,
  };
}
