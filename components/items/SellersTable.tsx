'use client';

import { useMemo, useState } from 'react';
import { ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { GoldAmount } from '@/components/ui/GoldAmount';
import type { ItemListing } from '@/hooks/useApi';

type SortKey = 'price' | 'quantity' | 'total';
type SortDirection = 'asc' | 'desc';

const PAGE_SIZE = 25;

const TIME_LEFT_LABELS: Record<NonNullable<ItemListing['timeLeft']>, string> = {
  SHORT: 'Short',
  MEDIUM: 'Medium',
  LONG: 'Long',
  VERY_LONG: 'Very Long',
};

interface SellersTableProps {
  listings: ItemListing[];
  isLoading?: boolean;
  error?: string | null;
  className?: string;
}

/**
 * The list of live listings for an item.
 *
 * Sortable by unit price, stack size or total stack value, and paginated so a
 * popular item with thousands of listings does not render thousands of rows.
 */
export function SellersTable({ listings, isLoading, error, className }: SellersTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>('price');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    const direction = sortDirection === 'asc' ? 1 : -1;
    return [...listings].sort((a, b) => {
      switch (sortKey) {
        case 'quantity':
          return (a.quantity - b.quantity) * direction;
        case 'total':
          return (a.buyout - b.buyout) * direction;
        case 'price':
        default:
          return (a.unitPrice - b.unitPrice) * direction;
      }
    });
  }, [listings, sortKey, sortDirection]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
    setPage(0);
  };

  const sortIcon = (key: SortKey) =>
    sortKey === key ? (
      <span className="ml-1 text-[10px]">{sortDirection === 'asc' ? '▲' : '▼'}</span>
    ) : null;

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div>
            <CardTitle>Active Listings</CardTitle>
            <CardDescription>
              {listings.length.toLocaleString()} listing{listings.length === 1 ? '' : 's'} sorted by
              unit price
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => toggleSort(sortKey)}>
            <ArrowUpDown className="mr-2 h-4 w-4" />
            Sort
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2 py-6">
            {[...Array(5)].map((_, index) => (
              <div key={index} className="h-9 animate-pulse rounded bg-surface" />
            ))}
          </div>
        ) : error ? (
          <p className="py-6 text-center text-sm text-destructive">{error}</p>
        ) : listings.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-secondary">
            No active listings for this item in the selected realm.
          </p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('price')}
                      className="inline-flex items-center font-medium hover:text-primary"
                    >
                      Unit price{sortIcon('price')}
                    </button>
                  </TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('total')}
                      className="inline-flex items-center font-medium hover:text-primary"
                    >
                      Stack price{sortIcon('total')}
                    </button>
                  </TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => toggleSort('quantity')}
                      className="inline-flex items-center font-medium hover:text-primary"
                    >
                      Qty{sortIcon('quantity')}
                    </button>
                  </TableHead>
                  <TableHead>Time left</TableHead>
                  <TableHead>Seller</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((listing) => (
                  <TableRow key={listing.id}>
                    <TableCell className="font-medium">
                      <GoldAmount copper={listing.unitPrice} />
                    </TableCell>
                    <TableCell>
                      <GoldAmount copper={listing.buyout} />
                    </TableCell>
                    <TableCell>{listing.quantity.toLocaleString()}</TableCell>
                    <TableCell>
                      {listing.timeLeft ? (
                        <Badge variant="secondary">{TIME_LEFT_LABELS[listing.timeLeft]}</Badge>
                      ) : (
                        <span className="text-text-secondary">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-text-secondary">
                      {listing.owner ?? '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {pageCount > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <span className="text-xs text-text-secondary">
                  Page {safePage + 1} of {pageCount}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((current) => Math.max(0, current - 1))}
                    disabled={safePage === 0}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                    disabled={safePage >= pageCount - 1}
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}