/**
 * Profit calculations for crafting and flipping.
 *
 * All prices are in copper — the smallest currency unit — because that is
 * how the auction house reports them. The auction house cut is a percentage
 * of the *sale* price, which is why it is applied to the sell side only.
 */

import type { Recipe } from '@/types';

/** The default auction house cut, in percent. */
export const DEFAULT_AH_CUT_PERCENT = 5;

export interface MaterialCost {
  itemId: number;
  name: string;
  /** Units needed per craft. */
  quantity: number;
  /** Market price of a single unit, in copper. */
  unitCost: number;
  /** quantity × unitCost, in copper. */
  totalCost: number;
  /** Whether a market listing exists for this material. */
  available: boolean;
}

export interface CraftingCalculation {
  recipeId: number | null;
  itemId: number | null;
  itemName: string;
  materials: MaterialCost[];
  /** Sum of every material's total cost, in copper. */
  totalMaterialCost: number;
  /** Market price of one crafted item, in copper. */
  sellPrice: number;
  /** Auction house cut on the sale, in copper. */
  ahCut: number;
  /** sellPrice − totalMaterialCost, in copper. */
  grossProfit: number;
  /** grossProfit − ahCut, in copper. */
  netProfit: number;
  /** netProfit as a percentage of totalMaterialCost. */
  roi: number;
  /** How many items were requested. */
  quantity: number;
  /** netProfit × quantity, in copper. */
  totalNetProfit: number;
  /** totalMaterialCost × quantity, in copper. */
  totalCost: number;
  /** Materials with no market listing. */
  missingMaterials: string[];
}

export interface FlipCalculation {
  /** What the buyer pays per unit, in copper. */
  buyPrice: number;
  /** What the buyer gets per unit, in copper. */
  sellPrice: number;
  quantity: number;
  /** Auction house cut as a percentage of the sale. */
  ahCutPercent: number;
  /** quantity × buyPrice, in copper. */
  totalCost: number;
  /** quantity × sellPrice, in copper. */
  grossRevenue: number;
  /** Auction house fee on the gross revenue, in copper. */
  ahFee: number;
  /** grossRevenue − totalCost − ahFee, in copper. */
  netProfit: number;
  /** netProfit as a percentage of totalCost. */
  roi: number;
  /** The price at which the flip breaks even, in copper. */
  breakEvenPrice: number;
  /** The spread between the sell price and the break-even price, in copper. */
  margin: number;
}

/**
 * Computes the profit of a crafting operation.
 *
 * `materials` carries the market price of each reagent, so the caller can
 * price them from the live market summaries it already has.
 */
export function calculateCraftingProfit(options: {
  itemId?: number | null;
  itemName?: string;
  recipeId?: number | null;
  materials: MaterialCost[];
  sellPrice: number;
  quantity?: number;
  ahCutPercent?: number;
}): CraftingCalculation {
  const {
    itemId = null,
    itemName = 'Crafted item',
    recipeId = null,
    materials,
    sellPrice,
    quantity = 1,
    ahCutPercent = DEFAULT_AH_CUT_PERCENT,
  } = options;

  const safeQuantity = Number.isFinite(quantity) && quantity > 0 ? Math.floor(quantity) : 1;

  const totalMaterialCost = materials.reduce((sum, material) => sum + material.totalCost, 0);
  const ahCut = (sellPrice * ahCutPercent) / 100;
  const grossProfit = sellPrice - totalMaterialCost;
  const netProfit = grossProfit - ahCut;
  const roi = totalMaterialCost > 0 ? (netProfit / totalMaterialCost) * 100 : 0;

  return {
    recipeId,
    itemId,
    itemName,
    materials,
    totalMaterialCost,
    sellPrice,
    ahCut,
    grossProfit,
    netProfit,
    roi,
    quantity: safeQuantity,
    totalNetProfit: netProfit * safeQuantity,
    totalCost: totalMaterialCost * safeQuantity,
    missingMaterials: materials
      .filter((material) => !material.available)
      .map((material) => material.name),
  };
}

/**
 * Computes the profit of a flip — buying low and selling higher.
 *
 * The break-even price is the buy price plus the auction house cut on that
 * sale, i.e. the lowest sale price at which the flip does not lose money.
 */
export function calculateFlipProfit(options: {
  buyPrice: number;
  sellPrice: number;
  quantity?: number;
  ahCutPercent?: number;
}): FlipCalculation {
  const {
    buyPrice,
    sellPrice,
    quantity = 1,
    ahCutPercent = DEFAULT_AH_CUT_PERCENT,
  } = options;

  const safeQuantity = Number.isFinite(quantity) && quantity > 0 ? Math.floor(quantity) : 1;

  const totalCost = buyPrice * safeQuantity;
  const grossRevenue = sellPrice * safeQuantity;
  const ahFee = (grossRevenue * ahCutPercent) / 100;
  const netProfit = grossRevenue - totalCost - ahFee;
  const roi = totalCost > 0 ? (netProfit / totalCost) * 100 : 0;

  // The sale price at which revenue minus fees exactly covers the purchase.
  const breakEvenPrice = buyPrice / (1 - ahCutPercent / 100);
  const margin = sellPrice - breakEvenPrice;

  return {
    buyPrice,
    sellPrice,
    quantity: safeQuantity,
    ahCutPercent,
    totalCost,
    grossRevenue,
    ahFee,
    netProfit,
    roi,
    breakEvenPrice,
    margin,
  };
}

/**
 * Builds the material cost list for a recipe.
 *
 * `marketPrices` maps an item id to its market price in copper. A material
 * with no entry is still listed, but flagged as unavailable — that is the
 * difference between "this craft is expensive" and "this craft is impossible".
 */
export function buildMaterialCosts(
  recipe: Recipe,
  marketPrices: Map<number, number>,
  craftedQuantity = 1
): MaterialCost[] {
  const perCraft = Math.max(1, craftedQuantity);

  return (recipe.reagents ?? []).map((reagent) => {
    const itemId = reagent.reagent.id;
    const unitCost = marketPrices.get(itemId) ?? 0;
    // A recipe's reagent quantity is the total for the craft; the crafted
    // quantity can be more than one, so the per-unit cost is scaled down.
    const quantityPerUnit = reagent.quantity / perCraft;

    return {
      itemId,
      name: reagent.reagent.name,
      quantity: quantityPerUnit,
      unitCost,
      totalCost: unitCost * quantityPerUnit,
      available: unitCost > 0,
    };
  });
}

/**
 * Ranks crafting options by profit margin.
 *
 * Used by the calculator's comparison table and the analytics dashboard.
 */
export interface RankedProfit {
  id: string;
  label: string;
  netProfit: number;
  roi: number;
}

export function rankByProfit<T extends RankedProfit>(options: T[]): T[] {
  return [...options].sort((a, b) => {
    // ROI first — a 100% return on 100g beats 50g of profit on 10000g.
    if (Math.abs(b.roi - a.roi) > 0.01) return b.roi - a.roi;
    return b.netProfit - a.netProfit;
  });
}
