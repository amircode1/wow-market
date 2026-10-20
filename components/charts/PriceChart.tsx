'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { getDefaultBarCount, getTimeframe, normalizeTimeframe } from '@/lib/timeframes';
import { computeIndicator, type ComputedIndicator, type IndicatorId } from '@/lib/chart-indicators';
import type { OHLCV } from '@/types';

type ChartModule = typeof import('lightweight-charts');

export type ChartType = 'candlestick' | 'line' | 'area' | 'bar';

export interface ChartIndicatorConfig {
  id: IndicatorId;
  period: number;
}

interface PriceChartProps {
  data: OHLCV[];
  height?: number;
  className?: string;
  showVolume?: boolean;
  /**
   * The timeframe the data was aggregated to. Drives the axis format (whether
   * the time scale shows hours) and how many bars are visible by default.
   */
  timeframe?: string;
  priceFormatter?: (price: number) => string;
  /** Cap the visible history. Defaults to a timeframe-appropriate window. */
  maxVisibleBars?: number;
  /** Series style. Defaults to candlesticks. */
  chartType?: ChartType;
  /** Indicator overlays to draw on top of the price series. */
  indicators?: ChartIndicatorConfig[];
  /** Logarithmic price scale — makes long price ranges readable. */
  logScale?: boolean;
  /** Show prices as a percentage change from the first candle. */
  percentScale?: boolean;
  /** Puts the chart in fullscreen mode on mount. */
  defaultFullscreen?: boolean;
  /** Called when the user toggles fullscreen, so the parent can react. */
  onFullscreenChange?: (isFullscreen: boolean) => void;
  /**
   * Registers the chart instance with the parent so it can drive exports and
   * screenshotting from outside the chart component.
   */
  onChartReady?: (controls: ChartControls | null) => void;
}

export interface ChartControls {
  /** Exports the chart as a PNG data URL. */
  takeScreenshot: () => string | null;
  /** The currently visible time range, for share links. */
  getVisibleRange: () => { from: number; to: number } | null;
  /** Applies a visible time range, for restoring a shared link. */
  setVisibleRange: (range: { from: number; to: number }) => void;
  /** Toggles fullscreen. */
  toggleFullscreen: () => void;
}

function resolveColor(variable: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return value || fallback;
}

/** lightweight-charts v4 expects UNIX **seconds**. */
function toChartTime(timestamp: number): number {
  if (!Number.isFinite(timestamp)) return 0;
  return timestamp > 100_000_000_000 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);
}

interface ChartColors {
  text: string;
  textSecondary: string;
  border: string;
  success: string;
  destructive: string;
  primary: string;
  warning: string;
  chartPurple: string;
  primaryFill: string;
  primaryFillBottom: string;
}

/** The chart instance plus its series, kept outside React state. */
interface ChartHandles {
  chart: any;
  series: any;
  volumeSeries: any;
  indicatorSeries: any[];
  colors: ChartColors;
}

