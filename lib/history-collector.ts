/**
 * Server-side background collector for price history.
 *
 * The client-side collector (`hooks/useMarketDataCollector.ts`) only runs
 * while somebody has the app open, and only records the realm that browser
 * happens to be looking at. The server-side collector instead runs on its own
 * and records the aggregate market for *every* listed item, so:
 *
 *   - the history for all ~29,000 items accrues, not just the ones a visitor
 *     happened to click on;
 *   - every visitor reads the same series;
 *   - the series survives a browser cache clear.
 *
 * The collector is self-driving: it schedules the next run when it finishes,
 * so it keeps working without anybody asking for a page.
 */

import { getBlizzardAPIForRegion } from '@/lib/blizzard-api-helper';
import { summarizeAuctions } from '@/lib/auction-trim';
import { saveSnapshots, buildScope, type HistoryRow } from '@/lib/price-history-store';
import { FOREVER_DEFAULT_HOUSE_ID } from '@/config/editions';
import type { ItemMarketSummary } from '@/lib/auction-trim';

/** How often the collector polls Blizzard. */
const COLLECT_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Delay before retrying after a failed run.
 *
 * Short enough that a transient network blip does not cost a full interval,
 * long enough that a persistent failure does not turn into a hot loop.
 */
const RETRY_DELAY_MS = 60 * 1000;

/** How long to wait before the first run after the process starts. */
const STARTUP_DELAY_MS = 15 * 1000;

/**
 * The realm the collector polls.
 *
 * The realm's auction house covers the gear that is realm-specific, while
 * the region-wide commodities house covers the trade goods that never show
 * up in a realm at all. Between them they cover every item the app can
 * chart.
 */
const DEFAULT_REALM_ID = 11;

/** Region the collector polls. */
const DEFAULT_REGION = 'us';

export interface CollectorConfig {
  region: string;
  realmId: number;
  /** Forever auction house to poll (110-125). */
  foreverHouseId: number;
  intervalMs: number;
}

export interface CollectorState {
  running: boolean;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  lastItemCount: number;
  totalRuns: number;
  failedRuns: number;
}

/**
 * The state lives on `globalThis`.
 *
 * `instrumentation.ts` and the route handlers are bundled separately by
 * Next.js, so a module-level variable in this file would be a *different*
 * variable in each bundle — the health endpoint would always report the
 * collector as never having run. A global survives the bundle boundary.
 */
const GLOBAL_KEY = Symbol.for('wow-market.history-collector-state');

interface GlobalWithCollector {
  [GLOBAL_KEY]?: CollectorState;
}

function getGlobalState(): CollectorState {
  const container = globalThis as GlobalWithCollector;
  if (!container[GLOBAL_KEY]) {
    container[GLOBAL_KEY] = {
      running: false,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: null,
      lastItemCount: 0,
      totalRuns: 0,
      failedRuns: 0,
    };
  }
  return container[GLOBAL_KEY];
}

const state: CollectorState = getGlobalState();

/**
 * Whether the collector has been started in this process.
 *
 * Also on the global, for the same bundling reason as the state above.
 */
const STARTED_KEY = Symbol.for('wow-market.history-collector-started');
interface GlobalWithStarted {
  [STARTED_KEY]?: boolean;
}

function hasStarted(): boolean {
  return Boolean((globalThis as GlobalWithStarted)[STARTED_KEY]);
}

function markStarted(): void {
  (globalThis as GlobalWithStarted)[STARTED_KEY] = true;
}

