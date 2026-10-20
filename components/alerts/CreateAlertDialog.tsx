'use client';

import { useState } from 'react';
import { Bell, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePriceAlerts } from '@/lib/storage';
import { parseGold } from '@/lib/utils';
import type { PriceAlert } from '@/types';

interface CreateAlertDialogProps {
  itemId: number;
  realmId: number;
  itemName?: string;
  /** The current market price, pre-filled into the target field. */
  currentPrice?: number;
  children: React.ReactNode;
}

/**
 * Creates a price alert for an item.
 *
 * The target is entered in gold (as a trader thinks about it) and converted to
 * copper on save — the app stores every price in copper.
 */
export function CreateAlertDialog({
  itemId,
  realmId,
  itemName,
  currentPrice,
  children,
}: CreateAlertDialogProps) {
  const { createAlert } = usePriceAlerts();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<PriceAlert['type']>('below');
  const [target, setTarget] = useState('');
  const [frequency, setFrequency] = useState<PriceAlert['frequency']>('always');
  const [saving, setSaving] = useState(false);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && currentPrice) {
      // Pre-fill with the current price in whole gold so the user edits from
      // a sensible starting point rather than an empty field.
      setTarget(String(Math.round(currentPrice / 10000)));
    }
  };

  const parsedTarget = parseGold(target);

  const handleSave = async () => {
    if (!(parsedTarget > 0)) {
      toast.error('Enter a target price greater than zero.');
      return;
    }

    setSaving(true);
    try {
      createAlert(itemId, realmId, type, parsedTarget, frequency);

      // Browser notifications need an explicit grant, and asking for it
      // outside a user gesture is often rejected.
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          await Notification.requestPermission();
        } catch {
          // Permission request refused — the in-app alert still works.
        }
      }

      toast.success(
        `Alert created for ${itemName ?? 'item'}: ${
          type === 'above' ? 'above' : type === 'below' ? 'below' : 'change of'
        } ${target}g`
      );
      setOpen(false);
      setTarget('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Set price alert
          </DialogTitle>
          <DialogDescription>
            {itemName ? `Get notified about ${itemName}.` : 'Get notified about price changes.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="alert-type">Condition</Label>
            <select
              id="alert-type"
              value={type}
              onChange={(event) => setType(event.target.value as PriceAlert['type'])}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="below">Price drops below</option>
              <option value="above">Price rises above</option>
              <option value="change">Percentage change reaches</option>
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="alert-target">
              Target {type === 'change' ? 'percentage' : 'price (gold)'}
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="alert-target"
                type="text"
                inputMode="numeric"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                placeholder={type === 'change' ? '10' : '1000'}
              />
              {type !== 'change' && <span className="text-sm text-text-secondary">gold</span>}
              {type === 'change' && <span className="text-sm text-text-secondary">%</span>}
            </div>
            {currentPrice ? (
              <p className="text-xs text-text-secondary">
                Current price: {Math.round(currentPrice / 10000).toLocaleString()}g
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="alert-frequency">Notify me</Label>
            <select
              id="alert-frequency"
              value={frequency}
              onChange={(event) => setFrequency(event.target.value as PriceAlert['frequency'])}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="always">Every time it triggers</option>
              <option value="daily">Once per day</option>
              <option value="once">Only once</option>
            </select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create alert
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}