/**
 * Canonical chart timeframes.
 *
 * Previously each component carried its own hard-coded list, and they
 * disagreed: `ChartWidget` offered `4h` while `aggregateToOHLCV` had no `4h`
 * entry and silently fell back to `1d`, and `getTokenCandleInterval` compared
 * against uppercase `'1M'`/`'1W'` while callers passed lowercase. Both bugs
 * meant picking a timeframe rendered the *wrong* candles.
 */

export const TIMEFRAMES = [
  { value: '1h', label: '1H', interval: '1h', milliseconds: 60 * 60 * 1000, showTime: true },
  { value: '4h', label: '4H', interval: '4h', milliseconds: 4 * 60 * 60 * 1000, showTime: true },
  { value: '6h', label: '6H', interval: '6h', milliseconds: 6 * 60 * 60 * 1000, showTime: true },
  { value: '1d', label: '1D', interval: '1d', milliseconds: 24 * 60 * 60 * 1000, showTime: false },
  { value: '3d', label: '3D', interval: '3d', milliseconds: 3 * 24 * 60 * 60 * 1000, showTime: false },
  { value: '1w', label: '1W', interval: '1w', milliseconds: 7 * 24 * 60 * 60 * 1000, showTime: false },
  { value: '1m', label: '1M', interval: '1m', milliseconds: 30 * 24 * 60 * 60 * 1000, showTime: false },
  { value: '3m', label: '3M', interval: '3m', milliseconds: 90 * 24 * 60 * 60 * 1000, showTime: false },
  { value: '6m', label: '6M', interval: '6m', milliseconds: 180 * 24 * 60 * 60 * 1000, showTime: false },
  { value: '1y', label: '1Y', interval: '1y', milliseconds: 365 * 24 * 60 * 60 * 1000, showTime: false },
] as const;

export type TimeframeValue = (typeof TIMEFRAMES)[number]['value'];

/** Intervals `aggregateToOHLCV` accepts. */
export type CandleInterval = TimeframeValue;

/** The subset offered by the item detail chart. */
export const DETAIL_TIMEFRAMES: TimeframeValue[] = ['1h', '6h', '1d', '1w', '1m'];

/** The subset offered by the dashboard / token chart. */
export const DASHBOARD_TIMEFRAMES: TimeframeValue[] = ['1h', '4h', '1d', '1w', '1m'];

export const DEFAULT_TIMEFRAME: TimeframeValue = '1d';

const BY_VALUE = new Map<string, (typeof TIMEFRAMES)[number]>(
  TIMEFRAMES.map((timeframe) => [timeframe.value, timeframe])
);

/** Case-insensitive lookup so `'1M'` and `'1m'` both resolve. */
export function getTimeframe(value: string | undefined | null) {
  if (!value) return BY_VALUE.get(DEFAULT_TIMEFRAME)!;
  return BY_VALUE.get(value.toLowerCase()) ?? BY_VALUE.get(DEFAULT_TIMEFRAME)!;
}

/** Normalises any casing to the canonical lowercase value. */
export function normalizeTimeframe(value: string | undefined | null): TimeframeValue {
  return getTimeframe(value).value;
}

export function timeframeLabel(value: string | undefined | null): string {
  return getTimeframe(value).label;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Start of the bucket a timestamp belongs to.
 *
 * Sub-day intervals are epoch-aligned (UTC) so buckets are stable regardless
 * of the viewer's timezone. Day-and-larger intervals are aligned to UTC
 * midnight, and `1m`/`3m`/`6m`/`1y` are aligned to calendar months/years
 * instead of a flat 30/90/180/365-day approximation — otherwise "1 month"
 * candles drift and two 1M windows no longer cover the same calendar range.
 */
export function getBucketStart(timestamp: number, interval: CandleInterval): number {
  switch (interval) {
    case '1h':
    case '4h':
    case '6h': {
      const size = getTimeframe(interval).milliseconds;
      return Math.floor(timestamp / size) * size;
    }
    case '1d':
      return Math.floor(timestamp / MS_PER_DAY) * MS_PER_DAY;
    case '3d':
      return Math.floor(timestamp / (3 * MS_PER_DAY)) * 3 * MS_PER_DAY;
    case '1w': {
      // Epoch 1970-01-01 was a Thursday; shift so weeks start on Monday.
      const WEEK = 7 * MS_PER_DAY;
      return Math.floor((timestamp + 3 * MS_PER_DAY) / WEEK) * WEEK - 3 * MS_PER_DAY;
    }
    case '1m':
      return Date.UTC(new Date(timestamp).getUTCFullYear(), new Date(timestamp).getUTCMonth(), 1);
    case '3m': {
      const date = new Date(timestamp);
      return Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1);
    }
    case '6m': {
      const date = new Date(timestamp);
      return Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 6) * 6, 1);
    }
    case '1y': {
      const date = new Date(timestamp);
      return Date.UTC(date.getUTCFullYear(), 0, 1);
    }
    default:
      return Math.floor(timestamp / MS_PER_DAY) * MS_PER_DAY;
  }
}

/** Milliseconds spanned by a bucket, used for gap-filling. */
export function getBucketSize(interval: CandleInterval): number {
  switch (interval) {
    case '1m':
      return Date.UTC(1971, 0, 1) - Date.UTC(1970, 0, 1);
    case '3m':
      return Date.UTC(1970, 2, 1) - Date.UTC(1970, 0, 1);
    case '6m':
      return Date.UTC(1970, 5, 1) - Date.UTC(1970, 0, 1);
    case '1y':
      return Date.UTC(1971, 0, 1) - Date.UTC(1970, 0, 1);
    default:
      return getTimeframe(interval).milliseconds;
  }
}

/**
 * The number of past buckets worth showing for a timeframe.
 *
 * Without this, a user with a few days of history who selects `1y` gets a
 * single lonely candle, and one with a year of history on `1h` gets 8,000
 * unreadable ones. Both look broken; this keeps the visible range sane and
 * consistent as the timeframe changes.
 */
export function getDefaultBarCount(interval: CandleInterval, availableBuckets: number): number {
  const target: Record<CandleInterval, number> = {
    '1h': 72,
    '4h': 60,
    '6h': 60,
    '1d': 90,
    '3d': 90,
    '1w': 104,
    '1m': 60,
    '3m': 60,
    '6m': 60,
    '1y': 40,
  };
  return Math.max(2, Math.min(target[interval] ?? 90, availableBuckets));
}
