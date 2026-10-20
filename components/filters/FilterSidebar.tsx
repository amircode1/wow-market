'use client';

import { useMemo, useState } from 'react';
import { Bookmark, BookmarkPlus, Filter, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { ITEM_CATEGORIES, getItemCategoryInfo, type ItemCategory } from '@/lib/item-categories';
import {
  ACTIVITY_FILTERS,
  DEFAULT_FILTERS,
  PROFITABILITY_FILTERS,
  QUALITY_FILTERS,
  SORT_OPTIONS,
  hasActiveFilters,
  type MarketFilters,
  type SortKey,
} from '@/lib/market-filters';

export interface SavedFilter {
  id: string;
  name: string;
  filters: MarketFilters;
  createdAt: number;
}

/** A single chip representing one active filter. */
export interface FilterChip {
  id: string;
  label: string;
  /** Removes this chip when clicked. */
  clear: () => void;
}

/** The saved filter presets, persisted in localStorage. */
export function useSavedFilters() {
  const [saved, setSaved] = useState<SavedFilter[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('savedFilters');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const persist = (next: SavedFilter[]) => {
    setSaved(next);
    try {
      window.localStorage.setItem('savedFilters', JSON.stringify(next));
    } catch {
      // Storage can be full or blocked; the in-memory state still works.
    }
  };

  return {
    savedFilters: saved,
    saveFilter: (name: string, filters: MarketFilters) => {
      const entry: SavedFilter = {
        id: `filter_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        filters,
        createdAt: Date.now(),
      };
      persist([...saved, entry]);
      return entry;
    },
    deleteFilter: (id: string) => {
      persist(saved.filter((filter) => filter.id !== id));
    },
  };
}

interface FilterSidebarProps {
  filters: MarketFilters;
  onChange: (filters: MarketFilters) => void;
  /** Item classes present in the market, for the class dropdown. */
  availableClasses: string[];
  className?: string;
}

/**
 * The market filter panel.
 *
 * Every control writes straight into the filter state; the parent is
 * responsible for mirroring that state into the URL.
 */
export function FilterSidebar({
  filters,
  onChange,
  availableClasses,
  className,
}: FilterSidebarProps) {
  const { savedFilters, saveFilter, deleteFilter } = useSavedFilters();
  const [presetName, setPresetName] = useState('');

  const update = <K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) => {
    onChange({ ...filters, [key]: value });
  };

  const toggleCategory = (category: ItemCategory) => {
    const categories = filters.categories.includes(category)
      ? filters.categories.filter((entry) => entry !== category)
      : [...filters.categories, category];
    update('categories', categories);
  };

  const handleSavePreset = () => {
    const name = presetName.trim();
    if (!name) {
      toast.error('Give the filter a name first.');
      return;
    }
    if (!hasActiveFilters(filters)) {
      toast.error('There is nothing to save — no filter is active.');
      return;
    }
    saveFilter(name, filters);
    setPresetName('');
    toast.success(`Saved filter "${name}"`);
  };

  const activeCount = useMemo(() => {
    let count = 0;
    if (filters.quality !== 'ALL') count += 1;
    count += filters.categories.length;
    if (filters.itemClass !== 'ALL') count += 1;
    if (filters.minPrice != null || filters.maxPrice != null) count += 1;
    if (filters.minItemLevel != null || filters.maxItemLevel != null) count += 1;
    if (filters.stackableOnly) count += 1;
    if (filters.boundOnly) count += 1;
    if (filters.activity !== 'ALL') count += 1;
    if (filters.profitability !== 'ALL') count += 1;
    if (filters.belowVendorPrice) count += 1;
    return count;
  }, [filters]);

  return (
    <div className={className}>
      <div className="flex items-center justify-between border-b px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Filter className="h-4 w-4" />
          Filters
          {activeCount > 0 && (
            <Badge variant="secondary" className="ml-1">
              {activeCount}
            </Badge>
          )}
        </h3>
        {activeCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange({ ...DEFAULT_FILTERS, sort: filters.sort })}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            Clear
          </Button>
        )}
      </div>

      <div className="space-y-5 px-4 py-4">
        {/* Quality */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Quality</Label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUALITY_FILTERS.map((option) => (
              <Button
                key={option}
                size="sm"
                variant={filters.quality === option ? 'default' : 'outline'}
                onClick={() => update('quality', option)}
                className="h-7 px-2 text-xs"
              >
                {option}
              </Button>
            ))}
          </div>
        </div>

        {/* Categories */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Category</Label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ITEM_CATEGORIES.map((category) => (
              <Button
                key={category.id}
                size="sm"
                variant={
                  filters.categories.includes(category.id) ? 'default' : 'outline'
                }
                onClick={() => toggleCategory(category.id)}
                className="h-7 px-2 text-xs"
                title={category.description}
              >
                {category.label}
              </Button>
            ))}
          </div>
        </div>

        {/* Item class */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Item class</Label>
          <Select
            value={filters.itemClass}
            onValueChange={(value) => update('itemClass', value)}
          >
            <SelectTrigger className="mt-1 h-8 w-full text-xs">
              <SelectValue placeholder="Any class" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Any class</SelectItem>
              {availableClasses.map((itemClass) => (
                <SelectItem key={itemClass} value={itemClass}>
                  {itemClass}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Price range (in gold) */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Price range (gold)</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              type="number"
              min={0}
              placeholder="Min"
              className="h-8 text-xs"
              value={filters.minPrice != null ? filters.minPrice / 10000 : ''}
              onChange={(event) =>
                update(
                  'minPrice',
                  event.target.value === '' ? null : Number(event.target.value) * 10000
                )
              }
            />
            <span className="text-text-secondary">–</span>
            <Input
              type="number"
              min={0}
              placeholder="Max"
              className="h-8 text-xs"
              value={filters.maxPrice != null ? filters.maxPrice / 10000 : ''}
              onChange={(event) =>
                update(
                  'maxPrice',
                  event.target.value === '' ? null : Number(event.target.value) * 10000
                )
              }
            />
          </div>
        </div>

        {/* Item level */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Item level</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              type="number"
              min={0}
              placeholder="Min"
              className="h-8 text-xs"
              value={filters.minItemLevel ?? ''}
              onChange={(event) =>
                update('minItemLevel', event.target.value === '' ? null : Number(event.target.value))
              }
            />
            <span className="text-text-secondary">–</span>
            <Input
              type="number"
              min={0}
              placeholder="Max"
              className="h-8 text-xs"
              value={filters.maxItemLevel ?? ''}
              onChange={(event) =>
                update('maxItemLevel', event.target.value === '' ? null : Number(event.target.value))
              }
            />
          </div>
        </div>

        {/* Activity */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Market activity</Label>
          <Select
            value={filters.activity}
            onValueChange={(value) => update('activity', value as MarketFilters['activity'])}
          >
            <SelectTrigger className="mt-1 h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACTIVITY_FILTERS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option === 'ALL'
                    ? 'Any activity'
                    : option === 'ACTIVE'
                      ? 'High volume'
                      : option === 'QUIET'
                        ? 'Low volume'
                        : option === 'SOLE_SELLER'
                          ? 'Single seller'
                          : 'Multiple sellers'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Profitability */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Profitability</Label>
          <Select
            value={filters.profitability}
            onValueChange={(value) =>
              update('profitability', value as MarketFilters['profitability'])
            }
          >
            <SelectTrigger className="mt-1 h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROFITABILITY_FILTERS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option === 'ALL'
                    ? 'Any'
                    : option === 'UNDERPRICED'
                      ? 'Underpriced'
                      : option === 'OVERPRICED'
                        ? 'Overpriced'
                        : 'Flip candidate'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Toggles */}
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={filters.stackableOnly}
              onChange={(event) => update('stackableOnly', event.target.checked)}
              className="rounded"
            />
            Stackable items only
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={filters.boundOnly}
              onChange={(event) => update('boundOnly', event.target.checked)}
              className="rounded"
            />
            Bound items only
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={filters.belowVendorPrice}
              onChange={(event) => update('belowVendorPrice', event.target.checked)}
              className="rounded"
            />
            Below vendor price
          </label>
        </div>

        {/* Sort */}
        <div>
          <Label className="text-xs font-medium text-text-secondary">Sort by</Label>
          <Select
            value={filters.sort}
            onValueChange={(value) => update('sort', value as SortKey)}
          >
            <SelectTrigger className="mt-1 h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Saved filters */}
        <div className="border-t pt-4">
          <Label className="text-xs font-medium text-text-secondary">Saved filters</Label>
          <div className="mt-2 flex gap-1">
            <Input
              value={presetName}
              onChange={(event) => setPresetName(event.target.value)}
              placeholder="Preset name"
              className="h-8 text-xs"
            />
            <Button variant="outline" size="sm" onClick={handleSavePreset}>
              <BookmarkPlus className="h-4 w-4" />
            </Button>
          </div>
          {savedFilters.length > 0 && (
            <div className="mt-2 space-y-1">
              {savedFilters.map((saved) => (
                <div
                  key={saved.id}
                  className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => onChange({ ...saved.filters })}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs hover:text-primary"
                  >
                    <Bookmark className="h-3 w-3 shrink-0" />
                    <span className="truncate">{saved.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteFilter(saved.id)}
                    className="text-text-secondary hover:text-destructive"
                    aria-label={`Delete filter ${saved.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface FilterChipsProps {
  filters: MarketFilters;
  onChange: (filters: MarketFilters) => void;
  className?: string;
}

/**
 * The active filters, shown as removable chips.
 *
 * Each chip maps back to a single field change, so removing one never
 * disturbs the rest of the filter state.
 */
export function FilterChips({ filters, onChange, className }: FilterChipsProps) {
  const chips = useMemo(() => {
    const result: FilterChip[] = [];
    const update = <K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) => {
      onChange({ ...filters, [key]: value });
    };

    if (filters.quality !== 'ALL') {
      result.push({
        id: 'quality',
        label: `Quality: ${filters.quality}`,
        clear: () => update('quality', 'ALL'),
      });
    }

    for (const category of filters.categories) {
      result.push({
        id: `category-${category}`,
        label: getItemCategoryInfo(category).label,
        clear: () =>
          update(
            'categories',
            filters.categories.filter((entry) => entry !== category)
          ),
      });
    }

    if (filters.itemClass !== 'ALL') {
      result.push({
        id: 'itemClass',
        label: filters.itemClass,
        clear: () => update('itemClass', 'ALL'),
      });
    }

    if (filters.minPrice != null || filters.maxPrice != null) {
      const min = filters.minPrice != null ? `${Math.round(filters.minPrice / 10000)}g` : 'any';
      const max = filters.maxPrice != null ? `${Math.round(filters.maxPrice / 10000)}g` : 'any';
      result.push({
        id: 'price',
        label: `Price: ${min} – ${max}`,
        clear: () => {
          onChange({ ...filters, minPrice: null, maxPrice: null });
        },
      });
    }

    if (filters.minItemLevel != null || filters.maxItemLevel != null) {
      result.push({
        id: 'level',
        label: `Level: ${filters.minItemLevel ?? 'any'} – ${filters.maxItemLevel ?? 'any'}`,
        clear: () => {
          onChange({ ...filters, minItemLevel: null, maxItemLevel: null });
        },
      });
    }

    if (filters.stackableOnly) {
      result.push({
        id: 'stackable',
        label: 'Stackable',
        clear: () => update('stackableOnly', false),
      });
    }

    if (filters.boundOnly) {
      result.push({
        id: 'bound',
        label: 'Bound',
        clear: () => update('boundOnly', false),
      });
    }

    if (filters.activity !== 'ALL') {
      result.push({
        id: 'activity',
        label: `Activity: ${filters.activity}`,
        clear: () => update('activity', 'ALL'),
      });
    }

    if (filters.profitability !== 'ALL') {
      result.push({
        id: 'profitability',
        label: `Profitability: ${filters.profitability}`,
        clear: () => update('profitability', 'ALL'),
      });
    }

    if (filters.belowVendorPrice) {
      result.push({
        id: 'belowVendor',
        label: 'Below vendor price',
        clear: () => update('belowVendorPrice', false),
      });
    }

    return result;
  }, [filters, onChange]);

  if (chips.length === 0) return null;

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={chip.clear}
            className="inline-flex items-center gap-1 rounded-full border bg-surface px-2.5 py-1 text-xs transition-colors hover:bg-surface-elevated"
          >
            {chip.label}
            <X className="h-3 w-3" />
          </button>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => onChange({ ...DEFAULT_FILTERS, sort: filters.sort })}
        >
          Clear all
        </Button>
      </div>
    </div>
  );
}
