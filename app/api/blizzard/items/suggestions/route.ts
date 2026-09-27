import { NextRequest, NextResponse } from 'next/server';
import { getBlizzardAPI } from '@/lib/blizzard-api-helper';
import {
  MIN_QUERY_LENGTH,
  mapWithConcurrency,
  rankByRelevance,
  tokenize,
} from '@/lib/search-ranking';
import type { Item } from '@/types';
import { itemNameIndex, itemNameIndexReady } from '@/lib/item-name-index';

/** Maximum suggestions returned to the typeahead dropdown. */
const SUGGESTION_LIMIT = 8;
/** Kept deliberately small — this endpoint runs on every keystroke. */
const CANDIDATE_BUDGET = 20;
const HYDRATE_CONCURRENCY = 8;
const MEDIA_CONCURRENCY = 4;

export interface ItemSuggestion {
  id: number;
  name: string;
  iconUrl: string | null;
  quality: string | null;
  itemClass: string | null;
  itemLevel: number | null;
}

/**
 * Lightweight typeahead endpoint backing the search combobox.
 *
 * Unlike `/items/search` it only hydrates as many candidates as it needs and
 * returns a small projection (no `level`, `stats`, `preview_item`, …), which
 * keeps the per-keystroke payload small.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') || '').trim();
  const region = searchParams.get('region') || 'us';

  if (query.length < MIN_QUERY_LENGTH) {
    return NextResponse.json({ query, suggestions: [] });
  }

  try {
    // Prefers locally-known names, so make sure the snapshot has been restored.
    await itemNameIndexReady;

    const api = getBlizzardAPI(request);
    const tokens = tokenize(query);
    let candidates: Item[] = [];

    // Blizzard's name filter only matches whole words, so a half-typed prefix
    // would always come back empty. The learned index answers those queries
    // locally; only fall through to the network when it knows nothing.
    const indexHits = tokens.length === 1 ? itemNameIndex.findByPrefix(query, CANDIDATE_BUDGET) : [];
    if (indexHits.length > 0) {
      candidates = await mapWithConcurrency(indexHits, HYDRATE_CONCURRENCY, async (entry) => {
        try {
          return await api.getItemDetails(entry.id);
        } catch {
          return null;
        }
      }).then((items) => items.filter((item): item is Item => Boolean(item)));
    } else {
      const upstreamQueries =
        tokens.length > 1 ? [query, [...tokens].sort((a, b) => b.length - a.length)[0]] : [query];

      // Typeahead only ever shows the first couple of pages worth of results.
      const perQuery = Math.max(1, Math.ceil(2 / upstreamQueries.length));

      const collected = await mapWithConcurrency(upstreamQueries, 2, async (upstreamQuery) => {
        const pages = await mapWithConcurrency(
          Array.from({ length: perQuery }, (_, index) => index + 1),
          2,
          (resultPage) => api.searchItems(upstreamQuery, resultPage, 10)
        );
        return pages.flatMap((page) => (page as { results?: unknown[] })?.results ?? []);
      });

      const ids: number[] = [];
      for (const result of collected.flat()) {
        const candidate = result as Record<string, any>;
        const raw = candidate?.data?.id ?? candidate?.id ?? candidate?.data?.key?.id ?? candidate?.key?.id;
        const id = typeof raw === 'number' ? raw : Number(raw);
        if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
      }

      const hydrated = await mapWithConcurrency(
        ids.slice(0, CANDIDATE_BUDGET),
        HYDRATE_CONCURRENCY,
        async (id) => {
          try {
            return await api.getItemDetails(id);
          } catch {
            return null;
          }
        }
      );
      candidates = hydrated.filter((item): item is Item => Boolean(item));
      itemNameIndex.learn(candidates);
    }

    const ranked = rankByRelevance<Item>(candidates, query, {
      requireAllTokens: true,
      requirePlausible: true,
    }).slice(0, SUGGESTION_LIMIT);

    const suggestions = await mapWithConcurrency(ranked, MEDIA_CONCURRENCY, async (item) => {
      let iconUrl: string | null = null;
      try {
        const media = await api.getItemMedia(item.id);
        iconUrl =
          media?.assets?.find((asset) => asset.key === 'icon')?.value ??
          media?.assets?.[0]?.value ??
          null;
      } catch {
        // Icon is optional — the combobox falls back to a text-only row.
      }
      return {
        id: item.id,
        name: item.name,
        iconUrl,
        quality: item.quality?.name ?? null,
        itemClass: item.item_class?.name ?? null,
        itemLevel: typeof item.level === 'number' ? item.level : null,
      } satisfies ItemSuggestion;
    });

    return NextResponse.json(
      { query, suggestions },
      { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' } }
    );
  } catch (error) {
    console.error('[items/suggestions] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ query, suggestions: [] });
  }
}
