'use client';

import { useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { formatGold } from '@/lib/utils';
import type { ItemListing } from '@/hooks/useApi';

interface MarketDepthProps {
  listings: ItemListing[];
  className?: string;
}

interface DepthBucket {
  /** Lower bound of the price band, in copper. */
  from: number;
  /** Upper bound of the price band, in copper. */
  to: number;
  /** Number of listings in the band. */
  listings: number;
  /** Total quantity available in the band. */
  quantity: number;
}

/**
 * Buckets listings into price bands.
 *
 * The band width is derived from the data rather than fixed, so the histogram
 * stays readable whether the item trades for 20 copper or 20,000 gold.
 */
function buildBuckets(listings: ItemListing[]): { buckets: DepthBucket[]; maxQuantity: number } {
  if (listings.length === 0) return { buckets: [], maxQuantity: 0 };

  const prices = listings.map((listing) => listing.unitPrice).filter((price) => price > 0);
  if (prices.length === 0) return { buckets: [], maxQuantity: 0 };

  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min;

  // Ten bands, or fewer when the price range is tiny. A single band for a flat
  // market is more honest than ten identical columns.
  const bandCount = span <= 0 ? 1 : Math.min(10, Math.max(2, Math.ceil(Math.sqrt(listings.length))));
  const bandWidth = span / bandCount;

  const buckets: DepthBucket[] = [];
  for (let i = 0; i < bandCount; i++) {
    const from = min + bandWidth * i;
    const to = i === bandCount - 1 ? max : min + bandWidth * (i + 1);
    buckets.push({ from, to, listings: 0, quantity: 0 });
  }

  for (const listing of listings) {
    const index = bandWidth > 0
      ? Math.min(bandCount - 1, Math.floor((listing.unitPrice - min) / bandWidth))
      : 0;
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.listings += 1;
    bucket.quantity += listing.quantity;
  }

  const maxQuantity = Math.max(...buckets.map((bucket) => bucket.quantity), 0);
  return { buckets, maxQuantity };
}

/**
 * Market depth histogram.
 *
 * Shows how much supply sits at each price band, so a trader can see whether
 * a price level is thin (easy to move the market) or thick (a wall).
 */
export function MarketDepth({ listings, className }: MarketDepthProps) {
  const { buckets, maxQuantity } = useMemo(() => buildBuckets(listings), [listings]);

  const totalQuantity = useMemo(
    () => listings.reduce((sum, listing) => sum + listing.quantity, 0),
    [listings]
  );

  if (buckets.length === 0) {
    return (
      <Card className={className}>
        <CardHeader>
          <CardTitle>Market Depth</CardTitle>
          <CardDescription>Supply distribution across price bands</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-text-secondary">
            No listings available to build a depth profile.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>Market Depth</CardTitle>
        <CardDescription>
          {listings.length.toLocaleString()} listings · {totalQuantity.toLocaleString()} units available
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex h-40 items-end gap-1" role="img" aria-label="Market depth histogram">
          {buckets.map((bucket, index) => {
            const height = maxQuantity > 0 ? (bucket.quantity / maxQuantity) * 100 : 0;
            const label = `${formatGold(bucket.from)} to ${formatGold(bucket.to)}`;
            return (
              <div
                key={`${bucket.from}-${index}`}
                className="group relative flex flex-1 flex-col justify-end"
                title={`${label}: ${bucket.listings} listings, ${bucket.quantity} units`}
              >
                <div
                  className="w-full rounded-t bg-primary/70 transition-colors group-hover:bg-primary"
                  style={{ height: `${Math.max(height, 2)}%` }}
                />
              </div>
            );
          })}
        </div>

        <div className="mt-2 flex justify-between text-xs text-text-secondary">
          <span>{formatGold(buckets[0].from)}</span>
          <span>
            {formatGold(buckets[Math.floor(buckets.length / 2)].to)}
          </span>
          <span>{formatGold(buckets[buckets.length - 1].to)}</span>
        </div>

        {/* Detail rows for the populated bands. */}
        <div className="mt-4 space-y-1">
          {buckets
            .filter((bucket) => bucket.listings > 0)
            .map((bucket, index) => (
              <div
                key={`row-${bucket.from}-${index}`}
                className="flex items-center justify-between rounded px-2 py-1 text-xs hover:bg-surface"
              >
                <span className="text-text-secondary">
                  {formatGold(bucket.from)} – {formatGold(bucket.to)}
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-text-secondary">{bucket.listings} listings</span>
                  <span className="font-medium">{bucket.quantity.toLocaleString()} units</span>
                </span>
              </div>
            ))}
        </div>
      </CardContent>
    </Card>
  );
}