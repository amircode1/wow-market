'use client';

import * as React from 'react';
import { Filter, Star, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ItemSearchBox } from '@/components/items/ItemSearchBox';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { FilterChips, FilterSidebar } from '@/components/filters/FilterSidebar';
import { Suspense } from 'react';
import { useInfiniteItemSearch, useItemPrices, useAuctionData, useCommoditiesData, useForeverAuctions } from '@/hooks/useApi';
import { useItemIcons } from '@/hooks/useItemIcons';
import { useDebouncedValue } from '@/hooks/useItemSearch';
import { highlightMatch } from '@/lib/highlight';
import { useWatchlist } from '@/lib/storage';
import { useEditionStore, useRealmStore, useRegionStore } from '@/store';
import { cn, getQualityColor } from '@/lib/utils';
import { GoldAmount } from '@/components/ui/GoldAmount';
import {
  applyFilters,
  DEFAULT_FILTERS,
  filtersToParams,
  hasActiveFilters,
  parseFiltersFromParams,
  type MarketFilters,
} from '@/lib/market-filters';
import type { ItemMarketSummary } from '@/lib/auction-trim';

const EMPTY_SUMMARIES: ItemMarketSummary[] = [];

/** How many market rows are shown per page. */
const PAGE_SIZE = 50;

export default function ItemsPage() {
  return (
    <Suspense fallback={<DashboardLoadingState />}>
      <ItemsPageContent />
    </Suspense>
  );
}

function ItemsPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  /**
   * The URL is the single source of truth for the committed query.
   *
   * An earlier version kept a separate `debouncedQuery` state and synced it
   * both ways with the URL. On mount that raced: the seed effect set the query
   * from `?search=`, while the sync effect simultaneously saw an empty state
   * and pushed `/items`, wiping the user's query before it ever ran a search.
   * Deriving the committed value from `searchParams` removes the loop entirely.
   */
  const committedQuery = (searchParams.get('search') || '').trim();

  /**
   * The filter state lives in the URL too, so a filtered view can be shared
   * and survives a reload.
   */
  const filters = React.useMemo(
    () => parseFiltersFromParams(searchParams),
    [searchParams]
  );

  // Only the text box needs local state; it re-seeds from the URL on navigation.
  const [inputValue, setInputValue] = React.useState(committedQuery);
  const lastSeededQuery = React.useRef(committedQuery);

  React.useEffect(() => {
    if (committedQuery !== lastSeededQuery.current) {
      lastSeededQuery.current = committedQuery;
      setInputValue(committedQuery);
    }
  }, [committedQuery]);

  const [selectedItemId, setSelectedItemId] = React.useState<number | null>(null);
  const [page, setPage] = React.useState(0);
  const { watchlist, addToWatchlist, removeFromWatchlist, isInWatchlist } = useWatchlist();
  const {
    data: searchPages,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
  } = useInfiniteItemSearch(committedQuery);
  const { selectedEdition } = useEditionStore();
  const isForever = selectedEdition === 'forever';
  const { data: auctionHouse } = useAuctionData(selectedRealmId || 0);
  const { data: commodities } = useCommoditiesData();
  const { data: foreverHouse } = useForeverAuctions();

  // Straight debounce. The old `endsWith(' ')` guard silently swallowed the
  // update whenever the timer happened to fire on a trailing space, which made
  // pasted multi-word queries never search.
  const debouncedInput = useDebouncedValue(inputValue, 300);

  /**
   * Writes the filters back to the URL.
   *
   * The sort is part of the filter state, so it rides along in the same
   * query string.
   */
  const applyFilterChange = React.useCallback(
    (next: MarketFilters) => {
      const params = filtersToParams(next);
      const query = params.toString();
      router.replace(query ? `/items?${query}` : '/items', { scroll: false });
      setPage(0);
    },
    [router]
  );

  React.useEffect(() => {
    const trimmed = debouncedInput.trim();
    if (trimmed === committedQuery) return;
    lastSeededQuery.current = trimmed;

    const params = filtersToParams({ ...filters, search: trimmed });
    const query = params.toString();
    router.replace(query ? `/items?${query}` : '/items', { scroll: false });
  }, [debouncedInput, committedQuery, filters, router]);

  const handleSearch = (query: string) => {
    setInputValue(query);
    const trimmed = query.trim();
    lastSeededQuery.current = trimmed;

    const params = filtersToParams({ ...filters, search: trimmed });
    const queryString = params.toString();
    router.replace(queryString ? `/items?${queryString}` : '/items', { scroll: false });
  };

  const handleWatchlistToggle = (itemId: number) => {
    if (isInWatchlist(itemId)) {
      removeFromWatchlist(itemId);
      return;
    }
    // The row carries the name and quality already — no detail request needed.
    const row = filteredResults.find((result) => result.id === itemId);
    addToWatchlist(itemId, undefined, undefined, {
      name: row?.name,
      iconUrl: null,
      quality: row?.quality,
      itemClass: row?.itemClass,
    });
  };

  const listedItemIds = React.useMemo(() => new Set([
    // Both sources are per-item summaries, so the id list is the whole payload.
    ...(auctionHouse?.summaries ?? []).map((summary) => summary.id),
    ...(commodities?.summaries ?? []).map((summary) => summary.id),
    ...(foreverHouse?.summaries ?? []).map((summary) => summary.id),
  ]), [auctionHouse?.summaries, commodities?.summaries, foreverHouse?.summaries]);

  /**
   * The market rows: every item currently listed on the auction house.
   *
   * This is the *market* view — it shows what is actually for sale right now,
   * which is what the filters operate on. The name search above is a separate
   * catalogue lookup, and the two are merged below.
   */
  const marketRows = React.useMemo(() => {
    // In Forever mode the market is the selected house alone; retail merges
    // the realm house with the region-wide commodities house.
    const summaries = isForever
      ? [...(foreverHouse?.summaries ?? EMPTY_SUMMARIES)]
      : [
          ...(commodities?.summaries ?? EMPTY_SUMMARIES),
          ...(auctionHouse?.summaries ?? EMPTY_SUMMARIES),
        ];

    // Deduplicate by id, keeping the cheapest price across both sources.
    const byId = new Map<number, ItemMarketSummary>();
    for (const summary of summaries) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }

    return applyFilters([...byId.values()], filters);
  }, [commodities?.summaries, auctionHouse?.summaries, foreverHouse?.summaries, filters, isForever]);

  const searchResults = React.useMemo(() => {
    const allResults = searchPages?.pages.flatMap((page) => page.results) ?? [];
    const uniqueResults = [...new Map(allResults.map((item) => [item.id, item])).values()];
    // Apply the same filters to the catalogue results, so a search and a
    // market filter compose instead of fighting each other.
    return applyFilters(
      uniqueResults.map((item) => ({
        id: item.id,
        minPrice: 0,
        marketPrice: 0,
        avgPrice: 0,
        medianPrice: 0,
        maxPrice: 0,
        totalListings: 0,
        totalQuantity: 0,
        name: item.name,
        quality: item.quality?.name,
        itemClass: item.item_class?.name,
        itemSubclass: item.item_subclass?.name,
        itemLevel: item.level,
        requiredLevel: item.required_level,
        isStackable: item.is_stackable,
        maxCount: item.max_count,
      })),
      filters
    );
  }, [searchPages?.pages, filters]);

  /**
   * The visible list: the market rows when browsing the market, the search
   * results when a catalogue query is active.
   */
  const filteredResults = React.useMemo(() => {
    if (committedQuery) {
      return searchResults.map((summary) => ({
        ...summary,
        // Prices come from the market rows when the item is listed there.
        marketPrice:
          marketRows.find((row) => row.id === summary.id)?.marketPrice ?? 0,
        totalListings:
          marketRows.find((row) => row.id === summary.id)?.totalListings ?? 0,
        totalQuantity:
          marketRows.find((row) => row.id === summary.id)?.totalQuantity ?? 0,
      }));
    }
    return marketRows;
  }, [committedQuery, searchResults, marketRows]);

  const resultCount = committedQuery
    ? (searchPages?.pages[0]?.resultCount ?? filteredResults.length)
    : filteredResults.length;

  const visibleRows = filteredResults.slice(0, (page + 1) * PAGE_SIZE);
  const hasMoreRows = filteredResults.length > visibleRows.length;

  /**
   * The icons for the visible rows.
   *
   * Rows whose icon the server has already resolved carry their `fileDataId`,
   * so they cost no request at all; only the rest are fetched, in one batch
   * request for the whole page instead of one request per row.
   */
  const iconFileIds = React.useMemo(() => {
    const map = new Map<number, number>();
    for (const row of visibleRows) {
      if (row.fileDataId) map.set(row.id, row.fileDataId);
    }
    return map;
  }, [visibleRows]);

  const icons = useItemIcons(visibleRows.map((row) => row.id), iconFileIds);

  const selectedItem = filteredResults.find((item) => item.id === selectedItemId) ?? null;
  const selectedItemPrices = useItemPrices(selectedItem?.id ?? 0);

  /** The item classes present in the market, for the filter dropdown. */
  const availableClasses = React.useMemo(() => {
    const classes = new Set<string>();
    for (const summary of marketRows) {
      if (summary.itemClass) classes.add(summary.itemClass);
    }
    return Array.from(classes).sort();
  }, [marketRows]);

  const loadMoreRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || !hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) fetchNextPage();
      },
      { rootMargin: '480px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  /** Copies a shareable link to the current filtered view. */
  const handleShareView = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link to this view copied');
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Market Browser"
          description="Search and filter everything listed on the auction house"
          actions={
            <div className="flex w-full items-center gap-2 sm:w-96">
              <ItemSearchBox
                value={inputValue}
                onValueChange={setInputValue}
                onSubmit={handleSearch}
                placeholder="Search items..."
                inputClassName="h-9"
              />
            </div>
          }
        />
      }
      sidebar={
        <FilterSidebar
          filters={filters}
          onChange={applyFilterChange}
          availableClasses={availableClasses}
        />
      }
      panelOpen={!!selectedItem}
      panel={
        selectedItem ? (
          <div className="space-y-4">
            <div className="border-b p-4">
              <div className="flex items-start gap-3">
                <Image
                  src={icons[String(selectedItem.id)] ?? '/item-placeholder.svg'}
                  alt={selectedItem.name || 'Item'}
                  width={48}
                  height={48}
                  className="rounded"
                  unoptimized
                />
                <div className="min-w-0 flex-1">
                  <h2
                    className="line-clamp-2 text-lg font-bold"
                    style={{ color: getQualityColor(selectedItem.quality ?? 'COMMON') }}
                  >
                    {selectedItem.name || 'Unknown Item'}
                  </h2>
                  <p className="text-xs text-text-secondary">
                    Level {selectedItem.itemLevel ?? 'N/A'} • {selectedItem.itemClass || 'Unknown'}
                  </p>
                </div>
              </div>
            </div>
            <Card className="mx-4">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Market Price</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {selectedItemPrices.isLoading ? (
                  <div className="text-sm text-text-secondary">Loading prices...</div>
                ) : selectedItemPrices.data ? (
                  <>
                    <div className="gold-text text-3xl font-bold">
                      <GoldAmount copper={selectedItemPrices.data.marketPrice} />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded bg-surface p-2">
                        <div className="text-text-secondary">Min</div>
                        <div className="font-semibold">
                          <GoldAmount copper={selectedItemPrices.data.minPrice} />
                        </div>
                      </div>
                      <div className="rounded bg-surface p-2">
                        <div className="text-text-secondary">Avg</div>
                        <div className="font-semibold">
                          <GoldAmount copper={selectedItemPrices.data.avgPrice} />
                        </div>
                      </div>
                      <div className="rounded bg-surface p-2">
                        <div className="text-text-secondary">Listings</div>
                        <div className="font-semibold">
                          {selectedItemPrices.data.totalListings}
                        </div>
                      </div>
                      <div className="rounded bg-surface p-2">
                        <div className="text-text-secondary">Qty</div>
                        <div className="font-semibold">
                          {selectedItemPrices.data.totalQuantity.toLocaleString()}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-sm text-text-secondary">No live price data available.</div>
                )}
              </CardContent>
            </Card>
            <div className="space-y-2 px-4">
              <Button className="w-full" asChild>
                <Link href={`/items/${selectedItem.id}`}>View Details</Link>
              </Button>
              <Button
                className="w-full"
                variant="outline"
                onClick={() => selectedItem && handleWatchlistToggle(selectedItem.id)}
              >
                <Star className="mr-2 h-4 w-4" />
                {selectedItem && isInWatchlist(selectedItem.id)
                  ? 'Remove from Watchlist'
                  : 'Add to Watchlist'}
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          {/* Summary + share */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-text-secondary">
              {isLoading
                ? 'Loading market data...'
                : committedQuery
                  ? `Showing ${filteredResults.length} of ${resultCount} catalogue results`
                  : `Showing ${filteredResults.length.toLocaleString()} listed items`}
            </div>
            <div className="flex items-center gap-2">
              {hasActiveFilters(filters) && (
                <Badge variant="secondary">
                  {Object.keys(filtersToParams(filters)).length} filters active
                </Badge>
              )}
              <Button variant="outline" size="sm" onClick={handleShareView}>
                Share view
              </Button>
            </div>
          </div>

          {/* Active filter chips */}
          <FilterChips filters={filters} onChange={applyFilterChange} />

          {isLoading && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <Card key={i}>
                  <CardContent className="pt-6">
                    <div className="mb-4 h-12 animate-pulse rounded bg-surface" />
                    <div className="mb-2 h-4 w-3/4 animate-pulse rounded bg-surface" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-surface" />
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {error && (
            <Card>
              <CardContent className="pt-6">
                <div className="mb-2 text-destructive">Could not load item results.</div>
                <Button variant="outline" onClick={() => window.location.reload()}>
                  Try Again
                </Button>
              </CardContent>
            </Card>
          )}

          {!isLoading && !error && visibleRows.length > 0 ? (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {visibleRows.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'group flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-surface',
                    selectedItem?.id === item.id && 'bg-primary/5'
                  )}
                  onClick={() => setSelectedItemId(item.id)}
                >
                  <Image
                    src={icons[String(item.id)] ?? '/item-placeholder.svg'}
                    alt=""
                    width={40}
                    height={40}
                    className="rounded"
                    unoptimized
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-sm font-medium"
                      style={{ color: getQualityColor(item.quality ?? 'COMMON') }}
                    >
                      {committedQuery
                        ? highlightMatch(item.name || 'Unknown Item', committedQuery)
                        : item.name || `Item #${item.id}`}
                    </div>
                    <div className="truncate text-xs text-text-secondary">
                      {item.itemClass || 'Unknown'}
                      {item.itemSubclass ? ` • ${item.itemSubclass}` : ''}
                      {item.itemLevel ? ` • Level ${item.itemLevel}` : ''}
                      {item.totalListings ? ` • ${item.totalListings} listings` : ''}
                    </div>
                  </div>
                  {listedItemIds.has(item.id) && (
                    <Badge
                      variant="outline"
                      className="hidden shrink-0 border-success/40 text-success md:inline-flex"
                    >
                      Listed
                    </Badge>
                  )}
                  <div className="hidden shrink-0 sm:block">
                    {item.marketPrice > 0 ? (
                      <ItemMiniPrice itemId={item.id} />
                    ) : (
                      <span className="text-xs text-text-secondary">Not listed</span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleWatchlistToggle(item.id);
                    }}
                    className={cn('shrink-0', isInWatchlist(item.id) && 'text-warning')}
                  >
                    <Star className={cn('h-4 w-4', isInWatchlist(item.id) && 'fill-current')} />
                    <span className="sr-only">Toggle watchlist</span>
                  </Button>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/items/${item.id}`}>Details</Link>
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            !isLoading && !error && (
              <Card>
                <CardContent className="pt-10 text-center">
                  <div className="mb-4 text-6xl">
                    {hasActiveFilters(filters) ? <Filter className="mx-auto h-12 w-12" /> : '🔍'}
                  </div>
                  <h3 className="mb-2 text-xl font-semibold">
                    {hasActiveFilters(filters)
                      ? 'No Items Match These Filters'
                      : committedQuery
                        ? 'No Items Found'
                        : 'No Market Data Yet'}
                  </h3>
                  <p className="mb-6 text-text-secondary">
                    {hasActiveFilters(filters)
                      ? 'Try widening the price range or removing a filter.'
                      : committedQuery
                        ? 'Try another item name or remove a filter.'
                        : 'Select a realm to load live auction house data.'}
                  </p>
                  <div className="flex justify-center gap-2">
                    {hasActiveFilters(filters) && (
                      <Button variant="outline" onClick={() => applyFilterChange(DEFAULT_FILTERS)}>
                        Reset Filters
                      </Button>
                    )}
                    <Button variant="outline" asChild>
                      <Link href="/watchlist">View Watchlist</Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          )}

          {/* Pagination */}
          {visibleRows.length > 0 && (
            <div className="flex items-center justify-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                disabled={page === 0}
              >
                <X className="mr-1.5 h-3.5 w-3.5 rotate-45" />
                Previous
              </Button>
              <span className="text-sm text-text-secondary">
                Page {page + 1} of {Math.max(1, Math.ceil(filteredResults.length / PAGE_SIZE))}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((current) => current + 1)}
                disabled={!hasMoreRows}
              >
                Next
              </Button>
            </div>
          )}

          {searchPages && (
            <div
              ref={loadMoreRef}
              className="flex min-h-12 items-center justify-center text-sm text-text-secondary"
            >
              {isFetchingNextPage
                ? 'Loading more items...'
                : hasNextPage
                  ? 'Scroll to load more'
                  : 'End of results'}
            </div>
          )}
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

function DashboardLoadingState() {
  return (
    <div className="p-8">
      <div className="mb-6 h-8 w-64 animate-pulse rounded bg-surface" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded bg-surface" />
        ))}
      </div>
    </div>
  );
}

function ItemMiniPrice({ itemId }: { itemId: number }) {
  const { data, isLoading } = useItemPrices(itemId);

  if (isLoading) {
    return <span className="text-xs text-text-secondary">Loading...</span>;
  }

  if (!data) {
    return <span className="text-xs text-text-secondary">No listings</span>;
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm font-medium">
        <GoldAmount copper={data.marketPrice} />
      </span>
      <span className="text-xs text-text-secondary">
        {data.totalListings.toLocaleString()} listings
      </span>
    </div>
  );
}