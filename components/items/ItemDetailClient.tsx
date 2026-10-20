'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Star, BarChart3, Bell, Share2, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useAuctionData,
  useCommoditiesData,
  useItemDetails,
  useItemListings,
  useItemMedia,
  useItemPrices,
  usePriceHistory,
} from '@/hooks/useApi';
import { useMarketDataCollector } from '@/hooks/useMarketDataCollector';
import { useRelatedItems } from '@/hooks/useRelatedItems';
import { aggregateToOHLCV } from '@/lib/price-calculator';
import { PriceChart, type ChartControls, type ChartType } from '@/components/charts/PriceChart';
import { ChartControlsBar, type ChartIndicatorState } from '@/components/charts/ChartControlsBar';
import { TimeframeSelector } from '@/components/charts/TimeframeSelector';
import { MarketDepth } from '@/components/items/MarketDepth';
import { SellersTable } from '@/components/items/SellersTable';
import { PriceHistoryTable } from '@/components/items/PriceHistoryTable';
import { CreateAlertDialog } from '@/components/alerts/CreateAlertDialog';
import { DETAIL_TIMEFRAMES, type TimeframeValue } from '@/lib/timeframes';
import { useRegionStore, useRealmStore } from '@/store';
import { useWatchlist } from '@/lib/storage';
import type { Auction } from '@/types';
import type { ItemMarketSummary } from '@/lib/auction-trim';
import { formatGold, getQualityColor, cn } from '@/lib/utils';
import { GoldAmount } from '@/components/ui/GoldAmount';
import Link from 'next/link';
import Image from 'next/image';

interface ItemDetailClientProps {
  itemId: number;
}

/** Stable empty collections — a fresh `[]` each render would retrigger the
 *  market-data collector's effect indefinitely. See useMarketDataCollector. */
const EMPTY_AUCTIONS: Auction[] = [];
const EMPTY_SUMMARIES: ItemMarketSummary[] = [];
const NO_INDICATORS: ChartIndicatorState[] = [];

function formatChartGold(price: number): string {
  return formatGold(Math.round(price));
}

