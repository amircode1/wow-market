'use client';

import Link from 'next/link';
import { Layers } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { getQualityColor } from '@/lib/utils';

export interface TradedItem {
  id: number;
  name: string;
  marketPrice: number;
  totalQuantity: number;
  totalListings: number;
  quality?: string;
}

interface MostTradedProps {
  items: TradedItem[];
  limit?: number;
  isLoading?: boolean;
  className?: string;
}

/**
 * The most-traded items, by quantity available on the auction house.
 *
 * Volume is the honest measure of activity: an item with one expensive
 * listing and an item with ten thousand cheap ones are not comparable by
 * price, but they are comparable by how much of the market they account for.
 */
export function MostTraded({ items, limit = 10, isLoading, className }: MostTradedProps) {
  const visible = items.slice(0, limit);
  const maxQuantity = Math.max(...visible.map((item) => item.totalQuantity), 0);

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Layers className="h-5 w-5" />
          Most Traded
        </CardTitle>
        <CardDescription>Items with the highest quantity on the auction house</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, index) => (
              <div key={index} className="h-11 animate-pulse rounded bg-surface" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-secondary">No market data yet.</p>
        ) : (
          <div className="space-y-1">
            {items.map((item, index) => (
              <Link
                key={item.id}
                href={`/items/${item.id}`}
                className="flex items-center gap-3 rounded px-2 py-1.5 transition-colors hover:bg-surface"
              >
                <span className="w-5 shrink-0 text-xs text-text-secondary">{index + 1}</span>
                <span
                  className="min-w-0 flex-1 truncate text-sm"
                  style={{ color: getQualityColor(item.quality ?? 'COMMON') }}
                >
                  {item.name}
                </span>
                <span className="hidden w-32 shrink-0 sm:block">
                  <span
                    className="block h-1.5 rounded bg-primary/70"
                    style={{
                      width: maxQuantity > 0 ? `${(item.totalQuantity / maxQuantity) * 100}%` : '0%',
                    }}
                  />
                </span>
                <span className="w-24 shrink-0 text-right text-sm">
                  <GoldAmount copper={item.marketPrice} />
                </span>
                <span className="w-20 shrink-0 text-right text-xs text-text-secondary">
                  {item.totalQuantity.toLocaleString()} units
                </span>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}