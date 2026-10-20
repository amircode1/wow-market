/**
 * Technical indicators for the price chart.
 *
 * All functions operate on OHLCV candles and return arrays aligned to the
 * input length, using `null` for the warm-up period where the indicator is
 * not yet defined. Keeping the alignment explicit means the chart can zip a
 * line series straight onto the candle data without re-aligning by index.
 */

import type { OHLCV } from '@/types';

export type IndicatorId = 'sma' | 'ema' | 'bollinger' | 'vwap';

export interface IndicatorOption {
  id: IndicatorId;
  label: string;
  description: string;
  /** Default period when the indicator is enabled. */
  defaultPeriod: number;
  /** Periods offered in the UI. */
  periods: number[];
  /** Bollinger needs an upper and a lower band rather than one line. */
  bands?: boolean;
}

export const INDICATORS: readonly IndicatorOption[] = [
  {
    id: 'sma',
    label: 'SMA',
    description: 'Simple moving average — the mean close over the last N candles.',
    defaultPeriod: 25,
    periods: [7, 25, 99],
  },
  {
    id: 'ema',
    label: 'EMA',
    description: 'Exponential moving average — weights recent candles more heavily.',
    defaultPeriod: 25,
    periods: [7, 25, 99],
  },
  {
    id: 'bollinger',
    label: 'Bollinger Bands',
    description: 'Moving average with a standard-deviation band around it.',
    defaultPeriod: 20,
    periods: [10, 20, 50],
    bands: true,
  },
  {
    id: 'vwap',
    label: 'VWAP',
    description: 'Volume weighted average price — the average price weighted by volume.',
    defaultPeriod: 0,
    periods: [0],
  },
] as const;

/**
 * A single plotted line: `null` where the indicator is undefined.
 *
 * The line holds *values only* — the timestamp is taken from the candle at
 * the same index, so a line can never drift out of sync with the series it
 * is drawn on top of.
 */
export type IndicatorLine = Array<number | null>;

/**
 * Simple moving average.
 *
 * The first `period - 1` entries are `null`: a "7-period SMA" over three
 * candles has no value, and plotting one anyway (e.g. repeating the first
 * close) would draw a misleading flat line.
 */
export function calculateSMA(values: number[], period: number): IndicatorLine {
  const line: IndicatorLine = new Array(values.length).fill(null);
  if (period <= 0) return line;

  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) line[i] = sum / period;
  }
  return line;
}

/**
 * Exponential moving average.
 *
 * Seeded with the first close so the series starts at a real value rather
 * than `undefined`, and the smoothing factor is `2 / (period + 1)`.
 */
export function calculateEMA(values: number[], period: number): IndicatorLine {
  const line: IndicatorLine = new Array(values.length).fill(null);
  if (period <= 0 || values.length === 0) return line;

  const multiplier = 2 / (period + 1);
  let ema = values[0];
  line[0] = ema;

  for (let i = 1; i < values.length; i++) {
    ema = (values[i] - ema) * multiplier + ema;
    line[i] = ema;
  }
  return line;
}

export interface BollingerBands {
  upper: IndicatorLine;
  middle: IndicatorLine;
  lower: IndicatorLine;
}

/**
 * Bollinger bands: a moving average with a band one (default) or two standard
 * deviations away.
 *
 * The standard deviation is computed against the moving average of the same
 * window (a population standard deviation over the last `period` values),
 * which is the conventional definition.
 */
export function calculateBollingerBands(
  values: number[],
  period: number,
  deviations = 2
): BollingerBands {
  const middle = calculateSMA(values, period);
  const upper: IndicatorLine = new Array(values.length).fill(null);
  const lower: IndicatorLine = new Array(values.length).fill(null);

  if (period <= 0) return { upper, middle, lower };

  for (let i = period - 1; i < values.length; i++) {
    const mean = middle[i];
    if (mean == null) continue;

    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      variance += Math.pow(values[j] - mean, 2);
    }
    const stdDev = Math.sqrt(variance / period);

    upper[i] = mean + deviations * stdDev;
    lower[i] = mean - deviations * stdDev;
  }

  return { upper, middle, lower };
}

/**
 * Volume weighted average price.
 *
 * VWAP is normally anchored to a trading session. Here the only sensible
 * anchor is the start of the visible window, so the running average resets
 * with the series — which is what a trader comparing a day's worth of
 * candles actually wants.
 */
export function calculateVWAP(candles: OHLCV[]): IndicatorLine {
  const line: IndicatorLine = new Array(candles.length).fill(null);

  let cumulativePriceVolume = 0;
  let cumulativeVolume = 0;

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    // The typical price is the average of high, low and close — the standard
    // VWAP input.
    const typicalPrice = (candle.high + candle.low + candle.close) / 3;
    const volume = candle.volume > 0 ? candle.volume : 0;

    cumulativePriceVolume += typicalPrice * volume;
    cumulativeVolume += volume;

    line[i] = cumulativeVolume > 0 ? cumulativePriceVolume / cumulativeVolume : typicalPrice;
  }

  return line;
}

export interface ComputedIndicator {
  id: IndicatorId;
  period: number;
  /** Single-line indicators. */
  line?: IndicatorLine;
  /** Bollinger band series. */
  upper?: IndicatorLine;
  middle?: IndicatorLine;
  lower?: IndicatorLine;
}

/**
 * Computes one indicator over a candle series.
 *
 * Returns `null` when there are not enough candles for the indicator to
 * produce a meaningful value, so the caller can skip plotting it rather
 * than drawing a single point.
 */
export function computeIndicator(
  id: IndicatorId,
  candles: OHLCV[],
  period: number
): ComputedIndicator | null {
  if (candles.length === 0) return null;

  const closes = candles.map((candle) => candle.close);

  switch (id) {
    case 'sma': {
      if (closes.length < period) return null;
      return { id, period, line: calculateSMA(closes, period) };
    }
    case 'ema': {
      if (closes.length < 2) return null;
      return { id, period, line: calculateEMA(closes, period) };
    }
    case 'bollinger': {
      if (closes.length < period) return null;
      const bands = calculateBollingerBands(closes, period);
      return { id, period, upper: bands.upper, middle: bands.middle, lower: bands.lower };
    }
    case 'vwap': {
      if (candles.length < 1) return null;
      return { id, period: 0, line: calculateVWAP(candles) };
    }
    default:
      return null;
  }
}
