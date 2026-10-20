import type { MetadataRoute } from 'next';

/**
 * The robots rules.
 *
 * The API routes and the dashboard internals are excluded — they are not
 * pages and have nothing to offer a crawler.
 */
export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/settings'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
