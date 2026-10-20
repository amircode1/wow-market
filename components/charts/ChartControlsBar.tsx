'use client';

import { useState } from 'react';
import {
  BarChart3,
  CandlestickChart,
  ChartLine,
  ChevronDown,
  Download,
  Expand,
  Layers,
  Link2,
  LineChart,
  Mountain,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { INDICATORS, type IndicatorId } from '@/lib/chart-indicators';
import type { ChartControls, ChartType } from '@/components/charts/PriceChart';

const CHART_TYPES: Array<{ id: ChartType; label: string; icon: typeof LineChart }> = [
  { id: 'candlestick', label: 'Candlestick', icon: CandlestickChart },
  { id: 'line', label: 'Line', icon: LineChart },
  { id: 'area', label: 'Area', icon: Mountain },
  { id: 'bar', label: 'Bar', icon: BarChart3 },
];

export interface ChartIndicatorState {
  id: IndicatorId;
  period: number;
}

interface ChartControlsBarProps {
  chartType: ChartType;
  onChartTypeChange: (type: ChartType) => void;
  indicators: ChartIndicatorState[];
  onIndicatorsChange: (indicators: ChartIndicatorState[]) => void;
  logScale: boolean;
  onLogScaleChange: (enabled: boolean) => void;
  percentScale: boolean;
  onPercentScaleChange: (enabled: boolean) => void;
  onExport: () => void;
  onShare: () => void;
  onFullscreen: () => void;
  chartControls?: ChartControls | null;
  className?: string;
}

/**
 * Chart toolbar: series type, indicator overlays, scale modes and the
 * export/share/fullscreen actions.
 */
export function ChartControlsBar({
  chartType,
  onChartTypeChange,
  indicators,
  onIndicatorsChange,
  logScale,
  onLogScaleChange,
  percentScale,
  onPercentScaleChange,
  onExport,
  onShare,
  onFullscreen,
  className,
}: ChartControlsBarProps) {
  const [showIndicators, setShowIndicators] = useState(false);

  const isIndicatorEnabled = (id: IndicatorId) => indicators.some((item) => item.id === id);

  const toggleIndicator = (id: IndicatorId, defaultPeriod: number) => {
    if (isIndicatorEnabled(id)) {
      onIndicatorsChange(indicators.filter((item) => item.id !== id));
    } else {
      onIndicatorsChange([...indicators, { id, period: defaultPeriod }]);
    }
  };

  const setPeriod = (id: IndicatorId, period: number) => {
    onIndicatorsChange(
      indicators.map((item) => (item.id === id ? { ...item, period } : item))
    );
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {/* Series type */}
      <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5">
        {CHART_TYPES.map((type) => {
          const Icon = type.icon;
          return (
            <button
              key={type.id}
              type="button"
              title={type.label}
              aria-label={type.label}
              aria-pressed={chartType === type.id}
              onClick={() => onChartTypeChange(type.id)}
              className={cn(
                'rounded-md p-1.5 transition-colors',
                chartType === type.id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-text-secondary hover:bg-surface hover:text-text-primary'
              )}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>

      {/* Indicators */}
      <div className="relative">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowIndicators((current) => !current)}
          aria-expanded={showIndicators}
        >
          <Layers className="mr-1.5 h-4 w-4" />
          Indicators
          {indicators.length > 0 && (
            <span className="ml-1.5 rounded bg-primary px-1.5 text-xs text-primary-foreground">
              {indicators.length}
            </span>
          )}
          <ChevronDown className="ml-1.5 h-3.5 w-3.5" />
        </Button>

        {showIndicators && (
          <div className="absolute left-0 top-full z-20 mt-1 w-72 rounded-lg border bg-card p-3 shadow-lg">
            <p className="mb-2 text-xs font-medium text-text-secondary">
              Overlays drawn on top of the price series.
            </p>
            <div className="space-y-3">
              {INDICATORS.map((option) => {
                const enabled = isIndicatorEnabled(option.id);
                const active = indicators.find((item) => item.id === option.id);
                return (
                  <div key={option.id} className="rounded-md border p-2">
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleIndicator(option.id, option.defaultPeriod)}
                        className="mt-0.5 rounded"
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="block text-xs text-text-secondary">{option.description}</span>
                      </span>
                    </label>
                    {enabled && option.periods.length > 1 && (
                      <div className="mt-2 flex gap-1 pl-6">
                        {option.periods.map((period) => (
                          <button
                            key={period}
                            type="button"
                            onClick={() => setPeriod(option.id, period)}
                            className={cn(
                              'rounded px-2 py-0.5 text-xs',
                              active?.period === period
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-surface hover:bg-surface-elevated'
                            )}
                          >
                            {period}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Scale toggles */}
      <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5">
        <button
          type="button"
          title="Logarithmic price scale"
          aria-label="Logarithmic price scale"
          aria-pressed={logScale}
          onClick={() => onLogScaleChange(!logScale)}
          className={cn(
            'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
            logScale
              ? 'bg-primary text-primary-foreground'
              : 'text-text-secondary hover:bg-surface hover:text-text-primary'
          )}
        >
          Log
        </button>
        <button
          type="button"
          title="Percentage scale"
          aria-label="Percentage scale"
          aria-pressed={percentScale}
          onClick={() => onPercentScaleChange(!percentScale)}
          className={cn(
            'rounded-md px-2 py-1.5 text-xs font-medium transition-colors',
            percentScale
              ? 'bg-primary text-primary-foreground'
              : 'text-text-secondary hover:bg-surface hover:text-text-primary'
          )}
        >
          %
        </button>
      </div>

      {/* Actions */}
      <div className="ml-auto flex items-center gap-1">
        <Button variant="ghost" size="icon" onClick={onExport} title="Export chart as PNG">
          <Download className="h-4 w-4" />
          <span className="sr-only">Export chart</span>
        </Button>
        <Button variant="ghost" size="icon" onClick={onShare} title="Copy shareable link">
          <Link2 className="h-4 w-4" />
          <span className="sr-only">Share chart</span>
        </Button>
        <Button variant="ghost" size="icon" onClick={onFullscreen} title="Fullscreen">
          <Expand className="h-4 w-4" />
          <span className="sr-only">Toggle fullscreen</span>
        </Button>
      </div>
    </div>
  );
}