export function ItemDetailClient({ itemId }: ItemDetailClientProps) {
  const { data: item, isLoading: itemLoading, error: itemError } = useItemDetails(itemId);
  const { data: media, isLoading: mediaLoading } = useItemMedia(itemId);
  const { data: prices, isLoading: priceLoading, error: priceError } = useItemPrices(itemId);
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const realmId = selectedRealmByRegion[selectedRegion] ?? 0;
  const auctionHouse = useAuctionData(realmId);
  // The commodities house is region-wide, so it is available with or without
  // a realm selected. Gating it on the realm made every trade good look
  // like it had no listing at all when no realm was picked.
  const commoditiesQuery = useCommoditiesData();
  const commoditySummaries = useMemo(
    () => commoditiesQuery.data?.summaries ?? EMPTY_SUMMARIES,
    [commoditiesQuery.data?.summaries]
  );
  // The auction route returns per-item summaries now (see lib/auction-trim.ts),
  // so the collector is fed one synthetic listing per item using its totals.
  const collectorInput = useMemo(
    () =>
      auctionHouse.data?.summaries?.map((summary) => ({
        id: summary.id,
        item: { id: summary.id },
        quantity: summary.totalQuantity,
        buyout: Math.round(summary.minPrice * Math.max(summary.totalQuantity, 1)),
        time_left: 'LONG' as const,
      })) ?? EMPTY_AUCTIONS,
    [auctionHouse.data?.summaries]
  );
  useMarketDataCollector({
    realmId,
    auctions: collectorInput,
    // Trade goods often have no realm listings at all, so the collector also
    // needs commodities or their price chart never gets a data point.
    commodities: commoditySummaries,
    // The region is part of the snapshot scope: the EU market and the US
    // market are not the same market, so their series must not be mixed.
    region: selectedRegion,
    enabled: Boolean(realmId),
  });

  // Which auction house the item is actually listed in. Trade goods live in
  // the region-wide commodities house; everything else in the realm's house.
  //
  // This has to be resolved *before* the history query, because the server
  // stores the two markets under separate scopes — asking for the wrong one
  // returns an empty series for an item that does have a history.
  const listingsSource = useMemo<'realm' | 'commodities'>(() => {
    const hasRealmListing = Boolean(
      auctionHouse.data?.summaries?.some((summary) => summary.id === itemId)
    );
    const hasCommodityListing = Boolean(
      commoditiesQuery.data?.summaries?.some((summary) => summary.id === itemId)
    );
    if (hasCommodityListing && !hasRealmListing) return 'commodities';
    // With no realm selected there is no realm house to look in, so anything
    // that turns up in the commodities house is a commodity.
    if (!realmId && hasCommodityListing) return 'commodities';
    return 'realm';
  }, [auctionHouse.data?.summaries, commoditiesQuery.data?.summaries, itemId, realmId]);

  const history = usePriceHistory(itemId, realmId, 500, listingsSource);
  const [timeframe, setTimeframe] = useState<TimeframeValue>('1d');
  const [chartType, setChartType] = useState<ChartType>('candlestick');
  const [indicators, setIndicators] = useState<ChartIndicatorState[]>(NO_INDICATORS);
  const [logScale, setLogScale] = useState(false);
  const [percentScale, setPercentScale] = useState(false);
  const [chartControls, setChartControls] = useState<ChartControls | null>(null);

  const chartData = useMemo(
    () => aggregateToOHLCV(history.data ?? [], timeframe),
    [history.data, timeframe]
  );

  /**
   * The window the collected history actually covers.
   *
   * The chart is genuinely empty for an item that has only just been seen for
   * the first time, and the honest thing is to say so — with the range we
   * do have — rather than to leave a blank panel.
   */
  const historyCoverage = useMemo(() => {
    const snapshots = history.data ?? [];
    if (snapshots.length === 0) return null;
    const timestamps = snapshots.map((snapshot) => snapshot.timestamp);
    return {
      points: snapshots.length,
      from: Math.min(...timestamps),
      to: Math.max(...timestamps),
    };
  }, [history.data]);

  const { watchlist, addToWatchlist, removeFromWatchlist, isInWatchlist } = useWatchlist();

  const mediaIconUrl =
    media?.assets?.find((a) => a.key === 'icon')?.value ??
    media?.assets?.[0]?.value ??
    null;

  const listingsQuery = useItemListings(itemId, listingsSource);

  const related = useRelatedItems(itemId, {
    itemClass: item?.item_class?.name,
    itemSubclass: item?.item_subclass?.name,
    category: undefined,
  });

  const handleWatchlistToggle = () => {
    if (isInWatchlist(itemId)) {
      removeFromWatchlist(itemId);
      toast.success('Removed from watchlist');
    } else {
      addToWatchlist(itemId, undefined, undefined, {
        name: item?.name,
        iconUrl: mediaIconUrl,
        quality: item?.quality?.name,
        itemClass: item?.item_class?.name,
      });
      toast.success('Added to watchlist');
    }
  };

  const handleShare = async () => {
    const url = `${window.location.origin}/items/${itemId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied to clipboard');
    } catch {
      // Clipboard access can be denied; fall back to a prompt so the user can
      // still copy the link manually.
      window.prompt('Copy this link:', url);
    }
  };

  const handleExportChart = () => {
    const dataUrl = chartControls?.takeScreenshot();
    if (!dataUrl) {
      toast.error('The chart could not be exported.');
      return;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${(item?.name ?? `item-${itemId}`).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-chart.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Chart exported');
  };

  const handleShareChart = async () => {
    const range = chartControls?.getVisibleRange();
    const params = new URLSearchParams();
    params.set('tf', timeframe);
    params.set('type', chartType);
    if (logScale) params.set('log', '1');
    if (percentScale) params.set('pct', '1');
    if (indicators.length > 0) {
      params.set('ind', indicators.map((i) => `${i.id}:${i.period}`).join(','));
    }
    if (range) {
      params.set('from', String(Math.round(range.from)));
      params.set('to', String(Math.round(range.to)));
    }

    const url = `${window.location.origin}/items/${itemId}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Shareable chart link copied');
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  const getQualityClass = (quality: string) => {
    const qualityMap: Record<string, string> = {
      POOR: 'quality-poor',
      COMMON: 'quality-common',
      UNCOMMON: 'quality-uncommon',
      RARE: 'quality-rare',
      EPIC: 'quality-epic',
      LEGENDARY: 'quality-legendary',
      ARTIFACT: 'quality-artifact',
      HEIRLOOM: 'quality-heirloom',
    };
    return qualityMap[quality] || 'quality-common';
  };

  if (itemLoading) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="animate-pulse">
          <div className="h-8 w-32 rounded bg-surface mb-6" />
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="h-64 rounded-lg bg-surface" />
              <div className="h-32 rounded-lg bg-surface" />
            </div>
            <div className="space-y-6">
              <div className="h-48 rounded-lg bg-surface" />
              <div className="h-32 rounded-lg bg-surface" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (itemError || !item) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="text-center">
          <div className="mb-4 text-6xl">❌</div>
          <h1 className="mb-4 text-2xl font-bold">Item Not Found</h1>
          <p className="mb-8 text-text-secondary">
            The item you&apos;re looking for doesn&apos;t exist or couldn&apos;t be loaded.
          </p>
          <div className="flex justify-center gap-4">
            <Button variant="outline" asChild>
              <Link href="/items">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Items
              </Link>
            </Button>
            <Button asChild>
              <Link href="/">Go Home</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const previewStats = item.preview_item?.stats ?? [];

  return (
    <div className="container mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-8">
        <Button variant="ghost" asChild className="mb-4">
          <Link href="/items">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Items
          </Link>
        </Button>

        <div className="flex flex-col gap-6 md:flex-row">
          <div className="flex items-start gap-4">
            <div className="relative">
              <Image
                src={mediaIconUrl ?? '/item-placeholder.svg'}
                alt={item.name}
                width={128}
                height={128}
                className="rounded-lg"
                unoptimized
              />
              <Badge className={cn('absolute -right-2 -top-2', getQualityClass(item.quality.name))}>
                {item.quality.name}
              </Badge>
            </div>
            <div className="flex-1">
              <h1
                className="mb-2 text-3xl font-bold"
                style={{ color: getQualityColor(item.quality.name) }}
              >
                {item.name}
              </h1>
              <div className="space-y-2 text-text-secondary">
                <div>
                  Level {item.level} • {item.item_class.name}
                  {item.item_subclass?.name ? ` • ${item.item_subclass.name}` : ''}
                </div>
                <div>Required Level: {item.required_level}</div>
                {item.max_count > 1 && <div>Stack Size: {item.max_count}</div>}
                {item.is_equippable && <div>Equippable Item</div>}
                {item.preview_item?.binding?.name && (
                  <div>Binding: {item.preview_item.binding.name}</div>
                )}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2">
            <Button
              onClick={handleWatchlistToggle}
              variant={isInWatchlist(itemId) ? 'default' : 'outline'}
              className="flex items-center gap-2"
            >
              <Star className={cn('h-4 w-4', isInWatchlist(itemId) && 'fill-current')} />
              {isInWatchlist(itemId) ? 'In Watchlist' : 'Add to Watchlist'}
            </Button>

            <CreateAlertDialog
              itemId={itemId}
              realmId={realmId}
              itemName={item.name}
              currentPrice={prices?.marketPrice}
            >
              <Button variant="outline" className="flex items-center gap-2">
                <Bell className="h-4 w-4" />
                Set Price Alert
              </Button>
            </CreateAlertDialog>

            <Button variant="outline" onClick={handleShare} className="flex items-center gap-2">
              <Share2 className="h-4 w-4" />
              Share Item
            </Button>

            <Button variant="outline" asChild className="flex items-center gap-2">
              <Link href={`/compare?items=${itemId}`}>
                <ExternalLink className="h-4 w-4" />
                Compare
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        {/* Left Column - Charts and Details */}
        <div className="space-y-6 lg:col-span-2">
          {/* Price Chart */}
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5" />
                      Price History
                    </CardTitle>
                    <CardDescription>
                      Live snapshots collected from the selected realm
                    </CardDescription>
                  </div>
                  <TimeframeSelector
                    value={timeframe}
                    onChange={setTimeframe}
                    options={DETAIL_TIMEFRAMES}
                  />
                </div>
                <ChartControlsBar
                  chartType={chartType}
                  onChartTypeChange={setChartType}
                  indicators={indicators}
                  onIndicatorsChange={setIndicators}
                  logScale={logScale}
                  onLogScaleChange={setLogScale}
                  percentScale={percentScale}
                  onPercentScaleChange={setPercentScale}
                  onExport={handleExportChart}
                  onShare={handleShareChart}
                  onFullscreen={() => chartControls?.toggleFullscreen()}
                  chartControls={chartControls}
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex min-h-64 items-center justify-center rounded-lg bg-surface">
                {history.isLoading ? (
                  <div className="h-64 w-full animate-pulse rounded-lg bg-surface-elevated" />
                ) : history.error ? (
                  <div className="px-6 text-center text-sm text-destructive">
                    Price history could not be loaded.
                  </div>
                ) : chartData.length >= 1 ? (
                  <PriceChart
                    data={chartData}
                    height={300}
                    showVolume
                    timeframe={timeframe}
                    priceFormatter={formatChartGold}
                    chartType={chartType}
                    indicators={indicators}
                    logScale={logScale}
                    percentScale={percentScale}
                    onChartReady={setChartControls}
                  />
                ) : (
                  <div className="px-6 text-center">
                    <BarChart3 className="mx-auto mb-2 h-12 w-12 text-text-secondary" />
                    <p className="text-text-secondary">
                      History for this item is still being collected. A snapshot is
                      recorded every 15 minutes, so the first candles appear as
                      soon as the collector has run twice.
                    </p>
                    {historyCoverage && (
                      <p className="mt-2 text-xs text-text-tertiary">
                        {historyCoverage.points} point{historyCoverage.points === 1 ? '' : 's'} recorded
                        so far — the series starts at{' '}
                        {new Date(historyCoverage.from).toLocaleString()}.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Market Depth */}
          <MarketDepth listings={listingsQuery.data?.listings ?? []} />

          {/* Sellers */}
          <SellersTable
            listings={listingsQuery.data?.listings ?? []}
            isLoading={listingsQuery.isLoading}
            error={(listingsQuery.error as Error | null)?.message ?? null}
          />

          {/* Price history table */}
          <PriceHistoryTable
            snapshots={history.data ?? []}
            itemName={item.name}
          />

          {/* Item Details */}
          <Card>
            <CardHeader>
              <CardTitle>Item Details</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h4 className="mb-2 font-medium">Basic Information</h4>
                  <div className="space-y-1 text-sm text-text-secondary">
                    <div>Item ID: {item.id}</div>
                    <div>Item Level: {item.level}</div>
                    <div>Required Level: {item.required_level}</div>
                    <div>Item Class: {item.item_class.name}</div>
                    <div>Item Subclass: {item.item_subclass?.name ?? '—'}</div>
                    <div>Inventory Type: {item.inventory_type.name}</div>
                  </div>
                </div>
                <div>
                  <h4 className="mb-2 font-medium">Properties</h4>
                  <div className="space-y-1 text-sm text-text-secondary">
                    <div>Quality: {item.quality.name}</div>
                    <div>Stackable: {item.is_stackable ? 'Yes' : 'No'}</div>
                    {item.max_count > 1 && <div>Max Stack: {item.max_count}</div>}
                    {item.purchase_price > 0 && (
                      <div>Vendor Price: {formatGold(item.purchase_price)}</div>
                    )}
                    {item.sell_price > 0 && (
                      <div>Sell Price: {formatGold(item.sell_price)}</div>
                    )}
                    {item.preview_item?.binding?.name && (
                      <div>Binding: {item.preview_item.binding.name}</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Item stats */}
              {previewStats.length > 0 && (
                <div className="mt-6 border-t pt-6">
                  <h4 className="mb-2 font-medium">Item Stats</h4>
                  <div className="space-y-1 text-sm">
                    {previewStats.map((stat, index) => (
                      <div key={index} className="text-text-secondary">
                        {stat.display?.display_string ?? `${stat.type?.name}: ${stat.value}`}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Spells */}
              {item.preview_item?.spells && item.preview_item.spells.length > 0 && (
                <div className="mt-6 border-t pt-6">
                  <h4 className="mb-2 font-medium">Use Effect</h4>
                  <div className="space-y-2 text-sm">
                    {item.preview_item.spells.map((spell) => (
                      <div key={spell.spell.id}>
                        <span className="font-medium text-text-primary">{spell.spell.name}</span>
                        <p className="text-text-secondary">{spell.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Item Description */}
              {item.preview_item?.description && (
                <div className="mt-6 border-t pt-6">
                  <h4 className="mb-2 font-medium">Description</h4>
                  <p className="text-sm italic text-text-secondary">
                    {item.preview_item.description}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column - Price Info and Stats */}
        <div className="space-y-6">
          {/* Current Price */}
          <Card>
            <CardHeader>
              <CardTitle>Current Market Price</CardTitle>
              <CardDescription>Live auction house data for this item</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {priceLoading && <div className="text-sm text-text-secondary">Loading prices...</div>}

                {!priceLoading && (!prices || priceError) && (
                  <div className="text-sm text-text-secondary">
                    No auction listings found for this item in the selected realm.
                  </div>
                )}

                {!priceLoading && prices && (
                  <>
                    <div className="text-center">
                      <div className="gold-text mb-2 text-3xl font-bold">
                        <GoldAmount copper={prices.marketPrice} />
                      </div>
                      <div className="text-sm text-text-secondary">
                        Lowest active listing •{' '}
                        {prices.source === 'commodities' ? 'Commodities' : 'Realm AH'}
                      </div>
                    </div>

                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-text-secondary">Min Price:</span>
                        <span>
                          <GoldAmount copper={prices.minPrice} />
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-text-secondary">Max Price:</span>
                        <span>
                          <GoldAmount copper={prices.maxPrice} />
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-text-secondary">Average:</span>
                        <span>
                          <GoldAmount copper={prices.avgPrice} />
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-text-secondary">Median:</span>
                        <span>
                          <GoldAmount copper={prices.medianPrice} />
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Market Stats */}
          <Card>
            <CardHeader>
              <CardTitle>Market Statistics</CardTitle>
            </CardHeader>
            <CardContent>
              {priceLoading && (
                <div className="text-sm text-text-secondary">Loading market statistics...</div>
              )}
              {!priceLoading && prices && (
                <div className="space-y-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-text-secondary">Total Listings:</span>
                    <span className="font-medium">{prices.totalListings.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-text-secondary">Total Quantity:</span>
                    <span className="font-medium">{prices.totalQuantity.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-text-secondary">Price Range:</span>
                    <span className="font-medium">
                      <GoldAmount copper={prices.minPrice} /> – <GoldAmount copper={prices.maxPrice} />
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-text-secondary">Spread:</span>
                    <span className="font-medium">
                      <GoldAmount copper={prices.maxPrice - prices.minPrice} />
                    </span>
                  </div>
                </div>
              )}
              {!priceLoading && !prices && (
                <div className="text-sm text-text-secondary">
                  No market statistics available for this item.
                </div>
              )}
            </CardContent>
          </Card>

          {/* Related items */}
          {related.items.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Related Items</CardTitle>
                <CardDescription>Other items in the same category</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-1">
                  {related.items.slice(0, 8).map((relatedItem) => (
                    <Link
                      key={relatedItem.id}
                      href={`/items/${relatedItem.id}`}
                      className="flex items-center justify-between rounded px-2 py-1.5 text-sm hover:bg-surface"
                    >
                      <span
                        className="truncate"
                        style={{ color: getQualityColor(relatedItem.quality ?? 'COMMON') }}
                      >
                        {relatedItem.name}
                      </span>
                      <span className="ml-2 shrink-0">
                        <GoldAmount copper={relatedItem.marketPrice} />
                      </span>
                    </Link>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Quick Actions */}
          <Card>
            <CardHeader>
              <CardTitle>Quick Actions</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <Button className="w-full" variant="outline" asChild>
                  <Link href={`/calculator?itemId=${itemId}`}>Open Profit Calculator</Link>
                </Button>
                <Button className="w-full" variant="outline" asChild>
                  <Link href={`/items?search=${encodeURIComponent(item.name)}`}>
                    Search for similar items
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}