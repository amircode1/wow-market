'use client';

import { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TimeframeSelector } from '@/components/charts/TimeframeSelector';
import { DASHBOARD_TIMEFRAMES, type TimeframeValue } from '@/lib/timeframes';

interface ChartWidgetProps {
  title?: string;
  children?: ReactNode;
  timeframe?: string;
  onTimeframeChange?: (timeframe: TimeframeValue) => void;
  isLoading?: boolean;
  actions?: ReactNode;
}

/**
 * Wrapper component for charts with controls
 */
export function ChartWidget({
  title = 'Price Chart',
  children,
  timeframe = '1d',
  onTimeframeChange,
  isLoading,
  actions,
}: ChartWidgetProps) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          <div className="flex items-center gap-2">
            {onTimeframeChange && (
              <TimeframeSelector
                value={timeframe}
                onChange={onTimeframeChange}
                options={DASHBOARD_TIMEFRAMES}
              />
            )}
            {actions}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-64 bg-surface rounded animate-pulse" />
        ) : (
          <div className="min-h-64">
            {children || (
              <div className="flex items-center justify-center h-64 text-text-secondary">
                No price history yet — collect real snapshots by refreshing market data.
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
