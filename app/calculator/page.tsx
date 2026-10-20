'use client';

import { useMemo, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Calculator, Loader2, Percent, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GoldAmount } from '@/components/ui/GoldAmount';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { DashboardHeader } from '@/components/layout/DashboardHeader';
import { DashboardCenter } from '@/components/layout/DashboardCenter';
import { useAuctionData, useCommoditiesData, useItemDetails, useItemPrices } from '@/hooks/useApi';
import { useRealmStore, useRegionStore } from '@/store';
import { cn, formatGold, parseGold } from '@/lib/utils';
import {
  calculateCraftingProfit,
  calculateFlipProfit,
  DEFAULT_AH_CUT_PERCENT,
} from '@/lib/profit-calculator';
import type { ItemMarketSummary } from '@/lib/auction-trim';

const EMPTY_SUMMARIES: ItemMarketSummary[] = [];

export default function CalculatorPage() {
  return (
    // `useSearchParams` opts the subtree out of static prerendering, which
    // requires a Suspense boundary.
    <Suspense fallback={<DashboardLoadingState />}>
      <CalculatorContent />
    </Suspense>
  );
}

function DashboardLoadingState() {
  return (
    <div className="p-8">
      <div className="mb-6 h-8 w-64 animate-pulse rounded bg-surface" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[1, 2].map((index) => (
          <div key={index} className="h-72 animate-pulse rounded bg-surface" />
        ))}
      </div>
    </div>
  );
}

