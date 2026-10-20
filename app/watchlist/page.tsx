'use client';

import * as React from 'react';
import {
  Star,
  Trash2,
  ArrowUpDown,
  Search,
  AlertCircle,
  Download,
  Upload,
  Share2,
  LayoutGrid,
  Rows3,
  Check,
  X,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { useWatchlist, usePriceAlerts } from '@/lib/storage';
import { useItemDetails, useItemMedia, useItemPrices } from '@/hooks/useApi';
import { useRealmStore, useRegionStore } from '@/store';
import { cn, getQualityColor } from '@/lib/utils';
import { GoldAmount } from '@/components/ui/GoldAmount';
import {
  decodeWatchlistShare,
  encodeWatchlistShare,
  EMPTY_WATCHLIST_FILTERS,
  exportWatchlistCsv,
  exportWatchlistJson,
  parseWatchlistFile,
  useFilteredWatchlist,
  type WatchlistFilters,
  type WatchlistSortDirection,
  type WatchlistSortKey,
} from '@/lib/watchlist-io';

const QUALITY_OPTIONS = ['ALL', 'POOR', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY', 'ARTIFACT'];

type ViewMode = 'table' | 'grid';

export default function WatchlistPage() {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [sortKey, setSortKey] = React.useState<WatchlistSortKey>('addedAt');
  const [sortDirection, setSortDirection] = React.useState<WatchlistSortDirection>('desc');
  const [selectedItemId, setSelectedItemId] = React.useState<number | null>(null);
  const [checked, setChecked] = React.useState<Set<number>>(() => new Set());
  const [viewMode, setViewMode] = React.useState<ViewMode>('table');
  const [quality, setQuality] = React.useState('ALL');
  const [itemClass, setItemClass] = React.useState('ALL');
  const [minPrice, setMinPrice] = React.useState('');
  const [maxPrice, setMaxPrice] = React.useState('');

  const { watchlist, addToWatchlist, removeFromWatchlist, clearWatchlist } = useWatchlist();
  const { createAlert } = usePriceAlerts();
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  // Caches populated by WatchlistRow renders so the parent can sort by
  // name/price even though details load asynchronously in child components.
  const [nameCache, setNameCache] = React.useState<Record<number, string>>({});
  const [priceCache, setPriceCache] = React.useState<Record<number, number>>({});

  const handleNameLoaded = React.useCallback((itemId: number, name: string) => {
    setNameCache((prev) => (prev[itemId] === name ? prev : { ...prev, [itemId]: name }));
  }, []);

  const handlePriceLoaded = React.useCallback((itemId: number, marketPrice: number) => {
    setPriceCache((prev) => (prev[itemId] === marketPrice ? prev : { ...prev, [itemId]: marketPrice }));
  }, []);

  const resolvers = React.useMemo(
    () => ({
      name: (id: number) => nameCache[id],
      price: (id: number) => priceCache[id],
    }),
    [nameCache, priceCache]
  );

  const filters: WatchlistFilters = React.useMemo(
    () => ({
      search: searchQuery,
      quality,
      itemClass,
      minPrice: minPrice ? Number(minPrice) * 10000 : null,
      maxPrice: maxPrice ? Number(maxPrice) * 10000 : null,
    }),
    [searchQuery, quality, itemClass, minPrice, maxPrice]
  );

  const rows = useFilteredWatchlist(watchlist, filters, sortKey, sortDirection, resolvers);

  const itemClasses = React.useMemo(() => {
    const classes = new Set<string>();
    for (const item of watchlist) {
      if (item.itemClass) classes.add(item.itemClass);
    }
    return ['ALL', ...Array.from(classes).sort()];
  }, [watchlist]);

  const selectedWatchlistItem = watchlist.find((item) => item.itemId === selectedItemId) ?? watchlist[0] ?? null;

  /** Toggles the checked state of one item. */
  const toggleChecked = (itemId: number) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  /** Selects or deselects every visible row. */
  const toggleAll = () => {
    setChecked((prev) => {
      const allChecked = rows.length > 0 && rows.every((item) => prev.has(item.itemId));
      const next = new Set(prev);
      for (const item of rows) {
        if (allChecked) next.delete(item.itemId);
        else next.add(item.itemId);
      }
      return next;
    });
  };

  const handleBulkRemove = () => {
    const ids = Array.from(checked);
    if (ids.length === 0) return;
    for (const id of ids) removeFromWatchlist(id);
    setChecked(new Set());
    toast.success(`Removed ${ids.length} item${ids.length === 1 ? '' : 's'}`);
  };

  const handleBulkExport = () => {
    const selected = watchlist.filter((item) => checked.has(item.itemId));
    if (selected.length === 0) {
      toast.error('Select at least one item to export.');
      return;
    }
    exportWatchlistCsv(selected);
  };

  const handleBulkAlert = () => {
    const selected = watchlist.filter((item) => checked.has(item.itemId));
    if (selected.length === 0) {
      toast.error('Select at least one item to alert on.');
      return;
    }
    if (!selectedRealmId) {
      toast.error('Select a realm before creating alerts.');
      return;
    }
    // A "below current price" alert on each item: the user can edit the
    // target later from the alerts page.
    for (const item of selected) {
      const price = priceCache[item.itemId];
      if (!price) continue;
      createAlert(item.itemId, selectedRealmId, 'below', Math.round(price * 0.9));
    }
    toast.success(`Created alerts for ${selected.length} item${selected.length === 1 ? '' : 's'}`);
  };

  const handleShare = async () => {
    const ids = watchlist.map((item) => item.itemId);
    if (ids.length === 0) {
      toast.error('There is nothing to share.');
      return;
    }
    const fragment = encodeWatchlistShare(ids);
    const url = `${window.location.origin}/watchlist#${fragment}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Shareable watchlist link copied');
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';

    try {
      const { items, skipped } = await parseWatchlistFile(file);
      if (items.length === 0) {
        toast.error('No valid items found in that file.');
        return;
      }
      const existing = new Set(watchlist.map((item) => item.itemId));
      let added = 0;
      for (const item of items) {
        if (existing.has(item.itemId)) continue;
        addToWatchlist(item.itemId, item.notes, item.targetPrice, {
          name: item.name,
          iconUrl: item.iconUrl,
          quality: item.quality,
          itemClass: item.itemClass,
        });
        existing.add(item.itemId);
        added += 1;
      }
      toast.success(
        `Imported ${added} new item${added === 1 ? '' : 's'}${
          skipped > 0 ? `, skipped ${skipped} invalid row${skipped === 1 ? '' : 's'}` : ''
        }`
      );
    } catch (error) {
      console.error('Failed to import watchlist:', error);
      toast.error('That file could not be read as a watchlist.');
    }
  };

  /**
   * Imports the ids carried in the URL fragment.
   *
   * The fragment is not sent to the server, so this has to run client-side
   * after mount.
   */
  React.useEffect(() => {
    if (watchlist.length > 0) return;
    const fragment = window.location.hash.replace(/^#/, '');
    if (!fragment) return;
    const ids = decodeWatchlistShare(fragment);
    if (ids.length === 0) return;
    for (const id of ids) {
      addToWatchlist(id);
    }
    toast.success(`Imported ${ids.length} shared item${ids.length === 1 ? '' : 's'}`);
    // Clearing the hash stops a reload from re-importing.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [addToWatchlist, watchlist.length]);

  const allChecked = rows.length > 0 && rows.every((item) => checked.has(item.itemId));
  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    quality !== 'ALL' ||
    itemClass !== 'ALL' ||
    minPrice !== '' ||
    maxPrice !== '';

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Watchlist"
          description="Track your favorite items and market opportunities"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link href="/items">Add items</Link>
              </Button>
              <Button variant="outline" size="sm" onClick={handleShare}>
                <Share2 className="mr-2 h-4 w-4" />
                Share
              </Button>
              <Button variant="outline" size="sm" asChild>
                <label className="inline-flex cursor-pointer items-center">
                  <Upload className="mr-2 h-4 w-4" />
                  Import
                  <input
                    type="file"
                    accept=".csv,.json,text/csv,application/json"
                    className="hidden"
                    onChange={handleImport}
                  />
                </label>
              </Button>
              <DropdownMenuSimple
                onExportCsv={() => exportWatchlistCsv(watchlist)}
                onExportJson={() => exportWatchlistJson(watchlist)}
              />
              {watchlist.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    clearWatchlist();
                    setChecked(new Set());
                  }}
                >
                  Clear All
                </Button>
              )}
            </div>
          }
        />
      }
      sidebar={
        <div className="space-y-4">
          <div className="px-4 py-3 border-b">
            <h3 className="font-semibold text-sm">Watchlist Tools</h3>
          </div>
          <div className="space-y-4 px-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
              <Input
                type="text"
                placeholder="Filter watchlist..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-text-secondary" htmlFor="wl-quality">
                Quality
              </label>
              <select
                id="wl-quality"
                value={quality}
                onChange={(e) => setQuality(e.target.value)}
                className="mt-1 w-full rounded border bg-background px-3 py-2 text-sm"
              >
                {QUALITY_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-text-secondary" htmlFor="wl-class">
                Category
              </label>
              <select
                id="wl-class"
                value={itemClass}
                onChange={(e) => setItemClass(e.target.value)}
                className="mt-1 w-full rounded border bg-background px-3 py-2 text-sm"
              >
                {itemClasses.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="text-xs font-medium text-text-secondary">Price range (gold)</span>
              <div className="mt-1 flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  placeholder="Min"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  className="text-sm"
                />
                <span className="text-text-secondary">–</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  className="text-sm"
                />
              </div>
            </div>

            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                onClick={() => {
                  setSearchQuery('');
                  setQuality('ALL');
                  setItemClass('ALL');
                  setMinPrice('');
                  setMaxPrice('');
                }}
              >
                <X className="mr-2 h-4 w-4" />
                Clear filters
              </Button>
            )}

            <div className="rounded-lg bg-surface p-3 text-xs text-text-secondary">
              {!selectedRealmId ? (
                <>
                  <div className="mb-1 font-medium text-warning">Realm required</div>
                  Select a realm to view live price alerts.
                </>
              ) : (
                <>
                  <div className="mb-1 font-medium text-success">Connected</div>
                  {watchlist.length} watched items for this realm.
                </>
              )}
            </div>
          </div>
        </div>
      }
      panelOpen={!!selectedWatchlistItem}
      panel={selectedWatchlistItem ? <WatchlistItemPanel item={selectedWatchlistItem} /> : undefined}
    >
      <DashboardCenter>
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard title="Watched Items" value={watchlist.length} />
            <StatCard title="Tracked Prices" value={watchlist.filter(() => selectedRealmId).length} />
            <StatCard title="Realm" value={selectedRealmId ? 'Connected' : 'Missing'} />
          </div>

          {watchlist.length === 0 ? (
            <Card>
              <CardContent className="pt-10 text-center">
                <div className="mb-4 text-6xl">⭐</div>
                <h3 className="mb-2 text-xl font-semibold">Your watchlist is empty</h3>
                <p className="mb-6 text-text-secondary">
                  Add items from item search or item details to track prices here.
                </p>
                <Button asChild>
                  <Link href="/items">Browse Items</Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <CardTitle>Watched Items</CardTitle>
                    <CardDescription>
                      {rows.length} of {watchlist.length} item
                      {watchlist.length === 1 ? '' : 's'} shown
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 rounded-lg border p-0.5">
                      <button
                        type="button"
                        aria-label="Table view"
                        aria-pressed={viewMode === 'table'}
                        onClick={() => setViewMode('table')}
                        className={cn(
                          'rounded-md p-1.5',
                          viewMode === 'table'
                            ? 'bg-primary text-primary-foreground'
                            : 'text-text-secondary hover:bg-surface'
                        )}
                      >
                        <Rows3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Grid view"
                        aria-pressed={viewMode === 'grid'}
                        onClick={() => setViewMode('grid')}
                        className={cn(
                          'rounded-md p-1.5',
                          viewMode === 'grid'
                            ? 'bg-primary text-primary-foreground'
                            : 'text-text-secondary hover:bg-surface'
                        )}
                      >
                        <LayoutGrid className="h-4 w-4" />
                      </button>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (sortKey !== 'name') {
                          setSortKey('name');
                          setSortDirection('asc');
                        } else if (sortDirection === 'asc') {
                          setSortDirection('desc');
                        } else {
                          setSortKey('addedAt');
                          setSortDirection('desc');
                        }
                      }}
                    >
                      <ArrowUpDown className="mr-2 h-4 w-4" />
                      Sort
                    </Button>
                  </div>
                </div>
              </CardHeader>

              {/* Bulk action bar */}
              {checked.size > 0 && (
                <div className="mx-6 mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-surface p-3">
                  <span className="text-sm font-medium">{checked.size} selected</span>
                  <Button variant="outline" size="sm" onClick={handleBulkExport}>
                    <Download className="mr-2 h-4 w-4" />
                    Export
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleBulkAlert}>
                    <AlertCircle className="mr-2 h-4 w-4" />
                    Create alerts
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleBulkRemove}>
                    <Trash2 className="mr-2 h-4 w-4" />
                    Remove
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setChecked(new Set())}>
                    Clear selection
                  </Button>
                </div>
              )}

              <CardContent>
                {viewMode === 'table' ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <button
                            type="button"
                            onClick={toggleAll}
                            aria-label={allChecked ? 'Deselect all' : 'Select all'}
                            className={cn(
                              'flex h-4 w-4 items-center justify-center rounded border',
                              allChecked ? 'bg-primary text-primary-foreground' : ''
                            )}
                          >
                            {allChecked && <Check className="h-3 w-3" />}
                          </button>
                        </TableHead>
                        <TableHead>Item</TableHead>
                        <TableHead>Price</TableHead>
                        <TableHead>Trend</TableHead>
                        <TableHead>Listings</TableHead>
                        <TableHead>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((item) => (
                        <WatchlistRow
                          key={item.itemId}
                          item={item}
                          selected={selectedItemId === item.itemId}
                          checked={checked.has(item.itemId)}
                          onSelect={() => setSelectedItemId(item.itemId)}
                          onToggleCheck={() => toggleChecked(item.itemId)}
                          onRemove={() => removeFromWatchlist(item.itemId)}
                          onNameLoaded={handleNameLoaded}
                          onPriceLoaded={handlePriceLoaded}
                        />
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {rows.map((item) => (
                      <WatchlistCard
                        key={item.itemId}
                        item={item}
                        selected={selectedItemId === item.itemId}
                        checked={checked.has(item.itemId)}
                        onSelect={() => setSelectedItemId(item.itemId)}
                        onToggleCheck={() => toggleChecked(item.itemId)}
                        onRemove={() => removeFromWatchlist(item.itemId)}
                      />
                    ))}
                  </div>
                )}

                {rows.length === 0 && (
                  <div className="py-10 text-center text-sm text-text-secondary">
                    {watchlist.length === 0
                      ? 'Your watchlist is empty.'
                      : 'No watched items match your filters.'}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

/**
 * A small dropdown for the two export formats.
 *
 * The project has no dropdown-menu wired into the watchlist toolbar yet, and
 * a native `<details>` keeps this dependency-free.
 */
function DropdownMenuSimple({
  onExportCsv,
  onExportJson,
}: {
  onExportCsv: () => void;
  onExportJson: () => void;
}) {
  return (
    <details className="relative">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-md border bg-background px-4 text-sm hover:bg-surface">
        <Download className="mr-2 h-4 w-4" />
        Export
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-40 rounded-lg border bg-card p-1 shadow-lg">
        <button
          type="button"
          onClick={onExportCsv}
          className="w-full rounded px-3 py-1.5 text-left text-sm hover:bg-surface"
        >
          Export as CSV
        </button>
        <button
          type="button"
          onClick={onExportJson}
          className="w-full rounded px-3 py-1.5 text-left text-sm hover:bg-surface"
        >
          Export as JSON
        </button>
      </div>
    </details>
  );
}

interface WatchlistRowProps {
  item: {
    itemId: number;
    addedAt: number;
    notes?: string;
    targetPrice?: number;
    name?: string;
    iconUrl?: string | null;
    quality?: string;
    itemClass?: string;
  };
  selected: boolean;
  checked: boolean;
  onSelect: () => void;
  onToggleCheck: () => void;
  onRemove: () => void;
  onNameLoaded?: (itemId: number, name: string) => void;
  onPriceLoaded?: (itemId: number, marketPrice: number) => void;
}

function WatchlistRow({
  item,
  selected,
  checked,
  onSelect,
  onToggleCheck,
  onRemove,
  onNameLoaded,
  onPriceLoaded,
}: WatchlistRowProps) {
  const details = useItemDetails(item.itemId);
  const media = useItemMedia(item.itemId);
  const prices = useItemPrices(item.itemId);

  // Report loaded data up so the parent table can sort by name/price.
  React.useEffect(() => {
    if (details.data?.name) onNameLoaded?.(item.itemId, details.data.name);
  }, [details.data?.name, item.itemId, onNameLoaded]);

  React.useEffect(() => {
    if (prices.data?.marketPrice) onPriceLoaded?.(item.itemId, prices.data.marketPrice);
  }, [prices.data?.marketPrice, item.itemId, onPriceLoaded]);

  const mediaIconUrl =
    media.data?.assets?.find((a) => a.key.toLowerCase() === 'icon')?.value ?? null;

  const qualityName = details.data?.quality?.name || item.quality || 'COMMON';
  const itemName =
    details.data?.name || item.name || (details.isError ? `Item #${item.itemId}` : 'Loading item...');
  const itemIcon = mediaIconUrl || item.iconUrl || '/item-placeholder.svg';

  return (
    <TableRow className={cn('cursor-pointer', selected && 'bg-primary/10')} onClick={onSelect}>
      <TableCell>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggleCheck();
          }}
          aria-label={checked ? 'Deselect item' : 'Select item'}
          className={cn(
            'flex h-4 w-4 items-center justify-center rounded border',
            checked ? 'bg-primary text-primary-foreground' : ''
          )}
        >
          {checked && <Check className="h-3 w-3" />}
        </button>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-3">
          <Image
            src={itemIcon}
            alt={itemName}
            width={40}
            height={40}
            className="rounded"
            unoptimized
            onError={(event) => {
              event.currentTarget.src = '/item-placeholder.svg';
            }}
          />
          <div>
            <div className="font-medium line-clamp-1" style={{ color: getQualityColor(qualityName) }}>
              {itemName}
            </div>
            <div className="text-xs text-text-secondary">
              {details.data?.item_class?.name || item.itemClass || 'Unknown'} • Added{' '}
              {new Date(item.addedAt).toLocaleDateString()}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell>
        {prices.data ? (
          <div className="font-semibold">
            <GoldAmount copper={prices.data.marketPrice} />
          </div>
        ) : (
          <div className="text-sm text-text-secondary">No price</div>
        )}
      </TableCell>
      <TableCell>
        {prices.data ? (
          <PriceChange />
        ) : (
          <span className="text-sm text-text-secondary">—</span>
        )}
      </TableCell>
      <TableCell>{prices.data ? prices.data.totalListings : '—'}</TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild onClick={(e) => e.stopPropagation()}>
            <Link href={`/items/${item.itemId}`}>View</Link>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
          >
            <Trash2 className="h-4 w-4" />
            <span className="sr-only">Remove {itemName}</span>
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

/** Grid-view card for a watchlist entry. */
function WatchlistCard({
  item,
  selected,
  checked,
  onSelect,
  onToggleCheck,
  onRemove,
}: WatchlistRowProps) {
  const details = useItemDetails(item.itemId);
  const media = useItemMedia(item.itemId);
  const prices = useItemPrices(item.itemId);

  const mediaIconUrl =
    media.data?.assets?.find((a) => a.key.toLowerCase() === 'icon')?.value ?? null;
  const qualityName = details.data?.quality?.name || item.quality || 'COMMON';
  const itemName =
    details.data?.name || item.name || (details.isError ? `Item #${item.itemId}` : 'Loading item...');
  const itemIcon = mediaIconUrl || item.iconUrl || '/item-placeholder.svg';

  return (
    <div
      className={cn(
        'rounded-lg border p-3 transition-colors hover:bg-surface',
        selected && 'border-primary bg-primary/5'
      )}
      onClick={onSelect}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggleCheck();
            }}
            aria-label={checked ? 'Deselect item' : 'Select item'}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
              checked ? 'bg-primary text-primary-foreground' : ''
            )}
          >
            {checked && <Check className="h-3 w-3" />}
          </button>
          <Image
            src={itemIcon}
            alt={itemName}
            width={40}
            height={40}
            className="rounded"
            unoptimized
            onError={(event) => {
              event.currentTarget.src = '/item-placeholder.svg';
            }}
          />
          <div className="min-w-0">
            <div
              className="line-clamp-1 text-sm font-medium"
              style={{ color: getQualityColor(qualityName) }}
            >
              {itemName}
            </div>
            <div className="text-xs text-text-secondary">
              {details.data?.item_class?.name || item.itemClass || 'Unknown'}
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <Trash2 className="h-4 w-4" />
          <span className="sr-only">Remove {itemName}</span>
        </Button>
      </div>
      <div className="mt-3 flex items-end justify-between">
        <div>
          <div className="text-xs text-text-secondary">Market price</div>
          <div className="font-semibold">
            {prices.data ? (
              <GoldAmount copper={prices.data.marketPrice} />
            ) : (
              <span className="text-sm text-text-secondary">—</span>
            )}
          </div>
        </div>
        <div className="text-right text-xs text-text-secondary">
          {prices.data ? `${prices.data.totalListings} listings` : ''}
        </div>
      </div>
    </div>
  );
}

