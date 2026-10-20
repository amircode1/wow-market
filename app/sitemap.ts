import type { MetadataRoute } from 'next';

/**
 * The sitemap.
 *
 * The static pages are listed explicitly. Item pages are dynamic — there are
 * tens of thousands of them and they are only useful to crawlers that are
 * already indexed — so the sitemap covers the routes a crawler should
 * discover first.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  const now = new Date();

  const routes: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'] }> = [
    { path: '/', priority: 1, changeFrequency: 'hourly' },
    { path: '/items', priority: 0.9, changeFrequency: 'hourly' },
    { path: '/compare', priority: 0.6, changeFrequency: 'monthly' },
    { path: '/calculator', priority: 0.7, changeFrequency: 'monthly' },
    { path: '/analytics', priority: 0.8, changeFrequency: 'hourly' },
    { path: '/watchlist', priority: 0.5, changeFrequency: 'weekly' },
    { path: '/alerts', priority: 0.5, changeFrequency: 'weekly' },
    { path: '/realms', priority: 0.7, changeFrequency: 'weekly' },
    { path: '/settings', priority: 0.3, changeFrequency: 'monthly' },
  ];

  return routes.map((route) => ({
    url: `${baseUrl}${route.path}`,
    lastModified: now,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
