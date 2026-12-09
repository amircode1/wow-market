/**
 * Server-side price history store.
 *
 * The auction house is polled from the client today, so the price history
 * only ever existed in whichever browser happened to have the tab open. That
 * has three problems:
 *
 *   1. It is not shared — a second visitor sees an empty chart.
 *   2. It is lost when the user clears IndexedDB.
 *   3. It only covers the realm the client was looking at, so the history
 *      for the other ~29,000 listed items does not exist at all.
 *
 * This store keeps the snapshots on the server instead, so the history
 * accrues for *every* item the collector has seen, and every visitor reads
 * the same series.
 *
 * **Storage:** `node:sqlite` (Node 22.5+). It is dependency-free, but it
 * does not exist on Node 20 — hence the dynamic import and the graceful
 * degradation: on an older runtime every function here is a no-op and the
 * app simply has no server-side history.
 *
 * **Deployment caveat:** this writes to the local filesystem, which is only
 * durable on a long-lived Node host. On serverless the database is ephemeral
 * and every operation degrades to a no-op — the app still works, it just has
 * no server-side history. Nothing here may throw; callers treat a failed
 * history read as "no history yet".
 */

import { promises as fs } from 'fs';
import path from 'path';
import type { PriceSnapshot } from '@/types';

/** Snapshots older than this are pruned. */
const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

/** How often the pruning sweep runs. */
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Rows per `INSERT` batch.
 *
 * SQLite's default limit is 999 bound parameters per statement; each row
 * binds 12 columns, so 200 rows stay well under it.
 */
const INSERT_BATCH = 200;

/**
 * A snapshot as it is stored.
 *
 * It differs from the client's `PriceSnapshot` in one place: the series it
 * belongs to. The client keys its history by realm id, but the server needs
 * the full scope (region + source + realm) so that prices from different
 * markets are never mixed.
 */
export interface HistoryRow extends Omit<PriceSnapshot, 'id' | 'realmId'> {
  scope: string;
}

export interface HistoryQuery {
  itemId: number;
  /**
   * The scope the snapshot belongs to.
   *
   * Prices are not comparable across regions (a Copper Ore in the EU market
   * is a different item with a different price), and a realm's gear is not
   * comparable with the region-wide commodities house. So the scope is part
   * of the key: `us:commodities` and `us:realm:11` are separate series.
   */
  scope: string;
  /** Maximum number of snapshots to return. */
  limit?: number;
  /** Only return snapshots at or after this timestamp. */
  since?: number;
}

export interface HistoryStats {
  /** Distinct items that have at least one snapshot. */
  itemCount: number;
  /** Total number of snapshots stored. */
  snapshotCount: number;
  /** Oldest snapshot timestamp, or null when the store is empty. */
  oldestTimestamp: number | null;
  /** Newest snapshot timestamp, or null when the store is empty. */
  newestTimestamp: number | null;
  /** The scopes the store has data for. */
  scopes: string[];
}

/**
 * The subset of the `node:sqlite` API this store uses.
 *
 * Declared locally rather than pulled from `@types/node`, because the
 * project pins `@types/node` at v20 and the SQLite typings only exist from
 * v22 onwards.
 */
interface SqliteStatement {
  run(...params: unknown[]): { changes: number | bigint };
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDatabase;
}

let db: SqliteDatabase | null = null;
let dbUnavailable = false;
let dbLoading: Promise<SqliteDatabase | null> | null = null;
let dbUnavailableReason: string | null = null;
let pruneTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Loads the SQLite built-in from `lib/sqlite-loader.cjs`.
 *
 * The loader is a plain `.cjs` file outside the bundle graph (see the
 * comment in `getDatabase`), so it is read from disk and executed at
 * runtime. The source tree ships with the deployment (Netlify runs
 * from the project root), so `lib/sqlite-loader.cjs` is present in
 * production too; the `.next/server` candidate covers
 * traced/standalone outputs where the file was copied next to the
 * server chunks. Returns null when the built-in is unavailable.
 */
