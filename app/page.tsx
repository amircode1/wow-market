'use client';

import * as React from 'react';
import { BarChart3, Clock, Coins, Layers, Package, Radio } from 'lucide-react';
import { DashboardPriceChart } from '@/components/dashboard/DashboardPriceChart';
import { Button } from '@/components/ui/button';
import { ItemSearchBox } from '@/components/items/ItemSearchBox';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { StatCard } from '@/components/dashboard/StatCard';
import { ChartWidget } from '@/components/dashboard/ChartWidget';
import { TopMoversCard } from '@/components/dashboard/TopMoversCard';
import { TrendingWidget } from '@/components/dashboard/TrendingWidget';
import { AlertBanner, type Alert } from '@/components/dashboard/AlertBanner';
import { MarketCategories, MarketHeatmap } from '@/components/market/categories/MarketCategories';
import { MostTraded } from '@/components/market/MostTraded';
import { useDashboardState } from '@/hooks/useDashboardState';
import { useItemDetails, useItemPrices } from '@/hooks/useApi';
import { ItemDetailPanel } from '@/components/dashboard/ItemDetailPanel';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { formatRelativeTime } from '@/lib/utils';

/**
 * Hoisted so the memoized children below see identical props on every render.
 *
 * Defining these elements inside the component handed `StatCard`,
 * `TopMoversCard` and `AlertBanner` brand-new props each time, which defeated
 * their `React.memo` and re-rendered the whole dashboard on every price tick.
 */
const STAT_ICON = <BarChart3 className="h-4 w-4" />;
const ITEMS_ICON = <Package className="h-4 w-4" />;
const AUCTIONS_ICON = <Layers className="h-4 w-4" />;
const VALUE_ICON = <Coins className="h-4 w-4" />;
const VOLUME_ICON = <Radio className="h-4 w-4" />;
const UPDATED_ICON = <Clock className="h-4 w-4" />;
const GAINERS_FOOTER = (
  <Button variant="outline" className="w-full" asChild>
    <a href="/items?filter=gainers">View All Gainers</a>
  </Button>
);
const LOSERS_FOOTER = (
  <Button variant="outline" className="w-full" asChild>
    <a href="/items?filter=losers">View All Losers</a>
  </Button>
);

const REALM_REQUIRED_ALERT: Alert[] = [
  {
    id: 'realm-required',
    type: 'warning',
    title: 'Select a realm',
    message: 'Choose a realm to load live auction house data.',
    dismissible: false,
  },
];

const MARKET_ERROR_ALERT: Alert[] = [
  {
    id: 'market-error',
    type: 'error',
    title: 'Market data unavailable',
    message: '',
    dismissible: false,
  },
];

const NO_ALERTS: Alert[] = [];