export function PriceChart({
  data,
  height = 400,
  className,
  showVolume = true,
  timeframe,
  priceFormatter,
  maxVisibleBars,
  chartType = 'candlestick',
  indicators = [],
  logScale = false,
  percentScale = false,
  defaultFullscreen = false,
  onFullscreenChange,
  onChartReady,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<ChartHandles | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(defaultFullscreen);

  const normalizedTimeframe = useMemo(() => normalizeTimeframe(timeframe), [timeframe]);

  /**
   * Lightweight-charts requires strictly ascending, de-duplicated times and
   * renders nothing otherwise. Duplicate buckets are easy to produce (several
   * snapshots landing in the same aligned bucket, or two collection passes
   * writing the same slot), so we sanitise before handing data over.
   */
  const sanitized = useMemo(() => {
    const byTime = new Map<number, OHLCV>();
    for (const candle of data) {
      const time = toChartTime(candle.time);
      if (!Number.isFinite(time) || time <= 0) continue;
      const prices = [candle.open, candle.high, candle.low, candle.close];
      if (!prices.every((value) => Number.isFinite(value) && value > 0)) continue;
      byTime.set(time, candle);
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }, [data]);

  const visibleBars = useMemo(
    () => maxVisibleBars ?? getDefaultBarCount(normalizedTimeframe, sanitized.length),
    [maxVisibleBars, normalizedTimeframe, sanitized.length]
  );

  /**
   * Percentage scale rebases every candle to 100 at the first point, so two
   * items with wildly different absolute prices can be compared directly.
   */
  const rebased = useMemo(() => {
    if (!percentScale || sanitized.length === 0) return sanitized;
    const base = sanitized[0].close;
    if (!(base > 0)) return sanitized;

    const factor = 100 / base;
    return sanitized.map((candle) => ({
      ...candle,
      open: candle.open * factor,
      high: candle.high * factor,
      low: candle.low * factor,
      close: candle.close * factor,
    }));
  }, [sanitized, percentScale]);

  /**
   * Indicators are computed against the *raw* prices even in percentage mode:
   * a rebased SMA is just the raw SMA scaled by a constant, so computing it on
   * raw values keeps the maths obvious.
   */
  const computedIndicators = useMemo<ComputedIndicator[]>(() => {
    const results: ComputedIndicator[] = [];
    for (const config of indicators) {
      const computed = computeIndicator(config.id, sanitized, config.period);
      if (computed) results.push(computed);
    }
    return results;
  }, [indicators, sanitized]);

  /**
   * Rebuilds the price series and overlays on the existing chart.
   *
   * The series is re-created because lightweight-charts has no API for
   * switching a candlestick series into a line series — but the chart object
   * itself is kept, so the user's zoom, pan and crosshair position survive a
   * chart-type change.
   */
  const applySeriesData = useCallback(
    (handles: ChartHandles, candles: OHLCV[], computed: ComputedIndicator[]) => {
      const { chart } = handles;

      if (handles.series) {
        try {
          chart.removeSeries(handles.series);
        } catch {
          // Already removed — nothing to clean up.
        }
        handles.series = null;
      }
      if (handles.volumeSeries) {
        try {
          chart.removeSeries(handles.volumeSeries);
        } catch {
          // Same as above.
        }
        handles.volumeSeries = null;
      }
      for (const indicator of handles.indicatorSeries) {
        try {
          chart.removeSeries(indicator);
        } catch {
          // Same as above.
        }
      }
      handles.indicatorSeries = [];

      const format = priceFormatter
        ? { priceFormat: { type: 'custom' as const, formatter: priceFormatter } }
        : {};

      if (chartType === 'candlestick') {
        handles.series = chart.addCandlestickSeries({
          upColor: handles.colors.success,
          downColor: handles.colors.destructive,
          borderUpColor: handles.colors.success,
          borderDownColor: handles.colors.destructive,
          wickUpColor: handles.colors.success,
          wickDownColor: handles.colors.destructive,
          priceLineVisible: true,
          ...format,
        });
        handles.series.setData(
          candles.map((item) => ({
            time: toChartTime(item.time) as never,
            open: item.open,
            high: item.high,
            low: item.low,
            close: item.close,
          }))
        );
      } else if (chartType === 'bar') {
        handles.series = chart.addBarSeries({
          upColor: handles.colors.success,
          downColor: handles.colors.destructive,
          openVisible: true,
          ...format,
        });
        handles.series.setData(
          candles.map((item) => ({
            time: toChartTime(item.time) as never,
            open: item.open,
            high: item.high,
            low: item.low,
            close: item.close,
          }))
        );
      } else {
        // Line and area share the same series type; the area variant just
        // fills the space under the line.
        handles.series = chart.addLineSeries({
          color: handles.colors.primary,
          lineWidth: 2,
          ...(chartType === 'area'
            ? {
                topColor: handles.colors.primaryFill,
                bottomColor: handles.colors.primaryFillBottom,
              }
            : {}),
          ...format,
        });
        handles.series.setData(
          candles.map((item) => ({
            time: toChartTime(item.time) as never,
            value: item.close,
          }))
        );
      }

      /** Plots one indicator line, skipping the undefined warm-up points. */
      const plotLine = (
        line: Array<number | null> | undefined,
        color: string,
        title: string
      ) => {
        if (!line) return;
        const points: Array<{ time: number; value: number }> = [];
        line.forEach((value, index) => {
          if (value == null) return;
          const time = toChartTime(candles[index].time);
          if (!Number.isFinite(time) || time <= 0) return;
          points.push({ time, value });
        });
        if (points.length === 0) return;

        const indicatorSeries = chart.addLineSeries({
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          title,
          ...format,
        });
        indicatorSeries.setData(points);
        handles.indicatorSeries.push(indicatorSeries);
      };

      for (const indicator of computed) {
        if (indicator.id === 'bollinger') {
          plotLine(indicator.upper, handles.colors.warning, 'BB Upper');
          plotLine(indicator.middle, handles.colors.textSecondary, 'BB Mid');
          plotLine(indicator.lower, handles.colors.warning, 'BB Lower');
        } else {
          const color =
            indicator.id === 'sma'
              ? handles.colors.warning
              : indicator.id === 'ema'
                ? handles.colors.chartPurple
                : handles.colors.primary;
          plotLine(indicator.line, color, indicator.id.toUpperCase());
        }
      }

      if (showVolume) {
        handles.volumeSeries = chart.addHistogramSeries({
          priceFormat: { type: 'volume' },
          priceScaleId: 'volume',
          lastValueVisible: false,
          priceLineVisible: false,
        });
        handles.volumeSeries.setData(
          candles.map((item) => ({
            time: toChartTime(item.time) as never,
            value: item.volume,
            color: item.close >= item.open ? handles.colors.success : handles.colors.destructive,
          }))
        );
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      }
    },
    [chartType, priceFormatter, showVolume]
  );

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    async function render() {
      const container = containerRef.current;
      if (!container || rebased.length === 0) return;

      const module: ChartModule = await import('lightweight-charts');
      if (disposed || !containerRef.current) return;

      const colors: ChartColors = {
        text: resolveColor('--text-primary', '#E6E8EA'),
        textSecondary: resolveColor('--text-secondary', '#848E9C'),
        border: resolveColor('--border', '#2B3139'),
        success: resolveColor('--success', '#0ECB81'),
        destructive: resolveColor('--destructive', '#F6465D'),
        primary: resolveColor('--primary', '#3861FB'),
        warning: resolveColor('--warning', '#F0B90B'),
        chartPurple: resolveColor('--chart-5', '#8B5CF6'),
        primaryFill: 'rgba(56, 97, 251, 0.28)',
        primaryFillBottom: 'rgba(56, 97, 251, 0.02)',
      };

      const bucket = getTimeframe(normalizedTimeframe);
      // Hour granularity is meaningless on a 1W candle but essential on 1H;
      // the old hard-coded `timeVisible: true` was wrong in both directions.
      const showTime = bucket.showTime;

      const chart = module.createChart(containerRef.current, {
        layout: {
          background: { type: module.ColorType.Solid, color: 'transparent' },
          textColor: colors.text,
        },
        width: containerRef.current.clientWidth,
        height,
        grid: { vertLines: { color: colors.border }, horzLines: { color: colors.border } },
        crosshair: {
          mode: module.CrosshairMode.Normal,
          vertLine: { color: colors.primary, width: 1, style: 2, labelBackgroundColor: colors.primary },
          horzLine: { color: colors.primary, width: 1, style: 2, labelBackgroundColor: colors.primary },
        },
        rightPriceScale: {
          borderColor: colors.border,
          scaleMargins: { top: 0.08, bottom: 0.08 },
          mode: logScale ? module.PriceScaleMode.Logarithmic : module.PriceScaleMode.Normal,
        },
        timeScale: {
          borderColor: colors.border,
          timeVisible: showTime,
          secondsVisible: false,
          rightOffset: 4,
          // Wider bars for coarse timeframes, tighter for intraday ones.
          barSpacing: Math.max(4, Math.min(12, 2400 / Math.max(1, visibleBars))),
          fixLeftEdge: false,
          lockVisibleTimeRangeOnResize: true,
        },
        localization: {
          // Reuse the caller's gold formatter for axis labels; raw copper
          // values otherwise produce unreadable 8-digit tick labels.
          ...(priceFormatter
            ? { priceFormatter: (price: number) => priceFormatter(price) }
            : {}),
        },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
        handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
      });

      const handles: ChartHandles = {
        chart,
        series: null,
        volumeSeries: null,
        indicatorSeries: [],
        colors,
      };
      handlesRef.current = handles;

      applySeriesData(handles, rebased, computedIndicators);

      // Show the most recent `visibleBars` candles rather than the entire
      // history: without this, 1m -> 1y lands the user on a one-candle view
      // and 1y -> 1h renders thousands of unreadable bars.
      const timeScale = chart.timeScale();
      if (rebased.length > visibleBars) {
        const firstVisible = rebased[rebased.length - visibleBars];
        const lastVisible = rebased[rebased.length - 1];
        timeScale.setVisibleRange({
          from: toChartTime(firstVisible.time) as never,
          to: (toChartTime(lastVisible.time) + Math.ceil(bucket.milliseconds / 1000)) as never,
        });
      } else {
        timeScale.fitContent();
      }

      // react-resize is more reliable than a window listener here: the chart
      // sits inside sidebar/panel layouts that change width without a resize.
      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || !containerRef.current) return;
        const width = Math.floor(entry.contentRect.width);
        if (width > 0) chart.applyOptions({ width });
      });
      resizeObserver.observe(containerRef.current);

      cleanup = () => {
        resizeObserver.disconnect();
        chart.remove();
        handlesRef.current = null;
      };
    }

    render();
    return () => {
      disposed = true;
      cleanup?.();
    };
    // `rebased` and `computedIndicators` are derived from `data`, which is the
    // real trigger; re-running on every derived identity would tear down and
    // rebuild the chart needlessly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, showVolume, priceFormatter, normalizedTimeframe, visibleBars, logScale]);

  // Series type / indicator changes are applied to the *existing* chart so the
  // user's zoom and pan survive them.
  useEffect(() => {
    const handles = handlesRef.current;
    if (!handles || rebased.length === 0) return;
    applySeriesData(handles, rebased, computedIndicators);
  }, [applySeriesData, rebased, computedIndicators]);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((current) => {
      const next = !current;
      onFullscreenChange?.(next);
      return next;
    });
  }, [onFullscreenChange]);

  // Keep the chart sized to the viewport while fullscreen.
  useEffect(() => {
    if (!isFullscreen) return;
    const handle = handlesRef.current;
    if (!handle) return;

    const resize = () => {
      const width = Math.floor(containerRef.current?.clientWidth ?? 0);
      const chartHeight = Math.floor(window.innerHeight - 96);
      if (width > 0) handle.chart.applyOptions({ width, height: chartHeight });
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [isFullscreen]);

  // Escape leaves fullscreen, matching the usual convention.
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') toggleFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, toggleFullscreen]);

  // Expose the chart controls so the surrounding page can drive exports and
  // share links.
  useEffect(() => {
    if (!onChartReady) return;

    const controls: ChartControls = {
      takeScreenshot: () => {
        const handle = handlesRef.current;
        if (!handle) return null;
        try {
          return handle.chart.takeScreenshot();
        } catch {
          // takeScreenshot is unavailable in some versions/environments.
          return null;
        }
      },
      getVisibleRange: () => {
        const handle = handlesRef.current;
        if (!handle) return null;
        try {
          const range = handle.chart.timeScale().getVisibleLogicalRange();
          if (!range) return null;
          const timeScale = handle.chart.timeScale();
          return {
            from: timeScale.logicalToTime(range.from as number) ?? 0,
            to: timeScale.logicalToTime(range.to as number) ?? 0,
          };
        } catch {
          return null;
        }
      },
      setVisibleRange: (range) => {
        const handle = handlesRef.current;
        if (!handle) return;
        try {
          const timeScale = handle.chart.timeScale();
          handle.chart.applyOptions({
            timeScale: {
              ...handle.chart.options().timeScale,
              ...timeScale.timeToCoordinate,
            },
          });
          const from = timeScale.timeToCoordinate(range.from as never);
          const to = timeScale.timeToCoordinate(range.to as never);
          if (from == null || to == null) return;
          timeScale.setVisibleLogicalRange({ from, to });
        } catch {
          // The range could not be restored; the chart keeps its current view.
        }
      },
      toggleFullscreen,
    };

    onChartReady(controls);
    return () => onChartReady(null);
  }, [onChartReady, toggleFullscreen]);

  return (
    <div
      className={cn(
        'w-full',
        isFullscreen && 'fixed inset-0 z-[100] flex flex-col bg-background p-4',
        className
      )}
    >
      {isFullscreen && (
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm font-medium">Price chart</span>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-surface"
          >
            Exit fullscreen
          </button>
        </div>
      )}
      <div
        ref={containerRef}
        className="w-full"
        style={{ height: isFullscreen ? undefined : height }}
      />
    </div>
  );
}