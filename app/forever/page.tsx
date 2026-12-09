'use client';

import * as React from 'react';
import Link from 'next/link';
import { Building2, Coins, Layers, Package, Sparkles } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { StatCard } from '@/components/dashboard/StatCard';
import { MarketCategories, MarketHeatmap } from '@/components/market/categories/MarketCategories';
import { MostTraded } from '@/components/market/MostTraded';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { Button } from '@/components/ui/button';
import { useEditionStore, useRegionStore } from '@/store';
import { useForeverAuctions, useForeverRulesets } from '@/hooks/useApi';
import { FOREVER_AUCTION_HOUSES, foreverHouseById } from '@/config/editions';
import { formatRelativeTime } from '@/lib/utils';

/**
 * WoW Forever market overview.
 *
 * Forever is Blizzard's permanent vanilla-rooted edition: no realms, 15
 * auction houses organised by ruleset. This page mirrors the retail
 * dashboard (stats, categories, most-traded) on Forever data, and switching
 * the edition in the header swaps every other page to Forever as well.
 */
export default function ForeverPage() {
  const { selectedRegion } = useRegionStore();
  const { selectedForeverHouseByRegion, setForeverHouse, setEdition } = useEditionStore();
  const houseId = selectedForeverHouseByRegion[selectedRegion] ?? 110;
  const house = foreverHouseById(houseId);

  const { data, isLoading, error } = useForeverAuctions(houseId);
  const { data: rulesetsData } = useForeverRulesets();

  React.useEffect(() => {
    setEdition('forever');
  }, [setEdition]);

  const summaries = data?.summaries ?? [];
  const stats = React.useMemo(() => {
    const marketValue = summaries.reduce(
      (sum, summary) => sum + summary.marketPrice * summary.totalQuantity,
      0
    );
    const totalAuctions = summaries.reduce((sum, summary) => sum + summary.totalListings, 0);
    const totalQuantity = summaries.reduce((sum, summary) => sum + summary.totalQuantity, 0);
    return {
      totalItems: summaries.length,
      totalAuctions,
      marketValue,
      totalQuantity,
    };
  }, [summaries]);

  const mostTraded = React.useMemo(
    () =>
      [...summaries]
        .filter((summary) => summary.totalQuantity > 0 && summary.marketPrice > 0)
        .sort((a, b) => b.totalQuantity - a.totalQuantity)
        .slice(0, 10)
        .map((summary) => ({
          id: summary.id,
          name: summary.name ?? `Item #${summary.id}`,
          marketPrice: summary.marketPrice,
          totalQuantity: summary.totalQuantity,
          totalListings: summary.totalListings,
          quality: summary.quality,
        })),
    [summaries]
  );

  const houses = rulesetsData?.houses ?? FOREVER_AUCTION_HOUSES;

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="WoW Forever Market"
          description="Auction houses of Blizzard’s permanent vanilla-rooted edition"
          actions={
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Forever
              </span>
              {data?.generatedAt && (
                <span className="text-xs text-text-secondary">
                  Updated {formatRelativeTime(data.generatedAt)}
                </span>
              )}
            </div>
          }
        />
      }
      sidebar={
        <div className="space-y-4">
          <div className="px-4 py-3 border-b">
            <h3 className="font-semibold text-sm">Auction Houses</h3>
            <p className="mt-1 text-xs text-text-secondary">
              15 houses per region, organised by ruleset.
            </p>
          </div>
          <div className="space-y-1 px-2">
            {houses.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                onClick={() => setForeverHouse(selectedRegion, candidate.id)}
                className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                  candidate.id === houseId
                    ? 'bg-primary/10 text-primary'
                    : 'text-text-secondary hover:bg-surface hover:text-text-primary'
                }`}
              >
                <Building2 className="h-4 w-4 shrink-0" />
                <span className="flex-1">{candidate.label}</span>
                <span className="text-xs text-text-tertiary">#{candidate.id}</span>
              </button>
            ))}
          </div>
        </div>
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          <div className="rounded-lg border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">
                  {house ? `${house.label} Auction House` : 'Forever Auction House'}
                </h2>
                <p className="text-sm text-text-secondary">
                  {house
                    ? `${house.faction} · ${house.ruleset} ruleset · house #${house.id}`
                    : 'Select a house to load its listings.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <Link href="/items">Browse Forever items</Link>
                </Button>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
              Could not load Forever market data. The Forever API is live but
              undocumented by Blizzard — if this persists, the namespace may
              have changed.
            </div>
          )}

          <div>
            <h2 className="text-lg font-semibold mb-4">Market Statistics</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={<Package className="h-4 w-4" />}
                title="Total Items"
                value={stats.totalItems.toLocaleString()}
                subtitle="Distinct items listed"
                isLoading={isLoading}
              />
              <StatCard
                icon={<Layers className="h-4 w-4" />}
                title="Active Auctions"
                value={stats.totalAuctions.toLocaleString()}
                subtitle="Current listings"
                isLoading={isLoading}
              />
              <StatCard
                icon={<Coins className="h-4 w-4" />}
                title="Market Value"
                value={<GoldAmount copper={stats.marketValue} />}
                subtitle="Total listed value"
                isLoading={isLoading}
              />
              <StatCard
                icon={<Layers className="h-4 w-4" />}
                title="Total Volume"
                value={stats.totalQuantity.toLocaleString()}
                subtitle="Units available"
                isLoading={isLoading}
              />
            </div>
          </div>

          <MarketCategories categories={data?.categories ?? []} isLoading={isLoading} />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <MarketHeatmap categories={data?.categories ?? []} />
            <MostTraded items={mostTraded} isLoading={isLoading} />
          </div>
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}
