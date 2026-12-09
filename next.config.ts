import type { NextConfig } from "next";

/** Minimal webpack config shape used below (webpack types are not installed). */
interface WebpackConfigLike {
  resolve?: {
    alias?: Record<string, string | false>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * Node built-ins that must never be bundled for the Edge runtime.
 *
 * `instrumentation.ts` dynamically imports the history collector, whose
 * chain reaches `fs`/`path` (item-meta persistence, price-history store).
 * Next.js bundles instrumentation for Edge too, and on Netlify's Webpack
 * build that fails with "Module not found: Can't resolve 'fs'". The
 * collector only ever runs under the Node runtime (guarded by
 * `NEXT_RUNTIME`), so stubbing these modules out of the Edge bundle is
 * safe: the Edge copy is never executed.
 *
 * Note: imports must use bare specifiers (`fs`, `path`), NOT the
 * `node:` scheme — Netlify's Webpack cannot handle `node:` URIs
 * ("UnhandledSchemeError: Reading from "node:fs" is not handled"), and
 * its bundling plugin ignores `serverExternalPackages`. The price
 * history store therefore loads its SQLite built-in from
 * `lib/sqlite-loader.cjs`, a plain file outside the bundle graph that
 * is executed with `vm` at runtime (see lib/price-history-store.ts),
 * so no `node:` literal ever reaches a bundler.
 */
const EDGE_STUBBED_MODULES = ["fs", "path", "os", "crypto"];

function stubNodeBuiltinsForEdge(config: WebpackConfigLike): WebpackConfigLike {
  config.resolve = config.resolve ?? {};
  config.resolve.alias = {
    ...(config.resolve.alias ?? {}),
    ...Object.fromEntries(EDGE_STUBBED_MODULES.map((name) => [name, false])),
  };
  return config;
}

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
  webpack(config, { nextRuntime }) {
    // Only the Edge bundle gets the stubs; the Node bundle keeps the real
    // built-ins (the collector and the persistence layers need them).
    if (nextRuntime === "edge") {
      return stubNodeBuiltinsForEdge(config);
    }
    return config;
  },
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
