'use client';

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { downloadCsv } from '@/lib/export/csv';
import { formatRelativeTime } from '@/lib/utils';
import type { PriceSnapshot } from '@/types';

interface PriceHistoryTableProps {
  snapshots: PriceSnapshot[];
  itemName?: string;
  className?: string;
}

/**
 * The recorded price history for an item.
 *
 * Every collected snapshot is a row, and the whole table can be exported to
 * CSV so the data can be analysed outside the app.
 */
export function PriceHistoryTable({ snapshots, itemName, className }: PriceHistoryTableProps) {
  const [showAll, setShowAll] = useState(false);

  const ordered = useMemo(
    () => [...snapshots].sort((a, b) => b.timestamp - a.timestamp),
    [snapshots]
  );

  const visible = showAll ? ordered : ordered.slice(0, 20);

  const handleExport = () => {
    const rows = ordered.map((snapshot) => ({
      timestamp: new Date(snapshot.timestamp).toISOString(),
      date: new Date(snapshot.timestamp).toLocaleString(),
      itemId: snapshot.itemId,
      realmId: snapshot.realmId,
      minBuyout: snapshot.minBuyout,
      maxBuyout: snapshot.maxBuyout,
      avgPrice: Math.round(snapshot.avgPrice),
      medianPrice: snapshot.medianPrice,
      marketPrice: snapshot.marketPrice,
      totalListings: snapshot.totalListings,
      totalQuantity: snapshot.totalQuantity,
    }));

    downloadCsv(
      rows,
      [
        'timestamp',
        'date',
        'itemId',
        'realmId',
        'minBuyout',
        'maxBuyout',
        'avgPrice',
        'medianPrice',
        'marketPrice',
        'totalListings',
        'totalQuantity',
      ],
      `${(itemName ?? 'item').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-price-history.csv`,
      [
        'Timestamp (ISO)',
        'Date',
        'Item ID',
        'Realm ID',
        'Min buyout (copper)',
        'Max buyout (copper)',
        'Average price (copper)',
        'Median price (copper)',
        'Market price (copper)',
        'Total listings',
        'Total quantity',
      ]
    );
  };

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div>
            <CardTitle>Price History</CardTitle>
            <CardDescription>
              {ordered.length.toLocaleString()} recorded snapshot
              {ordered.length === 1 ? '' : 's'}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={handleExport} disabled={ordered.length === 0}>
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {ordered.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-secondary">
            No price history recorded yet. Snapshots are collected every refresh.
          </p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Recorded</TableHead>
                  <TableHead>Market price</TableHead>
                  <TableHead>Min</TableHead>
                  <TableHead>Average</TableHead>
                  <TableHead>Median</TableHead>
                  <TableHead>Max</TableHead>
                  <TableHead>Listings</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((snapshot) => (
                  <TableRow key={snapshot.id ?? snapshot.timestamp}>
                    <TableCell className="text-text-secondary">
                      {formatRelativeTime(snapshot.timestamp)}
                    </TableCell>
                    <TableCell className="font-medium">
                      <GoldAmount copper={snapshot.marketPrice} />
                    </TableCell>
                    <TableCell>
                      <GoldAmount copper={snapshot.minBuyout} />
                    </TableCell>
                    <TableCell>
                      <GoldAmount copper={Math.round(snapshot.avgPrice)} />
                    </TableCell>
                    <TableCell>
                      <GoldAmount copper={snapshot.medianPrice} />
                    </TableCell>
                    <TableCell>
                      <GoldAmount copper={snapshot.maxBuyout} />
                    </TableCell>
                    <TableCell>{snapshot.totalListings.toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {ordered.length > 20 && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-4 w-full"
                onClick={() => setShowAll((current) => !current)}
              >
                {showAll ? 'Show less' : `Show all ${ordered.length} snapshots`}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}