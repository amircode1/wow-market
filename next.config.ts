import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * Compress API responses.
   *
   * The commodities endpoint serializes ~355,938 trimmed listings, roughly
   * 33 MB of JSON for a single region, and the realm auction house is smaller
   * but still large. Measured over localhost that took ~30s per request even
   * when the server was answering from its in-process cache, so the payload
   * itself — not the upstream call — dominated page load. Auction JSON is
   * extremely repetitive, so gzip cuts it by roughly an order of magnitude.
   */
  compress: true,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'render.worldofwarcraft.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'render-us.worldofwarcraft.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'render-eu.worldofwarcraft.com',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
