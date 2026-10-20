'use client';

import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { BarChart3, Loader2, Scale, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { PriceChart, type ChartType } from '@/components/charts/PriceChart';
import { ChartControlsBar } from '@/components/charts/ChartControlsBar';
import { useItemDetails, useItemMedia, useItemPrices, usePriceHistory } from '@/hooks/useApi';
import { useRealmStore, useRegionStore } from '@/store';
import { aggregateToOHLCV } from '@/lib/price-calculator';
import { formatGold, getQualityColor, cn } from '@/lib/utils';
import type { OHLCV } from '@/types';

/** How many items may be compared at once. */
const MAX_ITEMS = 6;

/** The colours used for each series on the comparison chart. */
const SERIES_COLORS = ['#3861FB', '#0ECB81', '#F0B90B', '#8B5CF6', '#F6465D', '#00B8D9'];

export default function ComparePage() {
  return (
    // `useSearchParams` opts the subtree out of static prerendering, which
    // requires a Suspense boundary.
    <Suspense fallback={<CompareLoadingState />}>
      <CompareContent />
    </Suspense>
  );
}

function CompareLoadingState() {
  return (
    <div className="p-8">
      <div className="mb-6 h-8 w-64 animate-pulse rounded bg-surface" />
      <div className="h-80 animate-pulse rounded bg-surface" />
    </div>
  );
}

function CompareContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const realmId = selectedRealmByRegion[selectedRegion] ?? 0;

  /**
   * The compared items live in the URL.
   *
   * A shared comparison link is just the item ids, so `/compare?items=1,2,3`
   * has to work without any server state.
   */
  const itemIds = useMemo(() => {
    const raw = searchParams.get('items') ?? '';
    return raw
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0)
      .slice(0, MAX_ITEMS);
  }, [searchParams]);

  const [chartType, setChartType] = useState<ChartType>('line');
  const [percentScale, setPercentScale] = useState(true);

  const setItemIds = (next: number[]) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next.length > 0) params.set('items', next.join(','));
    else params.delete('items');
    const query = params.toString();
    router.replace(query ? `/compare?${query}` : '/compare', { scroll: false });
  };

  const removeItem = (id: number) => {
    setItemIds(itemIds.filter((entry) => entry !== id));
  };

  const clearAll = () => setItemIds([]);

  /**
   * The comparison data.
   *
   * Each item is loaded by its own component (`CompareSeriesLoader`) because
   * the data hooks cannot be called from inside a loop in the parent.
   */
  const [loaded, setLoaded] = useState<CompareSeriesItem[]>([]);

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Compare Items"
          description="Put up to six items side by side"
          actions={
            itemIds.length > 0 ? (
              <Button variant="outline" size="sm" onClick={clearAll}>
                <Trash2 className="mr-2 h-4 w-4" />
                Clear all
              </Button>
            ) : null
          }
        />
      }
      sidebar={
        <div className="space-y-4 px-4 py-4">
          <div className="border-b pb-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Scale className="h-4 w-4" />
              Compared items
            </h3>
          </div>

          {itemIds.length === 0 ? (
            <p className="text-xs text-text-secondary">
              No items selected. Add items from the item pages or the market browser.
            </p>
          ) : (
            <div className="space-y-1">
              {itemIds.map((id, index) => {
                const loadedItem = loaded.find((entry) => entry.id === id);
                return (
                  <div
                    key={id}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-surface"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length] }}
                        aria-hidden
                      />
                      <span className="truncate">
                        {loadedItem?.name ?? `Item #${id}`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeItem(id)}
                      className="shrink-0 text-text-secondary hover:text-destructive"
                      aria-label={`Remove item ${id}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-lg bg-surface p-3 text-xs text-text-secondary">
            {itemIds.length} of {MAX_ITEMS} slots used.
          </div>
        </div>
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          {itemIds.length === 0 ? (
            <Card>
              <CardContent className="pt-10 text-center">
                <div className="mb-4 text-6xl">⚖️</div>
                <h3 className="mb-2 text-xl font-semibold">Nothing to compare yet</h3>
                <p className="mb-6 text-text-secondary">
                  Pick items in the market browser and use the Compare button, or open an item and
                  choose &quot;Compare&quot;.
                </p>
                <Button asChild>
                  <Link href="/items">Browse Items</Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Comparison chart */}
              <Card>
                <CardHeader>
                  <div className="flex flex-col gap-3">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <BarChart3 className="h-5 w-5" />
                        Price Comparison
                      </CardTitle>
                      <CardDescription>
                        {percentScale
                          ? 'Normalised to 100% — compare relative movement'
                          : 'Absolute prices in gold'}
                      </CardDescription>
                    </div>
                    <ChartControlsBar
                      chartType={chartType}
                      onChartTypeChange={setChartType}
                      indicators={[]}
                      onIndicatorsChange={() => undefined}
                      logScale={false}
                      onLogScaleChange={() => undefined}
                      percentScale={percentScale}
                      onPercentScaleChange={setPercentScale}
                      onExport={() => undefined}
                      onShare={() => undefined}
                      onFullscreen={() => undefined}
                    />
                  </div>
                </CardHeader>
                <CardContent>
                  <CompareSeriesLoader
                    itemIds={itemIds}
                    realmId={realmId}
                    onLoaded={setLoaded}
                  />
                  <ComparisonChart
                    series={loaded}
                    chartType={chartType}
                    percentScale={percentScale}
                  />
                </CardContent>
              </Card>

              {/* Comparison table */}
              <Card>
                <CardHeader>
                  <CardTitle>Side-by-side Metrics</CardTitle>
                  <CardDescription>Best value in each row is highlighted</CardDescription>
                </CardHeader>
                <CardContent>
                  <ComparisonTable series={loaded} />
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

/**
 * Loads the comparison data for each item.
 *
 * The data hooks cannot be called from a loop in the parent, so each item is
 * loaded by its own child component. Every child reports its own result
 * upwards and the parent merges them by id, which keeps the array order
 * stable regardless of which item finishes loading first.
 */
function CompareSeriesLoader({
  itemIds,
  realmId,
  onLoaded,
}: {
  itemIds: number[];
  realmId: number;
  onLoaded: (items: CompareSeriesItem[]) => void;
}) {
  const [items, setItems] = useState<CompareSeriesItem[]>([]);

  // Merge a child's result into the collection, keyed by item id.
  const report = useCallback((item: CompareSeriesItem) => {
    setItems((current) => {
      const without = current.filter((entry) => entry.id !== item.id);
      const next = [...without, item];
      // Keep the order the user requested rather than the load order.
      next.sort(
        (a, b) => itemIds.indexOf(a.id) - itemIds.indexOf(b.id)
      );
      return next;
    });
  }, [itemIds]);

  useEffect(() => {
    onLoaded(items);
  }, [items, onLoaded]);

  return (
    <>
      {itemIds.map((id, index) => (
        <CompareSeriesItemLoader
          key={id}
          id={id}
          realmId={realmId}
          color={SERIES_COLORS[index % SERIES_COLORS.length]}
          onLoaded={report}
        />
      ))}
    </>
  );
}

/** Loads one item's comparison data. */
function CompareSeriesItemLoader({
  id,
  realmId,
  color,
  onLoaded,
}: {
  id: number;
  realmId: number;
  color: string;
  onLoaded: (item: CompareSeriesItem) => void;
}) {
  const history = usePriceHistory(id, realmId, 200);
  const details = useItemDetails(id);
  const media = useItemMedia(id);
  const prices = useItemPrices(id);

  const item = useMemo<CompareSeriesItem>(() => {
    const candles: OHLCV[] = aggregateToOHLCV(history.data ?? [], '1d');
    const iconUrl =
      media.data?.assets?.find((asset) => asset.key.toLowerCase() === 'icon')?.value ?? null;

    return {
      id,
      name: details.data?.name ?? `Item #${id}`,
      iconUrl,
      quality: details.data?.quality?.name,
      price: prices.data?.marketPrice ?? 0,
      totalListings: prices.data?.totalListings ?? 0,
      totalQuantity: prices.data?.totalQuantity ?? 0,
      minPrice: prices.data?.minPrice ?? 0,
      maxPrice: prices.data?.maxPrice ?? 0,
      avgPrice: prices.data?.avgPrice ?? 0,
      medianPrice: prices.data?.medianPrice ?? 0,
      candles,
      color,
    };
  }, [
    id,
    color,
    history.data,
    details.data?.name,
    details.data?.quality?.name,
    media.data?.assets,
    prices.data,
  ]);

  // Report this item upwards. The parent merges them by id.
  const report = useRef(onLoaded);
  report.current = onLoaded;

  useEffect(() => {
    report.current(item);
  }, [item]);

  return null;
}

interface CompareSeriesItem {
  id: number;
  name: string;
  color: string;
  quality?: string;
  iconUrl?: string | null;
  price: number;
  totalListings: number;
  totalQuantity: number;
  minPrice: number;
  maxPrice: number;
  avgPrice: number;
  medianPrice: number;
  candles: OHLCV[];
}

/**
 * A multi-series chart.
 *
 * Built on a plain SVG rather than lightweight-charts because the comparison
 * chart needs one series per item with independent colours, and the
 * lightweight-charts instance is already owned by the single-item chart
 * component.
 */
function ComparisonChart({
  series,
  chartType,
  percentScale,
}: {
  series: CompareSeriesItem[];
  chartType: ChartType;
  percentScale: boolean;
}) {
  const width = 800;
  const height = 320;
  const padding = { top: 16, right: 16, bottom: 28, left: 56 };

  const prepared = useMemo(() => {
    return series.map((item) => {
      let points = item.candles.map((candle) => ({
        time: candle.time,
        value: candle.close,
      }));

      if (percentScale && points.length > 0) {
        const base = points[0].value;
        if (base > 0) {
          points = points.map((point) => ({ ...point, value: (point.value / base) * 100 }));
        }
      }

      return { ...item, points };
    });
  }, [series, percentScale]);

  const allValues = prepared.flatMap((item) => item.points.map((point) => point.value));
  const minValue = allValues.length > 0 ? Math.min(...allValues) : 0;
  const maxValue = allValues.length > 0 ? Math.max(...allValues) : 1;
  const range = maxValue - minValue || 1;

  const allTimes = prepared.flatMap((item) => item.points.map((point) => point.time));
  const minTime = allTimes.length > 0 ? Math.min(...allTimes) : 0;
  const maxTime = allTimes.length > 0 ? Math.max(...allTimes) : 1;
  const timeRange = maxTime - minTime || 1;

  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  const x = (time: number) => padding.left + ((time - minTime) / timeRange) * plotWidth;
  const y = (value: number) => padding.top + plotHeight - ((value - minValue) / range) * plotHeight;

  const hasData = prepared.some((item) => item.points.length > 0);

  if (!hasData) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg bg-surface text-sm text-text-secondary">
        No price history recorded yet for these items.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-80 w-full min-w-[600px]"
        role="img"
        aria-label="Price comparison chart"
      >
        {/* Grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const value = minValue + range * fraction;
          const lineY = y(value);
          return (
            <g key={fraction}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={lineY}
                y2={lineY}
                stroke="currentColor"
                strokeOpacity={0.1}
              />
              <text
                x={padding.left - 8}
                y={lineY + 4}
                textAnchor="end"
                fontSize={11}
                fill="currentColor"
                fillOpacity={0.6}
              >
                {percentScale ? `${value.toFixed(0)}%` : formatGold(value)}
              </text>
            </g>
          );
        })}

        {/* Series */}
        {prepared.map((item) => {
          if (item.points.length === 0) return null;
          const path = item.points
            .map((point, index) => `${index === 0 ? 'M' : 'L'} ${x(point.time)} ${y(point.value)}`)
            .join(' ');

          return (
            <g key={item.id}>
              {chartType === 'area' ? (
                <path
                  d={`${path} L ${x(item.points[item.points.length - 1].time)} ${padding.top + plotHeight} L ${x(item.points[0].time)} ${padding.top + plotHeight} Z`}
                  fill={item.color}
                  fillOpacity={0.15}
                />
              ) : null}
              <path d={path} fill="none" stroke={item.color} strokeWidth={2} />
              {chartType === 'bar' ? (
                item.points.map((point, index) => (
                  <rect
                    key={index}
                    x={x(point.time) - 2}
                    y={y(point.value)}
                    width={4}
                    height={Math.max(1, padding.top + plotHeight - y(point.value))}
                    fill={item.color}
                  />
                ))
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap gap-4">
        {prepared.map((item) => (
          <div key={item.id} className="flex items-center gap-1.5 text-xs">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: item.color }}
              aria-hidden
            />
            <span className="text-text-secondary">{item.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The side-by-side metrics table, with the best value in each row highlighted. */
function ComparisonTable({ series }: { series: CompareSeriesItem[] }) {
  const rows: Array<{
    label: string;
    value: (item: CompareSeriesItem) => number;
    /** 'min' highlights the lowest, 'max' the highest. */
    best: 'min' | 'max';
    format: (value: number) => React.ReactNode;
  }> = [
    {
      label: 'Current price',
      value: (item) => item.price,
      best: 'min',
      format: (value) => <GoldAmount copper={value} />,
    },
    {
      label: 'Lowest listing',
      value: (item) => item.minPrice,
      best: 'min',
      format: (value) => <GoldAmount copper={value} />,
    },
    {
      label: 'Highest listing',
      value: (item) => item.maxPrice,
      best: 'min',
      format: (value) => <GoldAmount copper={value} />,
    },
    {
      label: 'Average price',
      value: (item) => item.avgPrice,
      best: 'min',
      format: (value) => <GoldAmount copper={Math.round(value)} />,
    },
    {
      label: 'Median price',
      value: (item) => item.medianPrice,
      best: 'min',
      format: (value) => <GoldAmount copper={value} />,
    },
    {
      label: 'Total listings',
      value: (item) => item.totalListings,
      best: 'max',
      format: (value) => value.toLocaleString(),
    },
    {
      label: 'Total quantity',
      value: (item) => item.totalQuantity,
      best: 'max',
      format: (value) => value.toLocaleString(),
    },
    {
      label: 'Price spread',
      value: (item) => item.maxPrice - item.minPrice,
      best: 'min',
      format: (value) => <GoldAmount copper={Math.round(value)} />,
    },
  ];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b">
            <th className="px-3 py-2 text-left font-medium text-text-secondary">Metric</th>
            {series.map((item) => (
              <th key={item.id} className="px-3 py-2 text-right font-medium">
                <span
                  className="line-clamp-1"
                  style={{ color: getQualityColor(item.quality ?? 'COMMON') }}
                >
                  {item.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const values = series.map(row.value);
            const best = row.best === 'min' ? Math.min(...values) : Math.max(...values);

            return (
              <tr key={row.label} className="border-b last:border-0">
                <td className="px-3 py-2 text-text-secondary">{row.label}</td>
                {series.map((item, index) => {
                  const value = values[index];
                  const isBest = values.length > 1 && value === best && value > 0;
                  return (
                    <td
                      key={item.id}
                      className={cn(
                        'px-3 py-2 text-right',
                        isBest && 'font-semibold text-success'
                      )}
                    >
                      {row.format(value)}
                      {isBest && (
                        <Badge variant="outline" className="ml-2 border-success/40 text-success">
                          best
                        </Badge>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}