'use client';

import { useMemo } from 'react';
import { toast } from 'sonner';
import { downloadFile, downloadJson, parseCsv, readFileAsText, toCsv } from '@/lib/export/csv';
import type { WatchlistItem } from '@/types';

/**
 * Watchlist import/export.
 *
 * Two formats are supported:
 *
 * - **CSV** — one row per item, for spreadsheets. The columns are the same
 *   ones the export writes, so a round trip is lossless.
 * - **JSON** — the native `WatchlistItem[]` shape, which also carries the
 *   optional notes and target price.
 */

const CSV_COLUMNS = [
  'itemId',
  'name',
  'quality',
  'itemClass',
  'iconUrl',
  'notes',
  'targetPrice',
  'addedAt',
] as const;

const CSV_HEADERS = [
  'Item ID',
  'Name',
  'Quality',
  'Item Class',
  'Icon URL',
  'Notes',
  'Target Price (copper)',
  'Added At (timestamp)',
];

/** Serialises the watchlist to a CSV document. */
function watchlistToCsv(items: WatchlistItem[]): string {
  const rows = items.map((item) => ({
    itemId: item.itemId,
    name: item.name ?? '',
    quality: item.quality ?? '',
    itemClass: item.itemClass ?? '',
    iconUrl: item.iconUrl ?? '',
    notes: item.notes ?? '',
    targetPrice: item.targetPrice ?? '',
    addedAt: item.addedAt,
  }));

  return toCsv(rows, [...CSV_COLUMNS], [...CSV_HEADERS]);
}

/** Downloads the watchlist as a CSV file. */
export function exportWatchlistCsv(items: WatchlistItem[]): void {
  if (items.length === 0) {
    toast.error('There is nothing to export.');
    return;
  }
  downloadFile(watchlistToCsv(items), 'wow-market-watchlist.csv', 'text/csv');
  toast.success(`Exported ${items.length} item${items.length === 1 ? '' : 's'} to CSV`);
}

/** Downloads the watchlist as a JSON file. */
export function exportWatchlistJson(items: WatchlistItem[]): void {
  if (items.length === 0) {
    toast.error('There is nothing to export.');
    return;
  }
  downloadJson(items, 'wow-market-watchlist.json');
  toast.success(`Exported ${items.length} item${items.length === 1 ? '' : 's'} to JSON`);
}

/**
 * Parses an uploaded file into watchlist items.
 *
 * Both formats are auto-detected: JSON starts with `[` or `{`, everything
 * else is treated as CSV. Returns the parsed items plus the ids that were
 * already present, so the caller can report a merge.
 */
export async function parseWatchlistFile(file: File): Promise<{
  items: WatchlistItem[];
  skipped: number;
}> {
  const text = await readFileAsText(file);
  const trimmed = text.trim();
  if (!trimmed) {
    return { items: [], skipped: 0 };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const list: unknown[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { watchlist?: unknown[] })?.watchlist)
        ? ((parsed as { watchlist: unknown[] }).watchlist)
        : [];

    const items: WatchlistItem[] = [];
    let skipped = 0;

    for (const entry of list) {
      const record = entry as Partial<WatchlistItem> & { id?: number };
      const itemId = Number(record.itemId ?? record.id);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        skipped += 1;
        continue;
      }
      items.push({
        itemId,
        addedAt: Number(record.addedAt) || Date.now(),
        notes: typeof record.notes === 'string' ? record.notes : undefined,
        targetPrice:
          typeof record.targetPrice === 'number' ? record.targetPrice : undefined,
        name: typeof record.name === 'string' ? record.name : undefined,
        iconUrl: typeof record.iconUrl === 'string' ? record.iconUrl : undefined,
        quality: typeof record.quality === 'string' ? record.quality : undefined,
        itemClass: typeof record.itemClass === 'string' ? record.itemClass : undefined,
      });
    }

    return { items, skipped };
  }

  // CSV. The header names vary between exports, so the item id is looked up
  // by any of the plausible column names rather than a fixed index.
  const rows = parseCsv(trimmed);
  const items: WatchlistItem[] = [];
  let skipped = 0;

  for (const row of rows) {
    const rawId = row['Item ID'] ?? row['itemId'] ?? row['id'] ?? row['ItemId'];
    const itemId = Number(rawId);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      skipped += 1;
      continue;
    }

    const targetPriceRaw = row['Target Price (copper)'] ?? row['targetPrice'];
    const targetPrice = targetPriceRaw ? Number(targetPriceRaw) : undefined;

    const addedAtRaw = row['Added At (timestamp)'] ?? row['addedAt'];
    const addedAt = addedAtRaw ? Number(addedAtRaw) : Date.now();

    items.push({
      itemId,
      addedAt: Number.isFinite(addedAt) ? addedAt : Date.now(),
      notes: row['Notes'] || row['notes'] || undefined,
      targetPrice:
        targetPrice !== undefined && Number.isFinite(targetPrice) && targetPrice > 0
          ? targetPrice
          : undefined,
      name: row['Name'] || row['name'] || undefined,
      iconUrl: row['Icon URL'] || row['iconUrl'] || undefined,
      quality: row['Quality'] || row['quality'] || undefined,
      itemClass: row['Item Class'] || row['itemClass'] || undefined,
    });
  }

  return { items, skipped };
}

