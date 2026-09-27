'use client';

import { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import { getDefaultBarCount, getTimeframe, normalizeTimeframe } from '@/lib/timeframes';
import type { OHLCV } from '@/types';

type ChartModule = typeof import('lightweight-charts');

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

export function PriceChart({
  data,
  height = 400,
  className,
  showVolume = true,
  timeframe,
  priceFormatter,
  maxVisibleBars,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    async function render() {
      const container = containerRef.current;
      if (!container || sanitized.length === 0) return;

      const module: ChartModule = await import('lightweight-charts');
      if (disposed || !containerRef.current) return;

      const colors = {
        text: resolveColor('--text-primary', '#E6E8EA'),
        border: resolveColor('--border', '#2B3139'),
        success: resolveColor('--success', '#0ECB81'),
        destructive: resolveColor('--destructive', '#F6465D'),
        primary: resolveColor('--primary', '#3861FB'),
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
        rightPriceScale: { borderColor: colors.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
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

      const candles = chart.addCandlestickSeries({
        upColor: colors.success,
        downColor: colors.destructive,
        borderUpColor: colors.success,
        borderDownColor: colors.destructive,
        wickUpColor: colors.success,
        wickDownColor: colors.destructive,
        ...(priceFormatter ? { priceFormat: { type: 'custom' as const, formatter: priceFormatter } } : {}),
      });

      candles.setData(
        sanitized.map((item) => ({
          time: toChartTime(item.time) as never,
          open: item.open,
          high: item.high,
          low: item.low,
          close: item.close,
        }))
      );

      if (showVolume) {
        const volume = chart.addHistogramSeries({
          priceFormat: { type: 'volume' },
          priceScaleId: 'volume',
          lastValueVisible: false,
          priceLineVisible: false,
        });
        volume.setData(
          sanitized.map((item) => ({
            time: toChartTime(item.time) as never,
            value: item.volume,
            color: item.close >= item.open ? colors.success : colors.destructive,
          }))
        );
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      }

      // Show the most recent `visibleBars` candles rather than the entire
      // history: without this, 1m -> 1y lands the user on a one-candle view
      // and 1y -> 1h renders thousands of unreadable bars.
      const timeScale = chart.timeScale();
      if (sanitized.length > visibleBars) {
        const firstVisible = sanitized[sanitized.length - visibleBars];
        const lastVisible = sanitized[sanitized.length - 1];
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
      };
    }

    render();
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [sanitized, height, showVolume, priceFormatter, normalizedTimeframe, visibleBars]);

  return (
    <div className={cn('w-full', className)}>
      <div ref={containerRef} className="w-full" style={{ height }} />
    </div>
  );
}
