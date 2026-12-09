'use client';

import { Building2 } from 'lucide-react';
import { useEditionStore, useRegionStore } from '@/store';
import { useForeverRulesets } from '@/hooks/useApi';
import { FOREVER_AUCTION_HOUSES } from '@/config/editions';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Forever auction-house picker (replaces the realm picker in Forever mode).
 *
 * Forever has no realms: the market is 15 auction houses (Alliance / Horde /
 * Blackwater × PvP / Normal / Hardcore / RP / RP PvP). The list comes from
 * the rulesets route, which also carries the live ruleset names/statuses.
 */
export function ForeverHouseSelector({ className }: { className?: string }) {
  const { selectedRegion } = useRegionStore();
  const { selectedForeverHouseByRegion, setForeverHouse } = useEditionStore();
  const { data, isLoading } = useForeverRulesets();

  const houses = data?.houses ?? FOREVER_AUCTION_HOUSES;
  const selectedHouseId = selectedForeverHouseByRegion[selectedRegion];
  const selectedHouse = houses.find((house) => house.id === selectedHouseId);

  return (
    <Select
      value={selectedHouseId?.toString() ?? ''}
      onValueChange={(value) => setForeverHouse(selectedRegion, parseInt(value, 10))}
      disabled={isLoading}
    >
      <SelectTrigger className={className ?? 'w-[180px]'}>
        <Building2 className="h-4 w-4 mr-2" />
        <SelectValue placeholder={isLoading ? 'Loading…' : 'Select house'}>
          {selectedHouse ? selectedHouse.label : 'Select house'}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {houses.map((house) => (
          <SelectItem key={house.id} value={house.id.toString()}>
            {house.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