function WatchlistItemPanel({
  item,
}: {
  item: {
    itemId: number;
    addedAt: number;
    notes?: string;
    targetPrice?: number;
    name?: string;
    iconUrl?: string | null;
    quality?: string;
    itemClass?: string;
  };
}) {
  const details = useItemDetails(item.itemId);
  const media = useItemMedia(item.itemId);
  const prices = useItemPrices(item.itemId);
  const mediaIconUrl =
    media.data?.assets?.find((a) => a.key.toLowerCase() === 'icon')?.value ?? null;

  const qualityName = details.data?.quality?.name || item.quality || 'COMMON';
  const itemName =
    details.data?.name || item.name || (details.isError ? `Item #${item.itemId}` : 'Loading item...');
  const itemIcon = mediaIconUrl || item.iconUrl || '/item-placeholder.svg';

  return (
    <div className="space-y-4">
      <div className="border-b p-4">
        <div className="flex items-start gap-3">
          <Image
            src={itemIcon}
            alt={itemName}
            width={48}
            height={48}
            className="rounded"
            unoptimized
            onError={(event) => {
              event.currentTarget.src = '/item-placeholder.svg';
            }}
          />
          <div className="min-w-0 flex-1">
            <h2
              className="line-clamp-2 text-lg font-bold"
              style={{ color: getQualityColor(qualityName) }}
            >
              {itemName}
            </h2>
            <p className="text-xs text-text-secondary">
              Level {details.data?.level ?? 'N/A'} •{' '}
              {details.data?.item_class?.name || item.itemClass || 'Unknown'}
            </p>
          </div>
        </div>
      </div>

      <Card className="mx-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Market Price</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {prices.isLoading ? (
            <div className="text-sm text-text-secondary">Loading prices...</div>
          ) : prices.data ? (
            <>
              <div className="gold-text text-3xl font-bold">
                <GoldAmount copper={prices.data.marketPrice} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded bg-surface p-2">
                  <div className="text-text-secondary">Min</div>
                  <div className="font-semibold">
                    <GoldAmount copper={prices.data.minPrice} />
                  </div>
                </div>
                <div className="rounded bg-surface p-2">
                  <div className="text-text-secondary">Avg</div>
                  <div className="font-semibold">
                    <GoldAmount copper={prices.data.avgPrice} />
                  </div>
                </div>
                <div className="rounded bg-surface p-2">
                  <div className="text-text-secondary">Listings</div>
                  <div className="font-semibold">{prices.data.totalListings}</div>
                </div>
                <div className="rounded bg-surface p-2">
                  <div className="text-text-secondary">Qty</div>
                  <div className="font-semibold">{prices.data.totalQuantity.toLocaleString()}</div>
                </div>
              </div>
            </>
          ) : (
            <div className="text-sm text-text-secondary">No live price data available.</div>
          )}
        </CardContent>
      </Card>

      {item.notes && (
        <div className="mx-4 rounded-lg bg-surface p-3 text-sm text-text-secondary">{item.notes}</div>
      )}

      {item.targetPrice && (
        <div className="mx-4 rounded-lg bg-warning/10 p-3 text-sm text-warning">
          Target price: <GoldAmount copper={item.targetPrice} />
        </div>
      )}

      <div className="space-y-2 px-4">
        <Button className="w-full" asChild>
          <Link href={`/items/${item.itemId}`}>View Details</Link>
        </Button>
        <Button className="w-full" variant="outline" asChild>
          <Link href="/alerts">
            <AlertCircle className="mr-2 h-4 w-4" />
            Manage Alerts
          </Link>
        </Button>
      </div>
    </div>
  );
}

function PriceChange() {
  return <span className="text-xs text-text-secondary">Live price · no history yet</span>;
}

function StatCard({ title, value }: { title: string; value: string | number }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
      </CardContent>
    </Card>
  );
}