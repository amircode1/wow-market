'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useWowTokenPrice } from '@/hooks/useApi';
import { aggregateToOHLCV } from '@/lib/price-calculator';
import { PriceChart } from '@/components/charts/PriceChart';
import { formatGold } from '@/lib/utils';
import { normalizeTimeframe } from '@/lib/timeframes';
import { useRegionStore } from '@/store';
import { GoldAmount } from '@/components/ui/GoldAmount';

interface TokenObservation {
  timestamp: number;
  price: number;
}

/** How many token readings to retain locally. */
const MAX_TOKEN_OBSERVATIONS = 120;

/** Stable so the memoized chart below never sees a new function identity. */
const formatChartGold = (price: number) => formatGold(Math.round(price));

export const DashboardPriceChart = memo(function DashboardPriceChart({ itemId, realmId, timeframe }: { itemId: number; realmId: number; timeframe: string }) {
  const token = useWowTokenPrice();
  const selectedRegion = useRegionStore((state) => state.selectedRegion);
  const [observations, setObservations] = useState<TokenObservation[]>([]);
  // The previous mapping compared against uppercase '1M'/'1W' while the
  // dashboard store held lowercase values, so it always fell through to '1h'
  // and the timeframe buttons had no effect on the candles.
  const normalizedTimeframe = useMemo(() => normalizeTimeframe(timeframe), [timeframe]);

  // Depend on the price *number*, not the whole `token.data` object. The
  // object is new on every refetch, so an object dependency re-ran the effect
  // (and appended a duplicate observation) even when the price was unchanged.
  const tokenPrice = token.data?.price ?? 0;

  useEffect(() => {
    const storageKey = `wow-token-history-${selectedRegion}`;
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) || '[]') as TokenObservation[];
      setObservations(Array.isArray(stored) ? stored : []);
    } catch {
      setObservations([]);
    }
  }, [selectedRegion]);

  useEffect(() => {
    if (!(tokenPrice > 0)) return;

    const storageKey = `wow-token-history-${selectedRegion}`;
    let stored: TokenObservation[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]');
      stored = Array.isArray(parsed) ? parsed : [];
    } catch {
      stored = [];
    }

    // Skip when the newest reading already has this price: appending again
    // would add a duplicate candle and rebuild the chart for no new
    // information.
    if (stored.length > 0 && stored[stored.length - 1].price === tokenPrice) {
      setObservations((current) => (current === stored ? current : stored));
      return;
    }

    const next = [...stored, { timestamp: Date.now(), price: tokenPrice }].slice(-MAX_TOKEN_OBSERVATIONS);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Recover from a full/corrupted localStorage without breaking the chart.
      try {
        localStorage.removeItem(storageKey);
        localStorage.setItem(storageKey, JSON.stringify(next.slice(-30)));
      } catch {
        // The in-memory state is still enough to render the latest candle.
      }
    }
    setObservations(next);
  }, [selectedRegion, tokenPrice]);

  const chartData = useMemo(() => aggregateToOHLCV(
    observations.map((observation) => ({
      itemId: 0,
      realmId: 0,
      timestamp: observation.timestamp,
      minBuyout: observation.price,
      maxBuyout: observation.price,
      avgPrice: observation.price,
      medianPrice: observation.price,
      marketPrice: observation.price,
      totalListings: 1,
      totalQuantity: 1,
      uniqueSellers: 0,
      priceStdDev: 0,
      listings: [],
    })),
    normalizedTimeframe
  ), [observations, normalizedTimeframe]);

  if (token.isLoading) return <div className="h-64 animate-pulse rounded-lg bg-surface" />;
  if (token.error || !token.data) return <EmptyChart message="WoW Token price could not be loaded." />;
  return <div>
    <div className="mb-3 text-center text-lg font-semibold"><GoldAmount copper={token.data.price} /></div>
    <PriceChart
      data={chartData}
      height={220}
      showVolume={false}
      timeframe={normalizedTimeframe}
      priceFormatter={formatChartGold}
    />
  </div>;
});

function EmptyChart({ message }: { message: string }) {
  return <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface/50 px-6 text-center"><BarChart3 className="mb-3 h-8 w-8 text-text-tertiary" /><p className="font-medium">No historical market data</p><p className="mt-1 text-sm text-text-secondary">{message}</p></div>;
}
