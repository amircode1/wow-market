'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Coins,
  Download,
  Layers,
  Percent,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { MarketCategories, MarketHeatmap } from '@/components/market/categories/MarketCategories';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useAuctionData, useCommoditiesData } from '@/hooks/useApi';
import { useRealmStore, useRegionStore } from '@/store';
import { downloadCsv } from '@/lib/export/csv';
import { cn, formatGold, getQualityColor } from '@/lib/utils';
import type { ItemMarketSummary } from '@/lib/auction-trim';

const EMPTY_SUMMARIES: ItemMarketSummary[] = [];

export default function AnalyticsPage() {
  const selectedRegion = useRegionStore((state) => state.selectedRegion);
  const selectedRealmByRegion = useRealmStore((state) => state.selectedRealmByRegion);
  const hasHydrated = useRealmStore((state) => state.hasHydrated);
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  const auctionQuery = useAuctionData(selectedRealmId || 0);
  const commoditiesQuery = useCommoditiesData(Boolean(selectedRealmId));
  const dashboard = useDashboardData();

  /** Every listed item, from both auction houses, deduplicated. */
  const summaries = useMemo(() => {
    const byId = new Map<number, ItemMarketSummary>();
    for (const summary of [
      ...(commoditiesQuery.data?.summaries ?? EMPTY_SUMMARIES),
      ...(auctionQuery.data?.summaries ?? EMPTY_SUMMARIES),
    ]) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }
    return [...byId.values()];
  }, [commoditiesQuery.data?.summaries, auctionQuery.data?.summaries]);

  /**
   * The market overview figures.
   *
   * `marketValue` is the total value of every listed unit — what the whole
   * market is worth, not what a buyer would spend on one item.
   */
  const overview = useMemo(() => {
    const totalListings = summaries.reduce((sum, item) => sum + item.totalListings, 0);
    const totalQuantity = summaries.reduce((sum, item) => sum + item.totalQuantity, 0);
    const marketValue = summaries.reduce(
      (sum, item) => sum + item.marketPrice * item.totalQuantity,
      0
    );
    const prices = summaries
      .map((item) => item.marketPrice)
      .filter((price) => price > 0)
      .sort((a, b) => a - b);

    const median = prices.length > 0 ? prices[Math.floor(prices.length / 2)] : 0;
    const mean =
      prices.length > 0 ? prices.reduce((sum, price) => sum + price, 0) / prices.length : 0;

    return {
      totalItems: summaries.length,
      totalListings,
      totalQuantity,
      marketValue,
      median,
      mean,
    };
  }, [summaries]);

  /**
   * The price distribution.
   *
   * Bucketing into gold ranges makes the histogram readable — a linear axis
   * over raw copper values would put almost everything in the first bucket.
   */
  const distribution = useMemo(() => {
    const BUCKETS = [
      { label: '< 1g', min: 0, max: 10000 },
      { label: '1-10g', min: 10000, max: 100000 },
      { label: '10-50g', min: 100000, max: 500000 },
      { label: '50-100g', min: 500000, max: 1000000 },
      { label: '100-500g', min: 1000000, max: 5000000 },
      { label: '500g-1k', min: 5000000, max: 10000000 },
      { label: '1k-5k', min: 10000000, max: 50000000 },
      { label: '5k+', min: 50000000, max: Number.POSITIVE_INFINITY },
    ];

    return BUCKETS.map((bucket) => ({
      ...bucket,
      count: summaries.filter(
        (item) => item.marketPrice >= bucket.min && item.marketPrice < bucket.max
      ).length,
    }));
  }, [summaries]);

  const maxBucket = Math.max(...distribution.map((bucket) => bucket.count), 0);

  /**
   * The most volatile items, measured by the spread between the cheapest and
   * the most expensive listing as a fraction of the maximum.
   */
  const volatile = useMemo(() => {
    return summaries
      .filter((item) => item.maxPrice > 0 && item.totalListings >= 3)
      .map((item) => ({
        id: item.id,
        name: item.name ?? `Item #${item.id}`,
        quality: item.quality,
        volatility: (item.maxPrice - item.marketPrice) / item.maxPrice,
        marketPrice: item.marketPrice,
        totalListings: item.totalListings,
      }))
      .sort((a, b) => b.volatility - a.volatility)
      .slice(0, 10);
  }, [summaries]);

  /**
   * Supply and demand.
   *
   * A "demand" proxy is a high traded quantity with a low listing count:
   * many units are moving through few listings, which is a thin market.
   */
  const supplyDemand = useMemo(() => {
    return summaries
      .filter((item) => item.totalQuantity > 0 && item.totalListings > 0)
      .map((item) => ({
        id: item.id,
        name: item.name ?? `Item #${item.id}`,
        quality: item.quality,
        quantityPerListing: item.totalQuantity / item.totalListings,
        totalQuantity: item.totalQuantity,
        totalListings: item.totalListings,
        marketPrice: item.marketPrice,
      }))
      .sort((a, b) => b.quantityPerListing - a.quantityPerListing)
      .slice(0, 10);
  }, [summaries]);

  /** Items with a wide spread between the cheapest listing and the average. */
  const flipCandidates = useMemo(() => {
    return summaries
      .filter((item) => item.avgPrice > 0 && item.maxPrice > item.avgPrice)
      .map((item) => ({
        id: item.id,
        name: item.name ?? `Item #${item.id}`,
        quality: item.quality,
        spread: (item.maxPrice - item.marketPrice) / item.maxPrice,
        marketPrice: item.marketPrice,
        avgPrice: item.avgPrice,
      }))
      .sort((a, b) => b.spread - a.spread)
      .slice(0, 10);
  }, [summaries]);

  const handleExportReport = () => {
    const rows = summaries
      .filter((item) => item.name)
      .map((item) => ({
        id: item.id,
        name: item.name,
        quality: item.quality ?? '',
        itemClass: item.itemClass ?? '',
        category: item.category ?? 'misc',
        marketPrice: item.marketPrice,
        minPrice: item.minPrice,
        avgPrice: Math.round(item.avgPrice),
        medianPrice: item.medianPrice,
        maxPrice: item.maxPrice,
        totalListings: item.totalListings,
        totalQuantity: item.totalQuantity,
        spread: item.maxPrice > 0 ? (item.maxPrice - item.marketPrice) / item.maxPrice : 0,
      }));

    downloadCsv(
      rows,
      [
        'id',
        'name',
        'quality',
        'itemClass',
        'category',
        'marketPrice',
        'minPrice',
        'avgPrice',
        'medianPrice',
        'maxPrice',
        'totalListings',
        'totalQuantity',
        'spread',
      ],
      'wow-market-report.csv',
      [
        'Item ID',
        'Name',
        'Quality',
        'Item Class',
        'Category',
        'Market Price (copper)',
        'Min Price (copper)',
        'Average Price (copper)',
        'Median Price (copper)',
        'Max Price (copper)',
        'Total Listings',
        'Total Quantity',
        'Price Spread',
      ]
    );
  };

  const isLoading = auctionQuery.isLoading || commoditiesQuery.isLoading;

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Market Analytics"
          description="Deep dive into the state of the auction house"
          actions={
            <Button variant="outline" size="sm" onClick={handleExportReport}>
              <Download className="mr-2 h-4 w-4" />
              Export report
            </Button>
          }
        />
      }
      sidebar={
        <div className="space-y-4 px-4 py-4">
          <div className="border-b pb-3">
            <h3 className="text-sm font-semibold">Market Overview</h3>
          </div>
          <div className="space-y-2 text-sm">
            <OverviewRow label="Unique items" value={overview.totalItems.toLocaleString()} />
            <OverviewRow label="Active auctions" value={overview.totalListings.toLocaleString()} />
            <OverviewRow label="Units available" value={overview.totalQuantity.toLocaleString()} />
            <OverviewRow label="Categories" value={dashboard.stats?.categoryCount ?? 0} />
          </div>
          <div className="rounded-lg bg-surface p-3">
            <div className="text-xs text-text-secondary">Total market value</div>
            <div className="mt-1 text-lg font-bold">
              <GoldAmount copper={overview.marketValue} />
            </div>
          </div>
        </div>
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          {!selectedRealmId && hasHydrated && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
              Select a realm from the header to load market analytics.
            </div>
          )}

          {/* Headline figures */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              icon={<Layers className="h-4 w-4" />}
              title="Unique Items"
              value={overview.totalItems.toLocaleString()}
              subtitle="Distinct items listed"
              isLoading={isLoading}
            />
            <StatCard
              icon={<Activity className="h-4 w-4" />}
              title="Active Auctions"
              value={overview.totalListings.toLocaleString()}
              subtitle="Live listings"
              isLoading={isLoading}
            />
            <StatCard
              icon={<Coins className="h-4 w-4" />}
              title="Market Value"
              value={<GoldAmount copper={overview.marketValue} />}
              subtitle="Total listed value"
              isLoading={isLoading}
            />
            <StatCard
              icon={<Percent className="h-4 w-4" />}
              title="Median Price"
              value={<GoldAmount copper={overview.median} />}
              subtitle={`Mean ${formatGold(overview.mean)}`}
              isLoading={isLoading}
            />
          </div>

          {/* Categories + heatmap */}
          <MarketCategories categories={dashboard.categories} isLoading={isLoading} />
          <MarketHeatmap categories={dashboard.categories} />

          {/* Price distribution */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                Price Distribution
              </CardTitle>
              <CardDescription>How many items sit in each price range</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex h-48 items-end gap-2">
                {distribution.map((bucket) => (
                  <div key={bucket.label} className="flex flex-1 flex-col items-center gap-1">
                    <span className="text-xs text-text-secondary">{bucket.count || ''}</span>
                    <div
                      className="w-full rounded-t bg-primary/70"
                      style={{
                        height: `${maxBucket > 0 ? (bucket.count / maxBucket) * 100 : 0}%`,
                        minHeight: bucket.count > 0 ? 4 : 0,
                      }}
                    />
                    <span className="text-[10px] text-text-secondary">{bucket.label}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Volatility + supply/demand */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5" />
                  Most Volatile Items
                </CardTitle>
                <CardDescription>Largest spread between the cheapest and priciest listing</CardDescription>
              </CardHeader>
              <CardContent>
                <RankedList
                  items={volatile.map((item) => ({
                    id: item.id,
                    name: item.name,
                    quality: item.quality,
                    value: `${(item.volatility * 100).toFixed(1)}%`,
                    sub: `${item.totalListings} listings`,
                  }))}
                  emptyLabel="Not enough listings to measure volatility."
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-5 w-5" />
                  Supply &amp; Demand
                </CardTitle>
                <CardDescription>Items where a lot of units sit in very few listings</CardDescription>
              </CardHeader>
              <CardContent>
                <RankedList
                  items={supplyDemand.map((item) => ({
                    id: item.id,
                    name: item.name,
                    quality: item.quality,
                    value: `${item.quantityPerListing.toFixed(0)}/listing`,
                    sub: `${item.totalQuantity.toLocaleString()} units`,
                  }))}
                  emptyLabel="Not enough data to rank supply."
                />
              </CardContent>
            </Card>
          </div>

          {/* Flip candidates */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5" />
                Flip Candidates
              </CardTitle>
              <CardDescription>
                Wide gap between the cheapest listing and the average — usually a market maker
              </CardDescription>
            </CardHeader>
            <CardContent>
              <RankedList
                items={flipCandidates.map((item) => ({
                  id: item.id,
                  name: item.name,
                  quality: item.quality,
                  value: `${(item.spread * 100).toFixed(1)}% spread`,
                  sub: `avg ${formatGold(item.avgPrice)}`,
                }))}
                emptyLabel="No wide-spread items in this market right now."
              />
            </CardContent>
          </Card>
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

function OverviewRow({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex justify-between">
      <span className="text-text-secondary">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

/** A ranked list of items with a highlighted metric. */
function RankedList({
  items,
  emptyLabel,
}: {
  items: Array<{ id: number; name: string; quality?: string; value: string; sub: string }>;
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-text-secondary">{emptyLabel}</p>;
  }

  return (
    <div className="space-y-1">
      {items.map((item, index) => (
        <Link
          key={item.id}
          href={`/items/${item.id}`}
          className="flex items-center justify-between gap-3 rounded px-2 py-1.5 transition-colors hover:bg-surface"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="w-4 shrink-0 text-xs text-text-secondary">{index + 1}</span>
            <span
              className="truncate text-sm"
              style={{ color: getQualityColor(item.quality ?? 'COMMON') }}
            >
              {item.name}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-sm font-medium">{item.value}</span>
            <span className="block text-xs text-text-secondary">{item.sub}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function StatCard({
  icon,
  title,
  value,
  subtitle,
  isLoading,
}: {
  icon: React.ReactNode;
  title: string;
  value: React.ReactNode;
  subtitle?: string;
  isLoading?: boolean;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <div className="text-text-secondary">{icon}</div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <>
            <div className="mb-1 h-8 animate-pulse rounded bg-surface" />
            <div className="h-3 w-24 animate-pulse rounded bg-surface" />
          </>
        ) : (
          <>
            <div className="text-2xl font-bold">{value}</div>
            {subtitle && <p className="mt-1 text-xs text-text-secondary">{subtitle}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
