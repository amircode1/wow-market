'use client';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { TIMEFRAMES, normalizeTimeframe, type TimeframeValue } from '@/lib/timeframes';

interface TimeframeSelectorProps {
  value: string;
  onChange: (value: TimeframeValue) => void;
  /** Restrict the offered timeframes. Defaults to the full ladder. */
  options?: readonly TimeframeValue[];
  className?: string;
}

/**
 * Timeframe switcher backed by the canonical ladder in `lib/timeframes`.
 *
 * The old version hard-coded its own list in every chart, so `ChartWidget`
 * offered a `4h` button that `aggregateToOHLCV` had no entry for (it silently
 * fell back to daily candles). Options now come from one source of truth and
 * are filtered against it, so an unsupported timeframe can't be rendered.
 */
export function TimeframeSelector({ value, onChange, options, className }: TimeframeSelectorProps) {
  const selected = normalizeTimeframe(value);
  const available = options
    ? TIMEFRAMES.filter((timeframe) => options.includes(timeframe.value))
    : TIMEFRAMES;

  return (
    <div className={cn('flex flex-wrap gap-1', className)} role="group" aria-label="Chart timeframe">
      {available.map((timeframe) => (
        <Button
          key={timeframe.value}
          size="sm"
          variant={selected === timeframe.value ? 'default' : 'outline'}
          aria-pressed={selected === timeframe.value}
          onClick={() => onChange(timeframe.value)}
          className="h-8 min-w-9 px-2 text-xs"
        >
          {timeframe.label}
        </Button>
      ))}
    </div>
  );
}
