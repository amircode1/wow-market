'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRegionStore } from '@/store';

export const MIN_SUGGESTION_LENGTH = 2;

export interface ItemSuggestion {
  id: number;
  name: string;
  iconUrl: string | null;
  quality: string | null;
  itemClass: string | null;
  itemLevel: number | null;
}

interface SuggestionsResponse {
  query: string;
  suggestions: ItemSuggestion[];
}

/**
 * Debounces a rapidly-changing value. The pending value is discarded whenever
 * the input changes again, so trailing whitespace never blocks the update the
 * way a naive `endsWith(' ')` guard did.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

/**
 * Fetches typeahead suggestions for `query`.
 *
 * React Query gives us caching and request dedup for free, but it does not
 * cancel an already-issued `fetch`, so we thread an `AbortController` through
 * the signal to stop superseded keystrokes from wasting upstream calls.
 */
export function useItemSuggestions(query: string) {
  const { selectedRegion } = useRegionStore();
  const trimmed = query.trim();
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  return useQuery<SuggestionsResponse>({
    queryKey: ['items', 'suggestions', trimmed, selectedRegion],
    queryFn: async ({ signal }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Merge the query's signal with our own so React Query's cancellation
      // and the explicit per-request controller both work.
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort);

      try {
        const response = await fetch(
          `/api/blizzard/items/suggestions?q=${encodeURIComponent(trimmed)}&region=${selectedRegion}`,
          { signal: controller.signal }
        );
        if (!response.ok) throw new Error('Failed to fetch suggestions');
        return (await response.json()) as SuggestionsResponse;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },
    enabled: trimmed.length >= MIN_SUGGESTION_LENGTH,
    staleTime: 5 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    retry: 1,
  });
}
