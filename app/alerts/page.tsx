'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bell, Check, Clock, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { usePriceAlerts } from '@/lib/storage';
import { useItemDetails, useItemPrices } from '@/hooks/useApi';
import { useRealmStore, useRegionStore } from '@/store';
import { formatRelativeTime, getQualityColor } from '@/lib/utils';
import type { PriceAlert } from '@/types';

type StatusFilter = 'all' | 'active' | 'triggered' | 'expired';

const STATUS_FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Waiting' },
  { id: 'triggered', label: 'Triggered' },
  { id: 'expired', label: 'Expired' },
];

export default function AlertsPage() {
  const { alerts, deleteAlert, updateAlert, triggerAlert } = usePriceAlerts();
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');

  useEffect(() => {
    if (typeof Notification === 'undefined') return;
    setNotificationPermission(Notification.permission);
  }, []);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return alerts;
    return alerts.filter((alert) => alert.status === statusFilter);
  }, [alerts, statusFilter]);

  const handleEnableNotifications = async () => {
    if (typeof Notification === 'undefined') {
      toast.error('This browser does not support notifications.');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    if (permission === 'granted') {
      toast.success('Browser notifications enabled.');
    } else {
      toast.error('Browser notifications were declined.');
    }
  };

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Price Alerts"
          description="Get notified when an item reaches your target price"
          actions={
            notificationPermission === 'default' ? (
              <Button variant="outline" size="sm" onClick={handleEnableNotifications}>
                <Bell className="mr-2 h-4 w-4" />
                Enable notifications
              </Button>
            ) : null
          }
        />
      }
      sidebar={
        <div className="space-y-4 px-4 py-4">
          <div className="border-b pb-3">
            <h3 className="text-sm font-semibold">Alert settings</h3>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-text-secondary">Status</span>
            <div className="flex flex-wrap gap-1.5">
              {STATUS_FILTERS.map((filter) => (
                <Button
                  key={filter.id}
                  size="sm"
                  variant={statusFilter === filter.id ? 'default' : 'outline'}
                  onClick={() => setStatusFilter(filter.id)}
                  className="h-7 px-2 text-xs"
                >
                  {filter.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="rounded-lg bg-surface p-3 text-xs text-text-secondary">
            <div className="mb-1 font-medium">
              {notificationPermission === 'granted'
                ? 'Notifications enabled'
                : notificationPermission === 'denied'
                  ? 'Notifications blocked'
                  : 'Notifications not enabled'}
            </div>
            {alerts.length} alert{alerts.length === 1 ? '' : 's'} stored on this device.
          </div>
        </div>
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard
              title="Total Alerts"
              value={alerts.length}
              icon={<Bell className="h-4 w-4" />}
            />
            <StatCard
              title="Waiting"
              value={alerts.filter((alert) => alert.status === 'active').length}
              icon={<Clock className="h-4 w-4" />}
            />
            <StatCard
              title="Triggered"
              value={alerts.filter((alert) => alert.status === 'triggered').length}
              icon={<Check className="h-4 w-4" />}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Your Alerts</CardTitle>
              <CardDescription>
                {filtered.length} of {alerts.length} alert{alerts.length === 1 ? '' : 's'} shown
              </CardDescription>
            </CardHeader>
            <CardContent>
              {alerts.length === 0 ? (
                <div className="py-10 text-center">
                  <div className="mb-4 text-6xl">🔔</div>
                  <h3 className="mb-2 text-xl font-semibold">No alerts yet</h3>
                  <p className="mb-6 text-text-secondary">
                    Open an item and choose &quot;Set Price Alert&quot; to get notified when it
                    reaches your target.
                  </p>
                  <Button asChild>
                    <Link href="/items">Browse Items</Link>
                  </Button>
                </div>
              ) : filtered.length === 0 ? (
                <p className="py-10 text-center text-sm text-text-secondary">
                  No alerts match this filter.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Condition</TableHead>
                      <TableHead>Target</TableHead>
                      <TableHead>Current</TableHead>
                      <TableHead>Distance</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((alert) => (
                      <AlertRow
                        key={alert.id}
                        alert={alert}
                        onDelete={() => deleteAlert(alert.id)}
                        onTrigger={() => triggerAlert(alert.id)}
                        onExpire={() => updateAlert(alert.id, { status: 'expired' })}
                      />
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

/**
 * One alert.
 *
 * The current price comes from the live market for the alert's own realm, so
 * the distance-to-target column is always accurate.
 */
function AlertRow({
  alert,
  onDelete,
  onTrigger,
  onExpire,
}: {
  alert: PriceAlert;
  onDelete: () => void;
  onTrigger: () => void;
  onExpire: () => void;
}) {
  const { data: details } = useItemDetails(alert.itemId);
  const { data: prices } = useItemPrices(alert.itemId);

  const itemName = details?.name ?? `Item #${alert.itemId}`;
  const currentPrice = prices?.marketPrice ?? 0;

  const distance = currentPrice > 0 ? currentPrice - alert.targetValue : 0;
  const distancePercent = alert.targetValue > 0 ? (distance / alert.targetValue) * 100 : 0;
  const reached =
    alert.type === 'above'
      ? currentPrice >= alert.targetValue
      : alert.type === 'below'
        ? currentPrice > 0 && currentPrice <= alert.targetValue
        : false;

  const statusBadge = (() => {
    if (alert.status === 'triggered') {
      return (
        <Badge className="border-success/40 bg-success/10 text-success">
          <Check className="mr-1 h-3 w-3" />
          Triggered
        </Badge>
      );
    }
    if (alert.status === 'expired') {
      return <Badge variant="secondary">Expired</Badge>;
    }
    return (
      <Badge variant="outline" className="text-text-secondary">
        Waiting
      </Badge>
    );
  })();

  return (
    <TableRow>
      <TableCell>
        <Link href={`/items/${alert.itemId}`} className="font-medium hover:text-primary">
          <span style={{ color: getQualityColor(details?.quality?.name ?? 'COMMON') }}>
            {itemName}
          </span>
        </Link>
        <div className="text-xs text-text-secondary">
          Created {formatRelativeTime(alert.createdAt)}
        </div>
      </TableCell>
      <TableCell>
        {alert.type === 'above' ? 'Price above' : alert.type === 'below' ? 'Price below' : 'Change'}
        <div className="text-xs capitalize text-text-secondary">{alert.frequency}</div>
      </TableCell>
      <TableCell>
        <GoldAmount copper={alert.targetValue} />
      </TableCell>
      <TableCell>
        {currentPrice > 0 ? (
          <GoldAmount copper={currentPrice} />
        ) : (
          <span className="text-text-secondary">—</span>
        )}
      </TableCell>
      <TableCell>
        {currentPrice > 0 ? (
          <span className={reached ? 'text-success' : 'text-text-secondary'}>
            {distance >= 0 ? '+' : ''}
            {distancePercent.toFixed(1)}%
          </span>
        ) : (
          <span className="text-text-secondary">—</span>
        )}
      </TableCell>
      <TableCell>{statusBadge}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          {alert.status === 'active' && (
            <Button variant="ghost" size="icon-sm" onClick={onTrigger} title="Mark as triggered">
              <Check className="h-4 w-4" />
              <span className="sr-only">Mark as triggered</span>
            </Button>
          )}
          {alert.status === 'triggered' && (
            <Button variant="ghost" size="icon-sm" onClick={onExpire} title="Mark as expired">
              <X className="h-4 w-4" />
              <span className="sr-only">Mark as expired</span>
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" onClick={onDelete} title="Delete alert">
            <Trash2 className="h-4 w-4" />
            <span className="sr-only">Delete alert</span>
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function StatCard({
  title,
  value,
  icon,
}: {
  title: string;
  value: number;
  icon: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <div className="text-text-secondary">{icon}</div>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
      </CardContent>
    </Card>
  );
}