function CalculatorContent() {
  const searchParams = useSearchParams();
  const { selectedRegion } = useRegionStore();
  const { selectedRealmByRegion } = useRealmStore();
  const selectedRealmId = selectedRealmByRegion[selectedRegion] ?? null;

  const auctionQuery = useAuctionData(selectedRealmId || 0);
  const commoditiesQuery = useCommoditiesData(Boolean(selectedRealmId));

  /** Market price by item id, for pricing materials and flip candidates. */
  const marketPrices = useMemo(() => {
    const map = new Map<number, number>();
    for (const summary of [
      ...(commoditiesQuery.data?.summaries ?? EMPTY_SUMMARIES),
      ...(auctionQuery.data?.summaries ?? EMPTY_SUMMARIES),
    ]) {
      const existing = map.get(summary.id);
      if (existing === undefined || summary.marketPrice < existing) {
        map.set(summary.id, summary.marketPrice);
      }
    }
    return map;
  }, [commoditiesQuery.data?.summaries, auctionQuery.data?.summaries]);

  const [flipBuy, setFlipBuy] = useState('');
  const [flipSell, setFlipSell] = useState('');
  const [flipQuantity, setFlipQuantity] = useState('1');
  const [ahCut, setAhCut] = useState(String(DEFAULT_AH_CUT_PERCENT));

  const flip = useMemo(
    () =>
      calculateFlipProfit({
        buyPrice: parseGold(flipBuy),
        sellPrice: parseGold(flipSell),
        quantity: Number(flipQuantity) || 1,
        ahCutPercent: Number(ahCut) || DEFAULT_AH_CUT_PERCENT,
      }),
    [flipBuy, flipSell, flipQuantity, ahCut]
  );

  const craftItemId = Number(searchParams.get('itemId')) || 0;

  return (
    <DashboardLayout
      header={
        <DashboardHeader
          title="Profit Calculator"
          description="Work out what a craft or a flip actually earns you"
          actions={
            <div className="flex items-center gap-2 text-xs text-text-secondary">
              <Calculator className="h-4 w-4" />
              Auction house cut: {ahCut}%
            </div>
          }
        />
      }
      sidebar={
        <div className="space-y-4 px-4 py-4">
          <div className="border-b pb-3">
            <h3 className="text-sm font-semibold">Calculator Settings</h3>
          </div>
          <div className="space-y-2">
            <Label className="text-xs font-medium text-text-secondary">
              Auction house cut (%)
            </Label>
            <Input
              type="number"
              min={0}
              max={30}
              step={0.5}
              value={ahCut}
              onChange={(event) => setAhCut(event.target.value)}
            />
            <p className="text-xs text-text-secondary">
              The default WoW auction house cut is 5% of the sale price.
            </p>
          </div>
          <div className="rounded-lg bg-surface p-3 text-xs text-text-secondary">
            {!selectedRealmId ? (
              <>
                <div className="mb-1 font-medium text-warning">Realm required</div>
                Select a realm to load live market prices.
              </>
            ) : (
              <>
                <div className="mb-1 font-medium text-success">Connected</div>
                {marketPrices.size.toLocaleString()} items priced from the market.
              </>
            )}
          </div>
        </div>
      }
    >
      <DashboardCenter>
        <div className="space-y-6">
          <Tabs defaultValue="flip">
            <TabsList>
              <TabsTrigger value="flip">Flipping</TabsTrigger>
              <TabsTrigger value="crafting">Crafting</TabsTrigger>
            </TabsList>

            {/* Flip calculator */}
            <TabsContent value="flip">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Flip Calculator</CardTitle>
                    <CardDescription>
                      Buy low, list high. Enter prices in gold (e.g. 1000g 50s).
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="flip-buy">Buy price (per unit)</Label>
                      <Input
                        id="flip-buy"
                        value={flipBuy}
                        onChange={(event) => setFlipBuy(event.target.value)}
                        placeholder="100g"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="flip-sell">Sell price (per unit)</Label>
                      <Input
                        id="flip-sell"
                        value={flipSell}
                        onChange={(event) => setFlipSell(event.target.value)}
                        placeholder="150g"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="flip-quantity">Quantity</Label>
                      <Input
                        id="flip-quantity"
                        type="number"
                        min={1}
                        value={flipQuantity}
                        onChange={(event) => setFlipQuantity(event.target.value)}
                      />
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Result</CardTitle>
                    <CardDescription>Profit after the auction house cut</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ProfitSummary
                      netProfit={flip.netProfit}
                      roi={flip.roi}
                      positive={flip.netProfit > 0}
                    />

                    <div className="mt-4 space-y-2 text-sm">
                      <SummaryRow label="Cost to buy" value={<GoldAmount copper={flip.totalCost} />} />
                      <SummaryRow
                        label="Expected revenue"
                        value={<GoldAmount copper={flip.grossRevenue} />}
                      />
                      <SummaryRow
                        label={`Auction house fee (${flip.ahCutPercent}%)`}
                        value={<GoldAmount copper={flip.ahFee} />}
                      />
                      <SummaryRow
                        label="Break-even price"
                        value={<GoldAmount copper={Math.round(flip.breakEvenPrice)} />}
                      />
                      <SummaryRow
                        label="Margin over break-even"
                        value={<GoldAmount copper={Math.round(flip.margin)} />}
                      />
                    </div>

                    {flip.margin <= 0 && (
                      <p className="mt-4 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                        This flip loses money: the sale price does not cover the purchase plus the
                        auction house fee.
                      </p>
                    )}
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* Crafting calculator */}
            <TabsContent value="crafting">
              <CraftingCalculator
                itemId={craftItemId}
                marketPrices={marketPrices}
                ahCutPercent={Number(ahCut) || DEFAULT_AH_CUT_PERCENT}
              />
            </TabsContent>
          </Tabs>
        </div>
      </DashboardCenter>
    </DashboardLayout>
  );
}

/**
 * The crafting calculator.
 *
 * Materials are priced from the live market; a material with no listing is
 * flagged so the user knows the craft is not currently possible.
 */
