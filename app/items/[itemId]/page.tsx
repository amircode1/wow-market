import type { Metadata } from 'next';
import { ItemDetailClient } from '@/components/items/ItemDetailClient';
import { getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';

interface ItemDetailPageProps {
  params: Promise<{
    itemId: string;
  }>;
}

/**
 * Fetches just enough of an item to build its metadata.
 *
 * The page itself renders on the client, but the *metadata* is generated on
 * the server so search engines and link previews see a real title,
 * description and Open Graph tags instead of the generic site defaults.
 *
 * The request goes through the shared Blizzard client, which handles the
 * OAuth token — calling the upstream API directly would 401.
 */
async function fetchItemSummary(itemId: number) {
  try {
    const api = getBlizzardAPIForRegion(process.env.NEXT_PUBLIC_BLIZZARD_REGION || 'us');
    const item = await api.getItemDetails(itemId);
    return {
      id: item.id,
      name: item.name,
      quality: item.quality,
      item_class: item.item_class,
      level: item.level,
    };
  } catch {
    // Metadata is best-effort: a failed lookup must not break the page.
    return null;
  }
}

export async function generateMetadata({
  params,
}: ItemDetailPageProps): Promise<Metadata> {
  const { itemId } = await params;
  const id = parseInt(itemId);

  if (!Number.isInteger(id) || id <= 0) {
    return { title: 'Item not found | WoW Market Tracker' };
  }

  const item = await fetchItemSummary(id);

  if (!item?.name) {
    return {
      title: `WoW Item #${id} | WoW Market Tracker`,
      description:
        'Live auction house prices, price history and market data for this World of Warcraft item.',
    };
  }

  // The root layout applies a `%s | WoW Market Tracker` template, so the
  // title must not include the site name itself.
  const title = `${item.name} Price`;
  const description = `Live auction house prices and price history for ${item.name}${
    item.item_class?.name ? ` (${item.item_class.name})` : ''
  }${item.level ? `, item level ${item.level}` : ''}. Track min, average and median prices, listings and market depth.`;

  return {
    title,
    description,
    keywords: [
      item.name,
      'wow item price',
      'auction house',
      'gold maker',
      item.item_class?.name ?? '',
      item.quality?.name ?? '',
    ].filter(Boolean),
    openGraph: {
      type: 'website',
      title,
      description,
      url: `/items/${id}`,
      siteName: 'WoW Market Tracker',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
    alternates: {
      canonical: `/items/${id}`,
    },
  };
}

export default async function ItemDetailPage({ params }: ItemDetailPageProps) {
  const { itemId } = await params;
  const id = parseInt(itemId);

  return <ItemDetailClient itemId={id} />;
}
