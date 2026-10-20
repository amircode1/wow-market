'use client';

import { useMemo } from 'react';
import { useAuctionData, useCommoditiesData } from '@/hooks/useApi';
import { useRegionStore, useRealmStore } from '@/store';
import type { ItemMarketSummary } from '@/lib/auction-trim';

/**
 * Items related to a given item.
 *
 * "Related" here means *the same item class*, optionally narrowed to the same
 * subclass — which is exactly the relationship a trader browsing for
 * alternatives cares about ("other herbs", "other swords"). It is computed
 * from the live market summaries, so no extra network requests are needed.
 */
export interface RelatedItem {
  id: number;
  name: string;
  marketPrice: number;
  totalQuantity: number;
  totalListings: number;
  category?: string;
  quality?: string;
  iconUrl?: string | null;
}

export interface UseRelatedItemsResult {
  items: RelatedItem[];
  isLoading: boolean;
}

/** How many related items to return. */
const RELATED_LIMIT = 12;

/**
 * Items in the same class/subclass, ordered by how similar they are and then
 * by how active their market is.
 */
export function useRelatedItems(
  itemId: number,
  options: { itemClass?: string; itemSubclass?: string; category?: string } = {}
): UseRelatedItemsResult {
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  const auctionQuery = useAuctionData(selectedRealmId || 0);
  const commoditiesQuery = useCommoditiesData(Boolean(selectedRealmId));

  const items = useMemo<RelatedItem[]>(() => {
    const summaries: ItemMarketSummary[] = [
      ...(commoditiesQuery.data?.summaries ?? []),
      ...(auctionQuery.data?.summaries ?? []),
    ];
    if (summaries.length === 0) return [];

    // Deduplicate by id, keeping the cheapest (most relevant) price.
    const byId = new Map<number, ItemMarketSummary>();
    for (const summary of summaries) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }

    const scored: Array<{ item: RelatedItem; score: number }> = [];

    for (const summary of byId.values()) {
      if (summary.id === itemId) continue;
      if (!summary.name) continue;

      let score = 0;
      const sameCategory = summary.category && summary.category === options.category;
      const sameClass = summary.itemClass && summary.itemClass === options.itemClass;
      const sameSubclass = summary.itemSubclass && summary.itemSubclass === options.itemSubclass;

      if (sameSubclass) score += 100;
      else if (sameClass) score += 50;
      else if (sameCategory) score += 25;
      else continue;

      // Among equally similar items, the more liquid ones are more useful.
      score += Math.min(20, Math.log10(Math.max(summary.totalQuantity, 1)) * 5);

      scored.push({
        item: {
          id: summary.id,
          name: summary.name,
          marketPrice: summary.marketPrice,
          totalQuantity: summary.totalQuantity,
          totalListings: summary.totalListings,
          category: summary.category,
          quality: summary.quality,
          iconUrl: null,
        },
        score,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, RELATED_LIMIT).map((entry) => entry.item);
  }, [
    auctionQuery.data?.summaries,
    commoditiesQuery.data?.summaries,
    itemId,
    options.category,
    options.itemClass,
    options.itemSubclass,
  ]);

  return {
    items,
    isLoading: auctionQuery.isLoading || commoditiesQuery.isLoading,
  };
}