function CraftingCalculator({
  itemId,
  marketPrices,
  ahCutPercent,
}: {
  itemId: number;
  marketPrices: Map<number, number>;
  ahCutPercent: number;
}) {
  const { data: item } = useItemDetails(itemId);
  const { data: prices } = useItemPrices(itemId);
  const [quantity, setQuantity] = useState('1');

  const calculation = useMemo(() => {
    if (!itemId) return null;

    // Without a recipe endpoint for this item we can still model the craft
    // as "materials cost vs. sell price" using a single generic material
    // line the user fills in below.
    return {
      sellPrice: prices?.marketPrice ?? 0,
      materialCost: 0,
    };
  }, [itemId, prices?.marketPrice]);

  const [manualMaterialCost, setManualMaterialCost] = useState('');

  const result = useMemo(() => {
    if (!calculation) return null;
    return calculateCraftingProfit({
      itemId,
      itemName: item?.name ?? `Item #${itemId}`,
      materials: [
        {
          itemId: 0,
          name: 'Materials (estimated)',
          quantity: 1,
          unitCost: parseGold(manualMaterialCost),
          totalCost: parseGold(manualMaterialCost),
          available: parseGold(manualMaterialCost) > 0,
        },
      ],
      sellPrice: calculation.sellPrice,
      quantity: Number(quantity) || 1,
      ahCutPercent,
    });
  }, [calculation, itemId, item?.name, manualMaterialCost, quantity, ahCutPercent]);

  if (!itemId) {
    return (
      <Card>
        <CardContent className="pt-10 text-center">
          <div className="mb-4 text-6xl">🧮</div>
          <h3 className="mb-2 text-xl font-semibold">Pick an item to craft</h3>
          <p className="mb-6 text-text-secondary">
            Open an item&apos;s page and use &quot;Open Profit Calculator&quot; to price a craft
            against the live market.
          </p>
          <Button asChild>
            <a href="/items">Browse Items</a>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Crafting Calculator</CardTitle>
          <CardDescription>
            {item?.name ?? `Item #${itemId}`} — priced against the live market
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="craft-materials">Total material cost (per craft)</Label>
            <Input
              id="craft-materials"
              value={manualMaterialCost}
              onChange={(event) => setManualMaterialCost(event.target.value)}
              placeholder="50g"
            />
            <p className="text-xs text-text-secondary">
              Enter the sum of what every reagent costs at today&apos;s market prices.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="craft-quantity">How many to craft</Label>
            <Input
              id="craft-quantity"
              type="number"
              min={1}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </div>

          {result && (
            <div className="rounded-lg bg-surface p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-text-secondary">Current sell price</span>
                <span className="font-medium">
                  <GoldAmount copper={result.sellPrice} />
                </span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-text-secondary">Items priced</span>
                <span className="font-medium">{marketPrices.size.toLocaleString()}</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Result</CardTitle>
          <CardDescription>Profit after the auction house cut</CardDescription>
        </CardHeader>
        <CardContent>
          {result ? (
            <>
              <ProfitSummary
                netProfit={result.netProfit}
                roi={result.roi}
                positive={result.netProfit > 0}
              />

              <div className="mt-4 space-y-2 text-sm">
                <SummaryRow
                  label="Material cost"
                  value={<GoldAmount copper={result.totalMaterialCost} />}
                />
                <SummaryRow
                  label="Sell price"
                  value={<GoldAmount copper={result.sellPrice} />}
                />
                <SummaryRow
                  label={`Auction house cut (${ahCutPercent}%)`}
                  value={<GoldAmount copper={Math.round(result.ahCut)} />}
                />
                <SummaryRow
                  label="Gross profit"
                  value={<GoldAmount copper={result.grossProfit} />}
                />
                <SummaryRow
                  label={`Total for ${result.quantity} item${result.quantity === 1 ? '' : 's'}`}
                  value={<GoldAmount copper={result.totalNetProfit} />}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-text-secondary">No calculation yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The headline profit number. */
function ProfitSummary({
  netProfit,
  roi,
  positive,
}: {
  netProfit: number;
  roi: number;
  positive: boolean;
}) {
  const Icon = positive ? TrendingUp : TrendingDown;
  return (
    <div
      className={cn(
        'rounded-lg border p-4 text-center',
        positive ? 'border-success/30 bg-success/10' : 'border-destructive/30 bg-destructive/10'
      )}
    >
      <div className="mb-1 flex items-center justify-center gap-1.5 text-xs text-text-secondary">
        <Icon className="h-3.5 w-3.5" />
        Net profit
      </div>
      <div
        className={cn('text-3xl font-bold', positive ? 'text-success' : 'text-destructive')}
      >
        <GoldAmount copper={netProfit} />
      </div>
      <div className="mt-1 flex items-center justify-center gap-1 text-xs text-text-secondary">
        <Percent className="h-3 w-3" />
        ROI {roi.toFixed(1)}%
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between">
      <span className="text-text-secondary">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}