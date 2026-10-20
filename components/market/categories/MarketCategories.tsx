'use client';

import { useMemo } from 'react';
import {
  Archive,
  FlaskConical,
  Gem,
  Package,
  ScrollText,
  Shapes,
  Sword,
  WandSparkles,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { cn } from '@/lib/utils';
import { ITEM_CATEGORIES, type ItemCategory } from '@/lib/item-categories';
import type { CategorySummary } from '@/lib/auction-trim';

const CATEGORY_ICONS: Record<ItemCategory, typeof Package> = {
  consumables: FlaskConical,
  materials: Package,
  equipment: Sword,
  recipes: ScrollText,
  containers: Archive,
  gems: Gem,
  enchants: WandSparkles,
  misc: Shapes,
};

interface MarketCategoriesProps {
  categories: CategorySummary[];
  isLoading?: boolean;
  className?: string;
}

/**
 * One card per market category.
 *
 * The data comes from the server-side rollup, so this renders without any
 * extra request and without walking thousands of item summaries on the client.
 */
export function MarketCategories({ categories, isLoading, className }: MarketCategoriesProps) {
  const byCategory = useMemo(() => {
    const map = new Map<ItemCategory, CategorySummary>();
    for (const category of categories) map.set(category.category, category);
    return map;
  }, [categories]);

  // Categories with no listings in this realm are still shown — a trader
  // wants to know a market is empty, not that it does not exist.
  const visible = ITEM_CATEGORIES.filter((info) => {
    const summary = byCategory.get(info.id);
    return summary && summary.itemCount > 0;
  });

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Market Categories</CardTitle>
        <CardDescription>Performance broken down by item type</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[...Array(8)].map((_, index) => (
              <div key={index} className="h-24 animate-pulse rounded-lg bg-surface" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-secondary">
            No category data available yet.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {visible.map((info) => {
              const summary = byCategory.get(info.id)!;
              const Icon = CATEGORY_ICONS[info.id];
              return (
                <div
                  key={info.id}
                  className="rounded-lg border bg-surface p-3 transition-colors hover:bg-surface-elevated"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <Icon className="h-4 w-4 text-primary" />
                    <span className="text-sm font-medium">{info.label}</span>
                  </div>
                  <div className="text-lg font-bold">
                    <GoldAmount copper={summary.avgPrice} />
                  </div>
                  <div className="mt-1 text-xs text-text-secondary">
                    {summary.itemCount.toLocaleString()} items ·{' '}
                    {summary.totalListings.toLocaleString()} listings
                  </div>
                  <div className="mt-0.5 text-xs text-text-secondary">
                    Volume {summary.totalQuantity.toLocaleString()} units
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * A heatmap of the market, one tile per category.
 *
 * Tile colour encodes market activity (total market value), so a trader can
 * see at a glance where the money is. The intensity scale is relative to the
 * busiest category, not absolute, so the map stays readable on any realm.
 */
export function MarketHeatmap({ categories, className }: MarketCategoriesProps) {
  const maxValue = useMemo(
    () => Math.max(...categories.map((category) => category.marketValue), 0),
    [categories]
  );

  if (categories.length === 0) {
    return (
      <Card className={className}>
        <CardHeader>
          <CardTitle>Market Heatmap</CardTitle>
          <CardDescription>Activity by category</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="py-6 text-center text-sm text-text-secondary">
            No market data to map yet.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Market Heatmap</CardTitle>
        <CardDescription>Darker tiles carry more market value</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {categories.map((category) => {
            const info = ITEM_CATEGORIES.find((entry) => entry.id === category.category);
            const Icon = CATEGORY_ICONS[category.category];
            // 0.15 -> 1 opacity of the primary colour.
            const intensity = maxValue > 0 ? category.marketValue / maxValue : 0;
            return (
              <div
                key={category.category}
                className={cn(
                  'flex flex-col justify-between rounded-lg border p-3',
                  'transition-transform hover:scale-[1.02]'
                )}
                style={{
                  backgroundColor: `rgba(56, 97, 251, ${0.08 + intensity * 0.42})`,
                  borderColor: `rgba(56, 97, 251, ${0.15 + intensity * 0.35})`,
                }}
                title={`${info?.label ?? category.category}: ${category.itemCount} items, ${category.totalListings} listings`}
              >
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4" />
                  <span className="text-sm font-medium">{info?.label ?? category.category}</span>
                </div>
                <div className="mt-3">
                  <div className="text-lg font-bold">
                    <GoldAmount copper={category.marketValue} />
                  </div>
                  <div className="text-xs opacity-80">
                    {category.itemCount.toLocaleString()} items ·{' '}
                    {category.totalQuantity.toLocaleString()} units
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}