async function loadSqliteModule(): Promise<SqliteModule | null> {
  const candidates = [
    path.join(process.cwd(), 'lib', 'sqlite-loader.cjs'),
    path.join(process.cwd(), '.next', 'server', 'sqlite-loader.cjs'),
  ];

  // The loader file is read from disk and executed with `Function`
  // under a CommonJS wrapper, in Node's real module realm. Every
  // in-bundle way of reaching the built-ins is broken by Webpack: a
  // dynamic `import()` of an absolute path becomes a context module
  // that cannot reach files outside the bundle, `import('module')`
  // returns a stub (`createRequire` is not a function), `eval('import')`
  // fails in the CJS output, and there is no `globalThis.require`.
  // But `fs`/`path` survive bundling, and a `Function`-constructed
  // factory is opaque to static analysis — the loader runs unbundled
  // with a genuine `require` (from the `module` built-in, fetched
  // through the bundle's own external require for plain specifiers)
  // and loads the SQLite built-in itself.
  interface LoaderExports {
    sqlite?: SqliteModule | null;
    createRequire?: (base: string) => (specifier: string) => unknown;
  }

  for (const candidate of candidates) {
    try {
      const code = await fs.readFile(candidate, 'utf8');

      // The bundle's external require for plain built-in specifiers is
      // genuine (Webpack leaves `module`/`vm` as externals); only the
      // `node:` scheme and ESM `import()` are broken. Fetch the real
      // `createRequire` through it.
      const moduleNamespace = (await import('module')) as unknown as {
        createRequire?: (base: string) => (specifier: string) => unknown;
        default?: { createRequire?: (base: string) => (specifier: string) => unknown };
      };
      // Webpack's CJS interop wraps built-ins as `{ default: <module> }`,
      // so `createRequire` lives on `default`, not on the namespace.
      const createRequireFn =
        moduleNamespace.createRequire ?? moduleNamespace.default?.createRequire;
      let realRequire: ((specifier: string) => unknown) | null = null;
      if (typeof createRequireFn === 'function') {
        realRequire = createRequireFn(candidate);
      }
      if (!realRequire) {
        // Fallback: the bundle's own `require` (CJS output) resolves
        // plain built-ins. `module.require` is the same function.
        const req = (globalThis as { require?: (s: string) => unknown }).require;
        if (typeof req === 'function') realRequire = req;
      }
      if (!realRequire) continue;

      const moduleObject: { exports: Record<string, unknown> } = { exports: {} };
      const factory = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        '__dirname',
        code
      ) as (
        exports: Record<string, unknown>,
        require: (specifier: string) => unknown,
        module: { exports: Record<string, unknown> },
        filename: string,
        dirname: string
      ) => void;
      factory(moduleObject.exports, realRequire, moduleObject, candidate, path.dirname(candidate));
      const result = moduleObject.exports as LoaderExports;
      if (result.sqlite?.DatabaseSync) return result.sqlite;
      if (result.createRequire) {
        const loaded = result.createRequire(candidate)(['node', 'sqlite'].join(':')) as SqliteModule;
        if (loaded?.DatabaseSync) return loaded;
      }
    } catch {
      // Try the next candidate location.
    }
  }
  return null;
}

/**
 * Resolves the database path, creating the directory first.
 *
 * The `mkdir` has to be awaited: `DatabaseSync` opens the file
 * synchronously the moment it is constructed, so a fire-and-forget
 * `mkdir` would race it and fail with SQLITE_CANTOPEN on a cold start.
 */
async function resolveDatabasePath(): Promise<string | null> {
  try {
    // `data/` is the durable home: it survives `next build` (which wipes
    // `.next/cache`) and can be committed/mounted on a long-lived host.
    // `WOW_MARKET_CACHE_DIR` still wins when set (e.g. a mounted volume).
    const dir =
      process.env.WOW_MARKET_CACHE_DIR ||
      path.join(process.cwd(), 'data', 'price-history');
    await fs.mkdir(dir, { recursive: true });
    return path.join(dir, 'history.db');
  } catch {
    return null;
  }
}

