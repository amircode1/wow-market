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

/** Upstream pages pulled per search to build the ranking pool. */
const UPSTREAM_PAGES = 3;
/** Blizzard returns this many per page; total hydration budget per query. */
const UPSTREAM_PAGE_SIZE = 20;
const MAX_HYDRATE = 60;
/** Client-facing results per page. */
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;

const DETAIL_CONCURRENCY = 8;
const MEDIA_CONCURRENCY = 4;

interface SearchResultItem extends Item {
  iconUrl?: string | null;
}

/**
 * In-process cache of the *ranked* candidate pool per region+query.
 *
 * Pagination is served by slicing this pool, so page 2 is a pure array slice
 * instead of another round of Blizzard calls. This is what makes infinite
 * scroll report a correct `pageCount` — the previous implementation copied
 * Blizzard's page count while only ever returning 12 locally-ranked items.
 */
const poolCache = new Map<string, { items: SearchResultItem[]; expires: number }>();
const POOL_TTL_MS = 10 * 60 * 1000;
const POOL_MAX_ENTRIES = 50;

function poolKey(region: string, query: string): string {
  return `${region}|${query.toLowerCase()}`;
}

function readPool(region: string, query: string): SearchResultItem[] | null {
  const key = poolKey(region, query);
  const entry = poolCache.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    poolCache.delete(key);
    return null;
  }
  return entry.items;
}

function writePool(region: string, query: string, items: SearchResultItem[]): void {
  // Never cache an empty result. A query can legitimately come back empty
  // because the learned name index is still cold, and caching that would pin
  // "no results" for the full TTL — the next identical query would short-circuit
  // to the cached void even after the index had learned the names. Empty
  // responses are cheap to recompute and upstream results are CDN-cached anyway.
  if (items.length === 0) return;

  if (poolCache.size >= POOL_MAX_ENTRIES) {
    // Map preserves insertion order, so the first key is the oldest entry.
    const oldest = poolCache.keys().next();
    if (!oldest.done) poolCache.delete(oldest.value);
  }
  poolCache.set(poolKey(region, query), { items, expires: Date.now() + POOL_TTL_MS });
}

/** Normalises `?page=` so `?page=abc` or `?page=-3` can never reach Blizzard. */
function parsePositiveInt(value: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function extractIds(results: unknown[]): number[] {
  const ids: number[] = [];
  for (const result of results) {
    const candidate = result as Record<string, any>;
    const raw = candidate?.data?.id ?? candidate?.id ?? candidate?.data?.key?.id ?? candidate?.key?.id;
    const id = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') || '').trim();
  const region = searchParams.get('region') || 'us';
  const pageSize = parsePositiveInt(searchParams.get('limit'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  if (query.length < MIN_QUERY_LENGTH) {
    return NextResponse.json(
      { error: `Query must be at least ${MIN_QUERY_LENGTH} characters`, query, page: 1, pageCount: 0, results: [] },
      { status: 400 }
    );
  }

  try {
    // Ensure previously learned names are loaded before we consult the index,
    // otherwise the first request after a restart would report no prefix hits.
    await itemNameIndexReady;

    const api = getBlizzardAPI(request);
    const cached = readPool(region, query);
    let servedFromIndex = false;
    let rankedPool = cached;

    if (!rankedPool) {
      const tokens = tokenize(query);

      // Blizzard's name filter only matches complete words, so a partially
      // typed query ("obsid") returns nothing upstream. When the learned index
      // recognises the prefix we answer from it and skip the upstream call
      // entirely; a cold index simply falls through to the normal path.
      const indexHits = tokens.length === 1 ? itemNameIndex.findByPrefix(query) : [];
      const fromIndex =
        indexHits.length > 0
          ? rankByRelevance<SearchResultItem>(indexHits as unknown as SearchResultItem[], query, {
              requireAllTokens: true,
              requirePlausible: false,
            })
          : [];

      if (fromIndex.length > 0) {
        rankedPool = fromIndex;
        servedFromIndex = true;
      } else {
        // For multi-token queries we also sweep the longest token, because
        // Blizzard's filter misses reordered or partially-typed word order.
        const upstreamQueries =
          tokens.length > 1 ? [query, [...tokens].sort((a, b) => b.length - a.length)[0]] : [query];
        const perQuery = Math.max(1, Math.ceil(UPSTREAM_PAGES / upstreamQueries.length));

        const collected = await mapWithConcurrency(upstreamQueries, 2, async (upstreamQuery) => {
          const pages = await mapWithConcurrency(
            Array.from({ length: perQuery }, (_, index) => index + 1),
            2,
            (resultPage) => api.searchItems(upstreamQuery, resultPage, UPSTREAM_PAGE_SIZE)
          );
          return pages.flatMap((page) => (page as { results?: unknown[] })?.results ?? []);
        });

        const idsToHydrate = extractIds(collected.flat()).slice(0, MAX_HYDRATE);

        const hydrated = await mapWithConcurrency(idsToHydrate, DETAIL_CONCURRENCY, async (id) => {
          try {
            return await api.getItemDetails(id);
          } catch {
            return null;
          }
        });

        const detailPool = hydrated.filter((item): item is Item => Boolean(item));
        // Remember every name we see so later partial queries can be answered
        // from the local index instead of a doomed upstream call.
        itemNameIndex.learn(detailPool);

        // The cache holds the *full* ranked pool, not just one page's worth —
        // otherwise page 2 would be empty for every query.
        rankedPool = rankByRelevance<SearchResultItem>(detailPool, query, {
          requireAllTokens: true,
          requirePlausible: true,
        });
      }

      writePool(region, query, rankedPool);
    }

    const total = rankedPool.length;
    const page = parsePositiveInt(searchParams.get('page'), 1, Number.MAX_SAFE_INTEGER);
    const start = (page - 1) * pageSize;
    const slice = rankedPool.slice(start, start + pageSize);

    // Icons are resolved per response, only for the rows actually being sent,
    // and `getItemMedia` results are stable enough that the CDN cache absorbs
    // the repeat cost across page views.
    const results = await mapWithConcurrency(slice, MEDIA_CONCURRENCY, async (item) => {
      if (item.iconUrl) return item;
      try {
        const media = await api.getItemMedia(item.id);
        const iconUrl =
          media?.assets?.find((asset) => asset.key === 'icon')?.value ??
          media?.assets?.[0]?.value ??
          null;
        return iconUrl ? { ...item, iconUrl } : item;
      } catch {
        return item;
      }
    });

    return NextResponse.json(
      {
        page,
        pageSize,
        maxPageSize: pageSize,
        pageCount: total === 0 ? 0 : Math.max(1, Math.ceil(total / pageSize)),
        resultCount: total,
        resultCountCapped: total >= MAX_HYDRATE,
        servedFromIndex,
        query,
        results,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
        },
      }
    );
  } catch (error) {
    console.error('[items/search] failed:', error instanceof Error ? error.message : error);
    // Never forward upstream error bodies to the client.
    return NextResponse.json(
      { error: 'Search is temporarily unavailable. Please try again.' },
      { status: 502 }
    );
  }
}

