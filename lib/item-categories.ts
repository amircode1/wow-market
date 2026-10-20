/**
 * Item categorization for the market browser, dashboard categories and heatmap.
 *
 * Blizzard's auction payload carries an `item_class` (and usually an
 * `item_subclass`) on every listing. Those two fields are enough to bucket
 * the whole catalogue into the handful of groups a trader actually reasons
 * about — "is this a consumable or a crafting material?" — without shipping a
 * hand-maintained id table.
 */

export type ItemCategory =
  | 'consumables'
  | 'materials'
  | 'equipment'
  | 'recipes'
  | 'containers'
  | 'gems'
  | 'enchants'
  | 'misc';

export interface ItemCategoryInfo {
  id: ItemCategory;
  label: string;
  description: string;
  /** Lucide icon name used by the category cards. */
  icon: string;
}

export const ITEM_CATEGORIES: readonly ItemCategoryInfo[] = [
  {
    id: 'consumables',
    label: 'Consumables',
    description: 'Potions, food, flasks and other items consumed for an effect.',
    icon: 'FlaskConical',
  },
  {
    id: 'materials',
    label: 'Trade Goods',
    description: 'Crafting reagents, herbs, ores and other trade goods.',
    icon: 'Package',
  },
  {
    id: 'equipment',
    label: 'Equipment',
    description: 'Weapons, armour and gear.',
    icon: 'Sword',
  },
  {
    id: 'recipes',
    label: 'Recipes',
    description: 'Crafting patterns and plans.',
    icon: 'ScrollText',
  },
  {
    id: 'containers',
    label: 'Containers',
    description: 'Bags, chests and other storage.',
    icon: 'Archive',
  },
  {
    id: 'gems',
    label: 'Gems',
    description: 'Socketable gems and jewellery.',
    icon: 'Gem',
  },
  {
    id: 'enchants',
    label: 'Enchants',
    description: 'Enchanting and engineering schematics.',
    icon: 'WandSparkles',
  },
  {
    id: 'misc',
    label: 'Miscellaneous',
    description: 'Everything else listed on the auction house.',
    icon: 'Shapes',
  },
] as const;

const BY_ID = new Map<ItemCategory, ItemCategoryInfo>(
  ITEM_CATEGORIES.map((category) => [category.id, category])
);

export function getItemCategoryInfo(id: ItemCategory): ItemCategoryInfo {
  return BY_ID.get(id) ?? ITEM_CATEGORIES[ITEM_CATEGORIES.length - 1];
}

/**
 * Maps an item class/subclass pair onto a category.
 *
 * `subclass` is what distinguishes the interesting cases inside a class —
 * "Consumable" contains both potions (a consumable) and reagents (a trade
 * good), and "Tradegoods" contains both crafting reagents and scrolls (a
 * recipe). So the subclass is consulted first and the class is the fallback.
 */
export function categorizeItem(
  itemClass?: { id?: number; name?: string } | null,
  itemSubclass?: { id?: number; name?: string } | null
): ItemCategory {
  const className = (itemClass?.name ?? '').toLowerCase();
  const subclassName = (itemSubclass?.name ?? '').toLowerCase();

  if (className.includes('recipe')) return 'recipes';
  if (className.includes('container')) return 'containers';
  if (className.includes('gem')) return 'gems';

  if (className.includes('consumable')) {
    // Reagents live under "Consumable" but are trade goods in practice.
    if (subclassName.includes('reagent')) return 'materials';
    return 'consumables';
  }

  if (className.includes('tradegoods')) {
    if (subclassName.includes('scroll') || subclassName.includes('recipe')) return 'recipes';
    if (subclassName.includes('enchant')) return 'enchants';
    if (subclassName.includes('gem')) return 'gems';
    return 'materials';
  }

  if (className.includes('weapon') || className.includes('armor')) return 'equipment';

  // Engineering schematics and other "other"-class blueprints.
  if (subclassName.includes('schematic') || subclassName.includes('enchant')) return 'enchants';

  return 'misc';
}