/**
 * Opens the database, creating the schema on first use.
 *
 * Returns null when the platform cannot host it (no `node:sqlite`, no
 * writable filesystem), which is the signal for every caller to degrade
 * quietly rather than fail.
 */
async function getDatabase(): Promise<SqliteDatabase | null> {
  if (db) return db;
  if (dbUnavailable) return null;
  if (dbLoading) return dbLoading;

  dbLoading = (async () => {
    try {
      const file = await resolveDatabasePath();
      if (!file) {
        dbUnavailable = true;
        dbUnavailableReason = 'the cache directory could not be created';
        return null;
      }

      // The SQLite built-in only exists on Node 22.5+. It is loaded from
      // `lib/sqlite-loader.cjs`, a plain file that is never bundled:
      // Netlify's Webpack build cannot resolve the `node:` scheme
      // ("UnhandledSchemeError: Reading from "node:sqlite" is not handled
      // by plugins"), its bundling plugin ignores
      // `serverExternalPackages`, Webpack stubs the `module` built-in
      // inside the bundle (breaking in-bundle `createRequire`), and a
      // dynamic `import()` of an absolute path is rewritten into a
      // context module that cannot reach files outside the bundle. The
      // loader file sits outside the bundle graph and is executed with
      // `vm` under Node's real module system, where `createRequire`
      // works. A missing module yields null and the store reports
      // "unavailable", so older runtimes keep working.
      const sqlite = await loadSqliteModule();
      if (!sqlite?.DatabaseSync) {
        dbUnavailable = true;
        dbUnavailableReason = 'node:sqlite is not available in this Node runtime';
        return null;
      }

      const database = new sqlite.DatabaseSync(file);

      // WAL lets the collector write while chart requests read.
      database.exec('PRAGMA journal_mode = WAL;');
      database.exec('PRAGMA synchronous = NORMAL;');

      // The schema is versioned through `user_version`, because the table
      // layout has changed once already: the first version keyed the series
      // by realm id, which cannot tell a realm's gear apart from the
      // region-wide commodities house. Migrating in place keeps the history
      // that was already collected instead of throwing it away.
      const versionRow = database
        .prepare('PRAGMA user_version')
        .get() as { user_version?: number } | undefined;
      const version = Number(versionRow?.user_version ?? 0);

      if (version === 0) {
        // Either a fresh database, or the original realm-keyed layout.
        const columns = database
          .prepare("PRAGMA table_info(snapshots)")
          .all() as Array<{ name: string }>;
        const exists = columns.length > 0;
        const hasScope = columns.some((column) => column.name === 'scope');

        if (exists && !hasScope) {
          // v0 -> v1: the realm id becomes a scope string. The old rows were
          // realm-keyed, so they map to `<region>:realm:<realmId>`. The region
          // is not known from the row itself, so the default region is used.
          database.exec('ALTER TABLE snapshots RENAME TO snapshots_v0;');
          database.exec(`
            CREATE TABLE snapshots (
              item_id        INTEGER NOT NULL,
              scope          TEXT NOT NULL,
              timestamp      INTEGER NOT NULL,
              min_buyout     REAL NOT NULL,
              max_buyout     REAL NOT NULL,
              avg_price      REAL NOT NULL,
              median_price   REAL NOT NULL,
              market_price   REAL NOT NULL,
              total_listings INTEGER NOT NULL,
              total_quantity INTEGER NOT NULL,
              unique_sellers INTEGER NOT NULL DEFAULT 0,
              price_std_dev  REAL NOT NULL DEFAULT 0,
              PRIMARY KEY (item_id, scope, timestamp)
            );
          `);
          database.exec(`
            INSERT INTO snapshots (
              item_id, scope, timestamp, min_buyout, max_buyout, avg_price,
              median_price, market_price, total_listings, total_quantity,
              unique_sellers, price_std_dev
            )
            SELECT item_id,
                   'us:realm:' || realm_id,
                   timestamp, min_buyout, max_buyout, avg_price,
                   median_price, market_price, total_listings, total_quantity,
                   unique_sellers, price_std_dev
            FROM snapshots_v0;
          `);
          database.exec('DROP TABLE snapshots_v0;');
        }
      }

      database.exec(`
        CREATE TABLE IF NOT EXISTS snapshots (
          item_id        INTEGER NOT NULL,
          scope          TEXT NOT NULL,
          timestamp      INTEGER NOT NULL,
          min_buyout     REAL NOT NULL,
          max_buyout     REAL NOT NULL,
          avg_price      REAL NOT NULL,
          median_price   REAL NOT NULL,
          market_price   REAL NOT NULL,
          total_listings INTEGER NOT NULL,
          total_quantity INTEGER NOT NULL,
          unique_sellers INTEGER NOT NULL DEFAULT 0,
          price_std_dev  REAL NOT NULL DEFAULT 0,
          PRIMARY KEY (item_id, scope, timestamp)
        );
      `);

      // The chart query filters on (item_id, scope) and orders by time.
      database.exec(
        'CREATE INDEX IF NOT EXISTS idx_snapshots_item_scope_time ON snapshots (item_id, scope, timestamp);'
      );
      // The collector prunes by age and the stats query counts distinct items.
      database.exec('CREATE INDEX IF NOT EXISTS idx_snapshots_time ON snapshots (timestamp);');
      // Latest-snapshot lookups filter by scope first, then item.
      database.exec(
        'CREATE INDEX IF NOT EXISTS idx_snapshots_scope_item_time ON snapshots (scope, item_id, timestamp);'
      );

      // Mark the schema as current so the migration above is skipped next time.
      database.exec('PRAGMA user_version = 1;');

      db = database;
      schedulePrune();
      return database;
    } catch (error) {
      // A corrupt or unwritable database must never break the app; it just
      // means there is no server-side history.
      dbUnavailable = true;
      dbUnavailableReason = error instanceof Error ? error.message : String(error);
      console.warn('[history] price history store unavailable:', dbUnavailableReason);
      return null;
    } finally {
      dbLoading = null;
    }
  })();

  return dbLoading;
}