function clearStarted(): void {
  (globalThis as GlobalWithStarted)[STARTED_KEY] = false;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let runInFlight = false;

function resolveConfig(): CollectorConfig {
  const region = (process.env.WOW_MARKET_HISTORY_REGION || DEFAULT_REGION).toLowerCase();
  const realmId = parseInt(process.env.WOW_MARKET_HISTORY_REALM_ID || '', 10);
  const foreverHouseId = parseInt(process.env.WOW_MARKET_HISTORY_FOREVER_HOUSE_ID || '', 10);
  const interval = parseInt(process.env.WOW_MARKET_HISTORY_INTERVAL_MS || '', 10);

  return {
    region: region || DEFAULT_REGION,
    realmId: Number.isFinite(realmId) && realmId > 0 ? realmId : DEFAULT_REALM_ID,
    foreverHouseId:
      Number.isFinite(foreverHouseId) && foreverHouseId > 0
        ? foreverHouseId
        : FOREVER_DEFAULT_HOUSE_ID,
    intervalMs: Number.isFinite(interval) && interval > 0 ? interval : COLLECT_INTERVAL_MS,
  };
}

/**
 * Converts the per-item summaries into history rows.
 *
 * The summaries already carry the aggregate prices the chart needs, so the
 * row is a straight projection — no re-aggregation of raw listings.
 */
export function summariesToRows(
  summaries: ItemMarketSummary[],
  scope: string,
  timestamp: number
): HistoryRow[] {
  const rows: HistoryRow[] = [];

  for (const summary of summaries) {
    if (!summary?.id) continue;
    // A summary without a price carries no information for the chart.
    if (!(summary.marketPrice > 0) && !(summary.minPrice > 0)) continue;

    const marketPrice = summary.marketPrice > 0 ? summary.marketPrice : summary.minPrice;

    rows.push({
      itemId: summary.id,
      scope,
      timestamp,
      minBuyout: summary.minPrice,
      maxBuyout: summary.maxPrice,
      avgPrice: summary.avgPrice,
      medianPrice: summary.medianPrice,
      marketPrice,
      totalListings: summary.totalListings,
      totalQuantity: summary.totalQuantity,
      uniqueSellers: 0,
      priceStdDev: 0,
      listings: [],
    });
  }

  return rows;
}

/**
 * Runs one collection pass.
 *
 * Both sources are collected and stored under *separate scopes*:
 *
 *   - `us:realm:11` — the realm's auction house. Realm-specific gear, and
 *     the only series that is meaningful per realm.
 *   - `us:commodities` — the region-wide trade goods house. These prices are
 *     the same for every realm in the region, so storing them once per realm
 *     would have been redundant *and* wrong: a visitor on another realm
 *     would see an empty chart for every trade good.
 *
 * Keeping them apart also means a price from one market can never be
 * silently drawn as a price from another.
 */
export async function runCollection(): Promise<number> {
  const config = resolveConfig();
  const api = getBlizzardAPIForRegion(config.region);
  const timestamp = Date.now();

  let realmRows: HistoryRow[] = [];
  let commodityRows: HistoryRow[] = [];
  let foreverRows: HistoryRow[] = [];

  // 1. The realm's auction house.
  try {
    const raw = await api.getAuctions(config.realmId);
    const summaries = summarizeAuctions(raw?.auctions, 'realm', config.region);
    realmRows = summariesToRows(
      summaries,
      buildScope(config.region, 'realm', config.realmId),
      timestamp
    );
  } catch (error) {
    console.error('[history] realm auction collection failed:', errorMessage(error));
  }

  // 2. The region-wide commodities house.
  try {
    const raw = await api.getCommodities();
    const summaries = summarizeAuctions(raw?.auctions, 'commodities', config.region);
    commodityRows = summariesToRows(
      summaries,
      buildScope(config.region, 'commodities'),
      timestamp
    );
  } catch (error) {
    console.error('[history] commodities collection failed:', errorMessage(error));
  }

  // 3. One WoW Forever auction house (both halves), under its own scope so
  //    Forever history can never be merged into a retail series.
  try {
    const foreverApi = getBlizzardAPIForRegion(config.region, 'forever');
    const [houseRaw, commoditiesRaw] = await Promise.all([
      foreverApi.getForeverAuctions(config.foreverHouseId).catch(() => ({ auctions: [] })),
      foreverApi.getForeverCommodities(config.foreverHouseId).catch(() => ({ auctions: [] })),
    ]);
    const nonStackable = summarizeAuctions(houseRaw?.auctions, 'realm', config.region, 'forever');
    const stackable = summarizeAuctions(commoditiesRaw?.auctions, 'commodities', config.region, 'forever');
    const byId = new Map<number, ItemMarketSummary>();
    for (const summary of [...stackable, ...nonStackable]) {
      const existing = byId.get(summary.id);
      if (!existing || summary.marketPrice < existing.marketPrice) {
        byId.set(summary.id, summary);
      }
    }
    foreverRows = summariesToRows(
      [...byId.values()],
      buildScope(config.region, 'forever', config.foreverHouseId),
      timestamp
    );
  } catch (error) {
    console.error('[history] Forever auction collection failed:', errorMessage(error));
  }

  if (realmRows.length === 0 && commodityRows.length === 0 && foreverRows.length === 0) {
    throw new Error('no market data was returned by either source');
  }

  const written = await saveSnapshots([...realmRows, ...commodityRows, ...foreverRows]);
  return written;
}

/**
 * Starts the collector.
 *
 * Safe to call repeatedly: the second call is a no-op. The timer is
 * unref'd so it never keeps the process alive on its own.
 */
export function startHistoryCollector(): void {
  if (hasStarted()) return;
  markStarted();

  const config = resolveConfig();
  console.log(
    `[history] collector starting (region=${config.region}, realm=${config.realmId}, every ${Math.round(config.intervalMs / 60000)}m)`
  );

  const schedule = (delay: number) => {
    timer = setTimeout(() => {
      void tick();
    }, delay);

    if (typeof timer === 'object' && 'unref' in timer) {
      (timer as unknown as { unref: () => void }).unref();
    }
  };

  const tick = async () => {
    // A slow run must not overlap with the next one.
    if (runInFlight) {
      schedule(config.intervalMs);
      return;
    }

    runInFlight = true;
    state.running = true;
    state.lastRunAt = Date.now();
    state.totalRuns++;

    try {
      const written = await runCollection();
      state.lastSuccessAt = Date.now();
      state.lastError = null;
      state.lastItemCount = written;
      console.log(`[history] collected ${written} item snapshots`);
    } catch (error) {
      state.failedRuns++;
      state.lastError = errorMessage(error);
      console.error('[history] collection failed:', state.lastError);
      schedule(RETRY_DELAY_MS);
      return;
    } finally {
      state.running = false;
      runInFlight = false;
    }

    schedule(config.intervalMs);
  };

  schedule(STARTUP_DELAY_MS);
}

/** Stops the collector. */
export function stopHistoryCollector(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  clearStarted();
}

/** The current collector state, for the health endpoint. */
export function getCollectorState(): CollectorState {
  return { ...state };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