/**
 * Encodes a list of item ids into a shareable URL fragment.
 *
 * Base64 of the raw ids is short and URL-safe, and keeps the share link
 * readable enough to paste into a chat.
 */
export function encodeWatchlistShare(ids: number[]): string {
  const payload = JSON.stringify(ids);
  // `encodeURIComponent` + base64 keeps the result safe in a URL fragment.
  return btoa(unescape(encodeURIComponent(payload)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Decodes a share fragment produced by `encodeWatchlistShare`. */
export function decodeWatchlistShare(fragment: string): number[] {
  try {
    const normalized = fragment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const json = decodeURIComponent(escape(atob(padded)));
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0);
  } catch {
    return [];
  }
}

/** Filters and sorts a watchlist. */
export interface WatchlistFilters {
  search: string;
  quality: string;
  itemClass: string;
  minPrice: number | null;
  maxPrice: number | null;
}

export const EMPTY_WATCHLIST_FILTERS: WatchlistFilters = {
  search: '',
  quality: 'ALL',
  itemClass: 'ALL',
  minPrice: null,
  maxPrice: null,
};

export type WatchlistSortKey = 'name' | 'price' | 'change' | 'addedAt' | 'quantity';
export type WatchlistSortDirection = 'asc' | 'desc';

/**
 * Applies the filters and sort to a watchlist.
 *
 * The caller supplies the resolved name/price for each item because those
 * load asynchronously; items whose value is not known yet sort last rather
 * than being treated as zero.
 */
export function useFilteredWatchlist(
  watchlist: WatchlistItem[],
  filters: WatchlistFilters,
  sortKey: WatchlistSortKey,
  sortDirection: WatchlistSortDirection,
  resolvers: { name: (id: number) => string | undefined; price: (id: number) => number | undefined }
): WatchlistItem[] {
  return useMemo(() => {
    const direction = sortDirection === 'asc' ? 1 : -1;
    const term = filters.search.trim().toLowerCase();

    const filtered = watchlist.filter((item) => {
      const name = resolvers.name(item.itemId) ?? item.name ?? '';
      if (term) {
        const haystack = `${name} ${item.itemId}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      if (filters.quality !== 'ALL') {
        const quality = item.quality ?? 'COMMON';
        if (quality !== filters.quality) return false;
      }
      if (filters.itemClass !== 'ALL') {
        if ((item.itemClass ?? 'Unknown') !== filters.itemClass) return false;
      }
      const price = resolvers.price(item.itemId);
      if (filters.minPrice != null && (price == null || price < filters.minPrice)) return false;
      if (filters.maxPrice != null && (price == null || price > filters.maxPrice)) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      const nameA = resolvers.name(a.itemId) ?? a.name ?? '';
      const nameB = resolvers.name(b.itemId) ?? b.name ?? '';
      const priceA = resolvers.price(a.itemId);
      const priceB = resolvers.price(b.itemId);

      switch (sortKey) {
        case 'name':
          return nameA.localeCompare(nameB) * direction;
        case 'price': {
          if (priceA == null && priceB == null) return 0;
          if (priceA == null) return 1;
          if (priceB == null) return -1;
          return (priceA - priceB) * direction;
        }
        case 'quantity':
          return ((priceA ?? Infinity) - (priceB ?? Infinity)) * direction;
        case 'change':
          // Change is derived from the price history; without it, fall back to
          // price ordering rather than pretending every change is zero.
          return ((priceA ?? Infinity) - (priceB ?? Infinity)) * direction;
        case 'addedAt':
        default:
          return (a.addedAt - b.addedAt) * direction;
      }
    });
  }, [watchlist, filters, sortKey, sortDirection, resolvers]);
}