/**
 * Removes snapshots older than the retention window.
 *
 * Runs on a timer rather than on every write: pruning is O(n) over the
 * whole table, and doing it inline would put a multi-second stall in front
 * of every chart request.
 */
function schedulePrune(): void {
  if (pruneTimer) return;

  pruneTimer = setTimeout(() => {
    pruneTimer = null;
    void pruneOldSnapshots();
    schedulePrune();
  }, PRUNE_INTERVAL_MS);

  if (typeof pruneTimer === 'object' && 'unref' in pruneTimer) {
    (pruneTimer as unknown as { unref: () => void }).unref();
  }
}

/** Deletes snapshots past the retention window. Returns the number removed. */
export async function pruneOldSnapshots(): Promise<number> {
  const database = await getDatabase();
  if (!database) return 0;

  try {
    const cutoff = Date.now() - RETENTION_MS;
    const result = database
      .prepare('DELETE FROM snapshots WHERE timestamp < ?')
      .run(cutoff);
    const removed = Number(result.changes ?? 0);
    // Reclaim the freed pages so a long-lived database does not grow
    // without bound after a prune. Cheap enough at prune cadence (6h).
    if (removed > 0) {
      try {
        database.exec('VACUUM;');
      } catch {
        // VACUUM can fail while a reader holds the database; the next
        // prune will retry. Never let it break the sweep.
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/**
 * Writes snapshots, replacing any existing row with the same
 * (item, realm, timestamp) key.
 *
 * The key makes the write idempotent: re-running a collection for a
 * timestamp that was already stored overwrites it rather than creating a
 * duplicate point on the chart.
 */
export async function saveSnapshots(snapshots: HistoryRow[]): Promise<number> {
  if (snapshots.length === 0) return 0;

  const database = await getDatabase();
  if (!database) return 0;

  try {
    const statement = database.prepare(`
      INSERT INTO snapshots (
        item_id, scope, timestamp, min_buyout, max_buyout, avg_price,
        median_price, market_price, total_listings, total_quantity,
        unique_sellers, price_std_dev
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (item_id, scope, timestamp) DO UPDATE SET
        min_buyout = excluded.min_buyout,
        max_buyout = excluded.max_buyout,
        avg_price = excluded.avg_price,
        median_price = excluded.median_price,
        market_price = excluded.market_price,
        total_listings = excluded.total_listings,
        total_quantity = excluded.total_quantity,
        unique_sellers = excluded.unique_sellers,
        price_std_dev = excluded.price_std_dev
    `);

    let written = 0;
    database.exec('BEGIN');
    try {
      for (let index = 0; index < snapshots.length; index += INSERT_BATCH) {
        const batch = snapshots.slice(index, index + INSERT_BATCH);
        for (const snapshot of batch) {
          statement.run(
            snapshot.itemId,
            snapshot.scope,
            snapshot.timestamp,
            snapshot.minBuyout ?? 0,
            snapshot.maxBuyout ?? 0,
            snapshot.avgPrice ?? 0,
            snapshot.medianPrice ?? 0,
            snapshot.marketPrice ?? 0,
            snapshot.totalListings ?? 0,
            snapshot.totalQuantity ?? 0,
            snapshot.uniqueSellers ?? 0,
            snapshot.priceStdDev ?? 0
          );
          written++;
        }
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }

    return written;
  } catch (error) {
    // A write failure has to be visible: the collector would otherwise keep
    // reporting "collected N snapshots" while nothing was stored.
    console.error('[history] failed to write snapshots:', error);
    return 0;
  }
}

/** Reads the snapshots for one item, newest first. */
export async function getSnapshots(query: HistoryQuery): Promise<PriceSnapshot[]> {
  const database = await getDatabase();
  if (!database) return [];

  try {
    const conditions = ['item_id = ?', 'scope = ?'];
    const params: Array<number | string> = [query.itemId, query.scope];

    if (typeof query.since === 'number') {
      conditions.push('timestamp >= ?');
      params.push(query.since);
    }

    const limit = Math.max(1, Math.min(query.limit ?? 1000, 5000));
    const sql = `
      SELECT * FROM snapshots
      WHERE ${conditions.join(' AND ')}
      ORDER BY timestamp DESC
      LIMIT ?
    `;
    params.push(limit);

    const rows = database.prepare(sql).all(...params) as Array<Record<string, number | string>>;

    return rows.map(toSnapshot);
  } catch {
    return [];
  }
}

/**
 * Reads the newest snapshot for many items at once.
 *
 * The dashboard and the item list both want a sparkline per row, which would
 * otherwise mean one query per row. This fetches them in a single pass.
 */
export async function getLatestSnapshots(
  itemIds: number[],
  scope: string
): Promise<Map<number, PriceSnapshot>> {
  const result = new Map<number, PriceSnapshot>();
  if (itemIds.length === 0) return result;

  const database = await getDatabase();
  if (!database) return result;

  try {
    // SQLite has a limit on the number of bound parameters; chunk the ids.
    const CHUNK = 400;
    for (let index = 0; index < itemIds.length; index += CHUNK) {
      const chunk = itemIds.slice(index, index + CHUNK);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = database
        .prepare(
          `SELECT * FROM snapshots
           WHERE scope = ? AND item_id IN (${placeholders})
           ORDER BY timestamp DESC`
        )
        .all(scope, ...chunk) as Array<Record<string, number | string>>;

      // The rows come back newest-first, so the first hit per item wins.
      for (const row of rows) {
        const itemId = Number(row.item_id);
        if (!result.has(itemId)) result.set(itemId, toSnapshot(row));
      }
    }
  } catch {
    return result;
  }

  return result;
}

/** Aggregate statistics about the store, for the admin/health view. */
export async function getHistoryStats(): Promise<HistoryStats> {
  const empty: HistoryStats = {
    itemCount: 0,
    snapshotCount: 0,
    oldestTimestamp: null,
    newestTimestamp: null,
    scopes: [],
  };

  const database = await getDatabase();
  if (!database) return empty;

  try {
    const totals = database
      .prepare(
        `SELECT COUNT(*) AS snapshot_count,
                COUNT(DISTINCT item_id) AS item_count,
                MIN(timestamp) AS oldest,
                MAX(timestamp) AS newest
         FROM snapshots`
      )
      .get() as Record<string, number | null> | undefined;

    const scopeRows = database
      .prepare('SELECT DISTINCT scope FROM snapshots ORDER BY scope')
      .all() as Array<{ scope: string }>;

    return {
      itemCount: Number(totals?.item_count ?? 0),
      snapshotCount: Number(totals?.snapshot_count ?? 0),
      oldestTimestamp: totals?.oldest ?? null,
      newestTimestamp: totals?.newest ?? null,
      scopes: scopeRows.map((row) => String(row.scope)),
    };
  } catch {
    return empty;
  }
}

/**
 * True when the store is usable on this platform.
 *
 * The reason is returned too, because "the history is empty" and "the
 * history store could not be opened" are very different problems and the
 * health endpoint should be able to tell them apart.
 */
export async function getHistoryStoreStatus(): Promise<{
  available: boolean;
  reason: string | null;
}> {
  const database = await getDatabase();
  return {
    available: database !== null,
    reason: database !== null ? null : dbUnavailableReason,
  };
}

/** Closes the database. Used by tests and by the shutdown hook. */
export async function closeHistoryStore(): Promise<void> {
  if (pruneTimer) {
    clearTimeout(pruneTimer);
    pruneTimer = null;
  }
  if (db) {
    try {
      db.close();
    } catch {
      // Already closed.
    }
    db = null;
  }
}

function toSnapshot(row: Record<string, number | string>): PriceSnapshot {
  const itemId = Number(row.item_id);
  const scope = String(row.scope);
  return {
    id: `${itemId}-${scope}-${row.timestamp}`,
    itemId,
    // The scope is kept in the realm id for the client, which already keys
    // its local history by realm. The scope string is the canonical key on
    // the server; the realm id is what the existing snapshot shape carries.
    realmId: realmIdFromScope(scope),
    timestamp: Number(row.timestamp),
    minBuyout: Number(row.min_buyout),
    maxBuyout: Number(row.max_buyout),
    avgPrice: Number(row.avg_price),
    medianPrice: Number(row.median_price),
    marketPrice: Number(row.market_price),
    totalListings: Number(row.total_listings),
    totalQuantity: Number(row.total_quantity),
    uniqueSellers: Number(row.unique_sellers ?? 0),
    priceStdDev: Number(row.price_std_dev ?? 0),
    listings: [],
  };
}

/**
 * Builds the scope key for a series.
 *
 * `us:commodities` — the region-wide trade goods house.
 * `us:realm:11`   — one realm's auction house.
 * `us:forever:110` — one WoW Forever auction house.
 */
export function buildScope(
  region: string,
  source: 'realm' | 'commodities' | 'forever',
  realmId?: number
): string {
  if (source === 'forever') {
    return `${region}:forever:${realmId ?? 110}`;
  }
  return source === 'realm' && realmId
    ? `${region}:realm:${realmId}`
    : `${region}:commodities`;
}

/**
 * Extracts the realm id from a scope key.
 *
 * The client-side history is keyed by realm id, so the realm id has to
 * survive the round trip. A scope without a realm (the commodities house)
 * maps to 0, which is the same "no realm" value the client already uses.
 */
export function realmIdFromScope(scope: string): number {
  const match = /:realm:(\d+)$/.exec(scope);
  return match ? parseInt(match[1], 10) : 0;
}
