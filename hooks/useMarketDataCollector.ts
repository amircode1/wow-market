'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CacheManager } from '@/lib/database';
import { calculateItemPrices } from '@/hooks/useApi';
import type { ItemMarketSummary } from '@/lib/auction-trim';
import type { Auction, PriceSnapshot } from '@/types';

interface MarketDataCollectorOptions {
  realmId: number | null | undefined;
  auctions: Auction[];
  /**
   * Region-wide commodity summaries.
   *
   * Many tradable goods never appear in a realm's auction house at all — they
   * only have commodities listings. Collecting from the realm alone therefore
   * left those items with no snapshots, so their price chart was permanently
   * stuck on "waiting for the first market snapshot" even though the item
   * detail panel showed a live price.
   */
  commodities?: ItemMarketSummary[];
  /**
   * The market region, e.g. `us`.
   *
   * Part of the snapshot scope: the EU market and the US market are not the
   * same market, and a visitor who switches region must not get a series
   * stitched together from both.
   */
  region?: string;
  enabled?: boolean;
}

interface MarketDataCollectorState {
  isCollecting: boolean;
  error: string | null;
  lastCollectedAt: number | null;
}

/**
 * A stable empty array.
 *
 * `commodities ?? []` would hand the collector hook a brand-new array identity
 * on every render, so the collection effect (which depends on it) would rerun
 * forever, continuously rewriting every snapshot and starving the rest of the
 * page's queries — the item detail page rendered as a permanent skeleton.
 */
const EMPTY_SUMMARIES: ItemMarketSummary[] = [];

/** Persists each fetched auction response as reusable per-item market snapshots. */
export function useMarketDataCollector({
  realmId,
  auctions,
  commodities = EMPTY_SUMMARIES,
  region = 'us',
  enabled = true,
}: MarketDataCollectorOptions): MarketDataCollectorState {
  const queryClient = useQueryClient();
  const [state, setState] = useState<MarketDataCollectorState>({
    isCollecting: false,
    error: null,
    lastCollectedAt: null,
  });
  // Read through a ref so the collection effect (which intentionally runs on a
  // single pass) can tell a first collection from a repeat one.
  const lastCollectedRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled || !realmId) return;
    if (auctions.length === 0 && commodities.length === 0) return;

    let cancelled = false;
    const currentRealmId = realmId;
    const currentRegion = region;
    const timestamp = Date.now();
    const previousTimestamp = lastCollectedRef.current;

    async function collect() {
      setState((current) => ({ ...current, isCollecting: true, error: null }));

      try {
        const grouped = new Map<number, Auction[]>();
        for (const auction of auctions) {
          const itemId = auction.item?.id;
          if (!itemId) continue;
          const itemAuctions = grouped.get(itemId) ?? [];
          itemAuctions.push(auction);
          grouped.set(itemId, itemAuctions);
        }

        // Keyed by item id *and scope* so a realm listing and a commodities
        // listing for the same item stay two separate series instead of
        // competing points on one chart. They are different markets with
        // different prices, and mixing them would draw a line that never
        // existed.
        const snapshotsByItem = new Map<string, PriceSnapshot>();
        const realmScope = `${currentRegion}:realm:${currentRealmId}`;
        const commodityScope = `${currentRegion}:commodities`;

        for (const [itemId, itemAuctions] of grouped) {
          const prices = calculateItemPrices(itemAuctions, 'realm');
          if (!prices) continue;
          snapshotsByItem.set(`${realmScope}:${itemId}`, {
            id: `${itemId}-${realmScope}-${timestamp}`,
            itemId,
            realmId: currentRealmId,
            scope: realmScope,
            timestamp,
            minBuyout: prices.minPrice,
            maxBuyout: prices.maxPrice,
            avgPrice: prices.avgPrice,
            medianPrice: prices.medianPrice,
            marketPrice: prices.marketPrice,
            totalListings: prices.totalListings,
            totalQuantity: prices.totalQuantity,
            uniqueSellers: 0,
            priceStdDev: 0,
            listings: [],
          });
        }

        // Commodities are region-wide and, for trade goods, the better signal —
        // `useItemPrices` also prefers them. Writing them last keeps the chart
        // consistent with the price shown in the item detail panel.
        for (const summary of commodities) {
          if (!summary?.id || !(summary.minPrice > 0)) continue;
          snapshotsByItem.set(`${commodityScope}:${summary.id}`, {
            id: `${summary.id}-${commodityScope}-${timestamp}`,
            itemId: summary.id,
            realmId: currentRealmId,
            scope: commodityScope,
            timestamp,
            minBuyout: summary.minPrice,
            maxBuyout: summary.maxPrice,
            avgPrice: summary.avgPrice,
            medianPrice: summary.medianPrice,
            marketPrice: summary.marketPrice,
            totalListings: summary.totalListings,
            totalQuantity: summary.totalQuantity,
            uniqueSellers: 0,
            priceStdDev: 0,
            listings: [],
          });
        }

        const snapshots = [...snapshotsByItem.values()];

        await Promise.all([
          CacheManager.cacheAuctions(currentRealmId, auctions, timestamp).catch(() => undefined),
          CacheManager.savePriceSnapshots(snapshots),
        ]);

        if (cancelled) return;
        lastCollectedRef.current = timestamp;
        setState({ isCollecting: false, error: null, lastCollectedAt: timestamp });

        // Note: the market-movers query is deliberately NOT invalidated here.
        // It is keyed on `lastCollectedAt`, so publishing a new timestamp
        // already gives it a new key and triggers the recompute. Removing the
        // query instead would blank the mounted movers list and force a second
        // full render pass on every single refresh.
        //
        // `priceHistory` is still cleared, but only for the realm we just wrote,
        // and only when something actually changed — otherwise the item detail
        // chart reads a stale empty array from the cache.
        if (previousTimestamp !== null && previousTimestamp !== timestamp) {
          queryClient.removeQueries({ queryKey: ['priceHistory'] });
        }
      } catch (error) {
        if (cancelled) return;
        setState({
          isCollecting: false,
          error: error instanceof Error ? error.message : 'Failed to collect market data',
          lastCollectedAt: null,
        });
      }
    }

    collect();
    return () => {
      cancelled = true;
    };
  }, [auctions, commodities, enabled, queryClient, realmId, region]);

  return state;
}