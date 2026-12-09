'use client';

import { useQuery } from '@tanstack/react-query';
import { useEditionStore, useRegionStore } from '@/store';
import { blizzardAPI } from '@/lib/blizzard-api';

/**
 * A stable empty result.
 *
 * A fresh `{}` on every render would invalidate every `useMemo` that depends
 * on the icon map, which is what the dashboard widgets do.
 */
const EMPTY_ICONS: Record<string, string> = {};

/**
 * Icon URLs for a batch of items.
 *
 * The market browser renders 50 rows at a time, and every row needs an icon.
 * Fetching them one at a time would be 50 requests; the batch route resolves
 * them in a single call.
 *
 * Items whose `fileDataId` is already known are turned into a URL locally and
 * cost no request at all. That matters because the summaries the market routes
 * return carry the file id once the background crawl has resolved it, and
 * asking the batch route for them again would mean re-fetching what the
 * server already knows — and, on a cold client cache, showing placeholders
 * for items whose icon the server had already resolved.
 *
 * The result is cached per id-set by React Query, so paging through the
 * market re-uses the icons that were already resolved.
 */
export function useItemIcons(
  itemIds: number[],
  fileDataIds?: Map<number, number>
): Record<string, string> {
  const { selectedRegion } = useRegionStore();
  const { selectedEdition } = useEditionStore();

  // The key is the sorted id list, so the same set in a different order hits
  // the same cache entry.
  const key = [...new Set(itemIds)].sort((a, b) => a - b).join(',');

  // Only the ids the server has not resolved yet have to be fetched.
  const unresolvedKey = key
    .split(',')
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && !fileDataIds?.has(id))
    .sort((a, b) => a - b)
    .join(',');

  const query = useQuery({
    queryKey: ['item-icons', selectedRegion, selectedEdition, unresolvedKey],
    queryFn: async () => {
      if (!unresolvedKey) return EMPTY_ICONS;
      const response = await fetch(
        `/api/blizzard/items/media?ids=${encodeURIComponent(unresolvedKey)}&region=${selectedRegion}&edition=${selectedEdition}`
      );
      if (!response.ok) throw new Error('Failed to fetch item icons');
      const data = await response.json() as { icons: Record<string, string> };
      return data.icons ?? EMPTY_ICONS;
    },
    enabled: unresolvedKey.length > 0,
    staleTime: 30 * 24 * 60 * 60 * 1000,
  });

  if (!fileDataIds || fileDataIds.size === 0) {
    return query.data ?? EMPTY_ICONS;
  }

  // Merge the locally known icons with the fetched ones. The local ones win,
  // because the server already resolved them.
  const merged: Record<string, string> = { ...(query.data ?? EMPTY_ICONS) };
  for (const [id, fileDataId] of fileDataIds) {
    merged[String(id)] = blizzardAPI.getItemIconUrl(id, fileDataId);
  }
  return merged;
}