export default function HomePage() {
  const [searchQuery, setSearchQuery] = React.useState('');
  const dashboard = useDashboardState();

  const alerts = React.useMemo(() => {
    if (dashboard.hasHydrated && !dashboard.selectedRealmByRegion[dashboard.selectedRegion]) {
      return REALM_REQUIRED_ALERT;
    }
    if (dashboard.error) {
      return MARKET_ERROR_ALERT.map((alert) => ({ ...alert, message: dashboard.error! }));
    }
    return NO_ALERTS;
  }, [dashboard.hasHydrated, dashboard.selectedRealmByRegion, dashboard.selectedRegion, dashboard.error]);

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Market Overview"
          description="Real-time auction house data and market analytics"
          actions={
            <div className="w-full sm:w-64">
              <ItemSearchBox
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="Quick search..."
                inputClassName="h-9"
              />
            </div>
          }
        />
      }
      sidebar={
        <div className="space-y-4">
          <div className="px-4 py-3 border-b">
            <h3 className="font-semibold text-sm">Dashboard Filters</h3>
          </div>
          <div className="px-4 space-y-3">
            <div>
              <label className="text-xs font-medium text-text-secondary">Refresh Rate</label>
              <select
                value={dashboard.refreshRate}
                onChange={(e) => dashboard.setRefreshRate(Number(e.target.value))}
                className="w-full mt-1 px-3 py-2 rounded border bg-background text-sm"
              >
                <option value={30}>Every 30 seconds</option>
                <option value={60}>Every minute</option>
                <option value={300}>Every 5 minutes</option>
                <option value={600}>Every 10 minutes</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="alerts"
                checked={dashboard.alertsEnabled}
                onChange={(e) => dashboard.setAlertsEnabled(e.target.checked)}
                className="rounded"
              />
              <label htmlFor="alerts" className="text-xs font-medium cursor-pointer">
                Enable Alerts
              </label>
            </div>
          </div>
        </div>
      }
      panelOpen={dashboard.selectedItemForPanel !== null}
      panel={
        dashboard.selectedItemForPanel ? (
          <HomeItemPanel itemId={dashboard.selectedItemForPanel} />
        ) : undefined
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          {dashboard.hasHydrated && !dashboard.selectedRealmByRegion[dashboard.selectedRegion] && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
              Select a realm from the header to load live Blizzard Auction House data.
            </div>
          )}
          {/* Alerts */}
          <AlertBanner alerts={alerts} />

          {/* Hero */}
          <div className="rounded-lg border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">Market Overview</h2>
                <p className="text-sm text-text-secondary">
                  {dashboard.selectedRealmByRegion[dashboard.selectedRegion]
                    ? 'Live auction house data for the selected realm.'
                    : 'Select a realm to load live auction house data.'}
                </p>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      dashboard.selectedRealmByRegion[dashboard.selectedRegion]
                        ? 'bg-success'
                        : 'bg-text-tertiary'
                    }`}
                    aria-hidden
                  />
                  {dashboard.selectedRealmByRegion[dashboard.selectedRegion]
                    ? 'Market live'
                    : 'No realm'}
                </span>
                {dashboard.updatedAt && (
                  <span className="text-xs text-text-secondary">
                    Updated {formatRelativeTime(dashboard.updatedAt)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Market Stats */}
          <div>
            <h2 className="text-lg font-semibold mb-4">Market Statistics</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={ITEMS_ICON}
                title="Total Items"
                value={dashboard.stats?.totalItems.toLocaleString() ?? '—'}
                subtitle={`${dashboard.stats?.categoryCount ?? 0} categories tracked`}
                isLoading={dashboard.isLoading}
              />
              <StatCard
                icon={AUCTIONS_ICON}
                title="Active Auctions"
                value={dashboard.stats?.totalAuctions.toLocaleString() ?? '—'}
                subtitle="Current listings"
                isLoading={dashboard.isLoading}
              />
              <StatCard
                icon={VALUE_ICON}
                title="Market Value"
                value={dashboard.stats?.marketValue != null ? (
                  <GoldAmount copper={dashboard.stats.marketValue} />
                ) : (
                  '—'
                )}
                subtitle="Total listed value"
                isLoading={dashboard.isLoading}
              />
              <StatCard
                icon={VOLUME_ICON}
                title="Total Volume"
                value={dashboard.stats?.totalQuantity.toLocaleString() ?? '—'}
                subtitle="Units available"
                isLoading={dashboard.isLoading}
              />
            </div>
          </div>

          {/* Charts & Top Movers */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartWidget
              title="WoW Token Price"
              timeframe={dashboard.selectedTimeframe}
              onTimeframeChange={dashboard.setTimeframe}
              isLoading={dashboard.isLoading}
            >
              <DashboardPriceChart
                itemId={dashboard.selectedItemForPanel ?? dashboard.trending[0]?.id ?? 0}
                realmId={dashboard.selectedRealmByRegion[dashboard.selectedRegion] ?? 0}
                timeframe={dashboard.selectedTimeframe}
              />
            </ChartWidget>

            <div className="space-y-4">
              <TopMoversCard
                title="Top Gainers"
                type="gainers"
                items={dashboard.topGainers}
                isLoading={dashboard.isLoading}
                footer={GAINERS_FOOTER}
              />
            </div>
          </div>

          {/* Top Losers & Trending */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <TopMoversCard
              title="Top Losers"
              type="losers"
              items={dashboard.topLosers}
              isLoading={dashboard.isLoading}
              footer={LOSERS_FOOTER}
            />

            <TrendingWidget
              title="Trending Items"
              items={dashboard.trending}
              isLoading={dashboard.isLoading}
            />
          </div>

          {/* Market Categories */}
          <MarketCategories categories={dashboard.categories} isLoading={dashboard.isLoading} />

          {/* Heatmap & Most Traded */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <MarketHeatmap categories={dashboard.categories} />
            <MostTraded items={dashboard.mostTraded} isLoading={dashboard.isLoading} />
          </div>
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

/**
 * Loads the selected item and its live market price from Blizzard-backed API routes.
 */
function HomeItemPanel({ itemId }: { itemId: number }) {
  const { data: prices, isLoading } = useItemPrices(itemId);
  const { data: details } = useItemDetails(itemId);

  return (
    <ItemDetailPanel
      item={{
        id: itemId,
        name: details?.name ?? `Item #${itemId}`,
        currentPrice: prices?.marketPrice ?? 0,
        change24h: 0,
        avgPrice: prices?.avgPrice ?? 0,
        minPrice: prices?.minPrice ?? 0,
        maxPrice: prices?.maxPrice ?? 0,
        volume: prices?.totalQuantity ?? 0,
        trend: 'sideways',
      }}
      isLoading={isLoading}
    />
  );
}
