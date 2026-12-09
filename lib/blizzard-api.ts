import axios, { AxiosInstance } from 'axios';
import { getBlizzardConfig } from '@/config/blizzard';
import {
  FOREVER_DEFAULT_RULESET_ID,
  dynamicNamespace,
  itemNamespacesFor,
  normalizeEdition,
  staticNamespace,
  type GameEdition,
} from '@/config/editions';
import type {
  ConnectedRealm,
  Auction,
  AuctionHouse,
  Item,
  ItemMedia,
  Recipe,
  SearchResponse,
  Realm,
  WowTokenPrice
} from '@/types';

/** How long an item-name search stays memoised inside the API client. */
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

/** Upper bound on memoised search entries so long-lived instances don't grow forever. */
const SEARCH_CACHE_MAX_ENTRIES = 200;

/** Auction/commodity/token data: matches Blizzard's own refresh cadence. */
const AUCTION_CACHE_TTL_MS = 5 * 60 * 1000;
/** Item icons never change for a given id. */
const MEDIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** The connected-realm index changes rarely. */
const INDEX_CACHE_TTL_MS = 60 * 60 * 1000;
/** Static item/realm metadata. */
const STATIC_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** Upper bound on cached GET responses. */
const RESPONSE_CACHE_MAX_ENTRIES = 300;

/**
 * The upstream request budget, in requests per second.
 *
 * Blizzard allows 100 requests/second per account, and answering with a 429
 * costs the whole crawl: the hydration pass runs at a concurrency of 40, so
 * without a limiter it blows straight through the budget and starts getting
 * rejected. The limiter keeps the crawl just under the ceiling.
 */
const REQUESTS_PER_SECOND = 90;

/** How long a 429 is honoured before the request is retried. */
const RATE_LIMIT_BACKOFF_MS = 2000;

/**
 * A sliding-window rate limiter.
 *
 * The window is one second, so a burst of 40 concurrent requests is spread
 * across it rather than fired at once.
 */
class RateLimiter {
  private timestamps: number[] = [];

  /** Waits until another request is allowed through. */
  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      // Drop the timestamps that have aged out of the window.
      this.timestamps = this.timestamps.filter((time) => now - time < 1000);

      if (this.timestamps.length < REQUESTS_PER_SECOND) {
        this.timestamps.push(now);
        return;
      }

      // The oldest request in the window decides how long to wait.
      const waitMs = 1000 - (now - this.timestamps[0]) + 5;
      await new Promise((resolve) => setTimeout(resolve, Math.max(waitMs, 10)));
    }
  }
}

/** The limiter is shared by every region client, because the budget is per account. */
const globalRateLimiter = new RateLimiter();

class BlizzardAPIClient {
  private region: string;
  private edition: GameEdition;
  private accessToken: string;
  private axiosInstance: AxiosInstance;
  private oauthUrl: string;
  private clientId: string;
  private clientSecret: string;
  private tokenExpiresAt: number | null = null;
  private tokenPromise: Promise<string> | null = null;
  private baseUrl: string;
  private searchCache = new Map<string, { value: SearchResponse<Item>; expires: number }>();
  private responseCache = new Map<string, { value: unknown; expires: number }>();
  /** In-flight GETs, so duplicate concurrent requests share one upstream call. */
  private inFlight = new Map<string, Promise<unknown>>();
  /**
   * The version-pinned Forever static namespace, discovered from a response
   * `self` href. Plain `static-forever-{region}` returned 403 in pre-launch
   * probes while the versioned form worked, so the versioned namespace is
   * preferred when it has been discovered.
   */
  private foreverStaticNamespace: string | null = null;

  constructor(regionOverride?: string, editionOverride?: GameEdition) {
    const config = getBlizzardConfig(regionOverride as any);
    this.region = config.region;
    this.edition = normalizeEdition(editionOverride);
    this.baseUrl = config.baseUrl;
    this.accessToken = config.accessToken;
    this.oauthUrl = config.oauthUrl;
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    
    this.axiosInstance = axios.create({
      // The old 10s timeout was far too aggressive: Blizzard's dynamic auction
      // endpoints were measured taking 10-37s, so requests were aborting and the
      // routes were returning 500/502 for data that would have arrived seconds
      // later. In-process caching now absorbs the repeat cost, so a generous
      // timeout costs nothing on a hit and avoids spurious failures on a miss.
      timeout: 60000,
      baseURL: this.baseUrl,
    });
  }

  // Method to update region dynamically
  setRegion(region: string) {
    const config = getBlizzardConfig(region as any);
    this.region = config.region;
    this.baseUrl = config.baseUrl;
    this.oauthUrl = config.oauthUrl;
    // Reset token when region changes
    this.tokenExpiresAt = null;
    this.accessToken = config.accessToken;
    // Update axios instance base URL
    this.axiosInstance.defaults.baseURL = this.baseUrl;
  }

  /** The edition this client talks to. */
  getEdition(): GameEdition {
    return this.edition;
  }

  /** The dynamic namespace for this client's edition + region. */
  private dynamicNs(): string {
    return dynamicNamespace(this.edition, this.region);
  }

  /** The static namespace for this client's edition + region. */
  private staticNs(): string {
    if (this.edition === 'forever' && this.foreverStaticNamespace) {
      return this.foreverStaticNamespace;
    }
    return staticNamespace(this.edition, this.region);
  }

  /**
   * Learns the version-pinned Forever static namespace from a response.
   *
   * Blizzard responses carry a `self` href containing the namespace that was
   * actually used (e.g. `static-1.60.1_70399-forever-tw`). Remembering it
   * means later item/media lookups use the namespace that is known to work
   * instead of guessing.
   */
  private learnForeverStaticNamespace(payload: unknown): void {
    if (this.edition !== 'forever' || this.foreverStaticNamespace) return;
    const href = (payload as { _links?: { self?: { href?: string } } })?._links?.self?.href;
    if (!href) return;
    const match = /namespace=([^&]+)/.exec(href);
    const ns = match?.[1];
    if (ns && ns.includes('-forever-')) {
      this.foreverStaticNamespace = decodeURIComponent(ns);
    }
  }

  private async fetchToken(): Promise<string> {
    // اگر در حال گرفتن توکن هستیم، همان promise را برگردان
    if (this.tokenPromise) return this.tokenPromise;

    if (!this.clientId || !this.clientSecret) {
      throw new Error('Blizzard client credentials (BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET) are required for automatic token refresh');
    }

    console.log('Fetching new Blizzard access token...');

    this.tokenPromise = axios
      .post(
        this.oauthUrl,
        new URLSearchParams({ grant_type: 'client_credentials' }),
        {
          auth: {
            username: this.clientId,
            password: this.clientSecret,
          },
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        }
      )
      .then((res) => {
        const token = res.data?.access_token as string;
        const expiresIn = res.data?.expires_in as number | undefined;
        
        if (!token) {
          throw new Error('Failed to obtain access token from Blizzard API');
        }

        // توکن را ذخیره کن و زمان انقضا را تنظیم کن (1 دقیقه زودتر refresh می‌کنیم)
        this.tokenExpiresAt = expiresIn ? Date.now() + expiresIn * 1000 - 60_000 : null;
        this.accessToken = token;
        
        console.log(`New access token obtained. Expires in ${expiresIn} seconds.`);
        return token;
      })
      .catch((error) => {
        console.error('Failed to fetch Blizzard access token:', error.message);
        throw new Error(`Failed to fetch access token: ${error.message}`);
      })
      .finally(() => {
        this.tokenPromise = null;
      });

    return this.tokenPromise;
  }

  private async ensureAccessToken() {
    const hasStaticToken = !!this.accessToken;
    const hasClientCreds = !!this.clientId && !!this.clientSecret;
    const isExpired = this.tokenExpiresAt !== null && Date.now() >= this.tokenExpiresAt;
    
    // اگر توکن نداریم یا منقضی شده و client credentials داریم، توکن جدید بگیر
    if ((!hasStaticToken || isExpired) && hasClientCreds) {
      await this.fetchToken();
    } else if (!hasStaticToken && !hasClientCreds) {
      throw new Error('Blizzard access token is missing and client credentials are not configured. Please set BLIZZARD_ACCESS_TOKEN or BLIZZARD_CLIENT_ID/BLIZZARD_CLIENT_SECRET.');
    }
  }

  private async withAuth<T>(fn: (token: string) => Promise<T>): Promise<T> {
    await this.ensureAccessToken();
    try {
      return await fn(this.accessToken);
    } catch (err: any) {
      const status = err?.response?.status;
      const hasClientCreds = !!this.clientId && !!this.clientSecret;
      
      // اگر 401 گرفتیم و client credentials داریم، توکن جدید بگیر و دوباره تلاش کن
      if (status === 401 && hasClientCreds) {
        console.log('Token expired or invalid, fetching new token...');
        // توکن قبلی را پاک کن تا توکن جدید بگیریم
        this.tokenExpiresAt = null;
        await this.fetchToken();
        return fn(this.accessToken);
      }
      throw err;
    }
  }

  /**
   * Performs a GET with two layers of protection against slow, redundant
   * upstream calls:
   *
   * 1. **In-flight de-duplication** — concurrent identical GETs share a single
   *    promise. The realm selector alone fires `/realms?region=us` and
   *    `?region=eu` on every page load, and several components request the same
   *    auctions payload at once; without this each one became its own 30s call.
   * 2. **A short response cache** — keyed by region + full URL, so a repeated
   *    request is served from memory instead of round-tripping to Blizzard,
   *    whose dynamic endpoints are slow (measured ~29s for a realm's auctions
   *    and ~31s for commodities, which is by far the dominant page-load cost).
   *
   * Failures are never cached, so a transient upstream error doesn't stick.
   */
  private async request<T>(endpoint: string, params: Record<string, any> = {}): Promise<T> {
    const key = `${this.edition}|${this.region}|${endpoint}|${JSON.stringify(params, Object.keys(params).sort())}`;

    const cached = this.responseCache.get(key);
    if (cached && cached.expires > Date.now()) {
      return cached.value as T;
    }

    const inFlight = this.inFlight.get(key);
    if (inFlight) {
      return inFlight as Promise<T>;
    }

    const promise = this.withAuth(async (token) => {
      // A 429 means the account blew through its request budget. Retrying
      // once after a short pause recovers the request; without the retry the
      // hydration crawl silently drops every item it was in the middle of.
      for (let attempt = 0; ; attempt++) {
        try {
          await globalRateLimiter.acquire();

          const response = await this.axiosInstance.get<T>(endpoint, {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            params: {
              locale: 'en_US',
              ...params,
            },
          });
  
          if (this.isCacheable(endpoint, params)) {
            if (this.responseCache.size >= RESPONSE_CACHE_MAX_ENTRIES) {
              // Map preserves insertion order, so the first key is the oldest.
              const oldest = this.responseCache.keys().next();
              if (!oldest.done) this.responseCache.delete(oldest.value);
            }
            this.responseCache.set(key, {
              value: response.data,
              expires: Date.now() + this.cacheTtlFor(endpoint, params),
            });
          }

          this.learnForeverStaticNamespace(response.data);

          return response.data;
      } catch (error: any) {
        const status = error?.response?.status;
        if (status === 429 && attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_BACKOFF_MS));
          continue;
        }

        // Log detailed error for debugging
        console.error('API Request Error:', {
          endpoint,
          params,
          status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          message: error.message,
        });
        throw error;
      }
      }
    }).finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, promise);
    return promise;
  }

  /**
   * Dynamic auction data changes on Blizzard's schedule, not per request, so
   * a short cache is safe. Search results are excluded — they already have
   * their own pool cache and index, and a stale one would mask new items.
   */
  private isCacheable(endpoint: string, params: Record<string, any>): boolean {
    if (endpoint.includes('/search/')) return false;
    // Auth/OAuth and any explicitly non-cacheable namespace.
    if (params.noCache) return false;
    return true;
  }

  private cacheTtlFor(endpoint: string, _params: Record<string, any>): number {
    if (endpoint.includes('/auctions') || endpoint.includes('/token')) {
      return AUCTION_CACHE_TTL_MS;
    }
    if (endpoint.includes('/media/')) {
      return MEDIA_CACHE_TTL_MS;
    }
    if (endpoint.includes('connected-realm/index')) {
      return INDEX_CACHE_TTL_MS;
    }
    // Item/static metadata: stable for days.
    return STATIC_CACHE_TTL_MS;
  }

  // Public API methods
  async getConnectedRealms() {
    return this.request<{ connected_realms: Array<{ href: string }> }>('/data/wow/connected-realm/index', {
      namespace: this.dynamicNs(),
    });
  }

  async getConnectedRealmDetails(realmId: number) {
    return this.request<ConnectedRealm>(`/data/wow/connected-realm/${realmId}`, {
      namespace: this.dynamicNs(),
    });
  }

  async getAuctions(connectedRealmId: number) {
    return this.request<AuctionHouse>(`/data/wow/connected-realm/${connectedRealmId}/auctions`, {
      namespace: this.dynamicNs(),
    });
  }

  // Region-wide commodities auction house (trade goods, etc.)
  async getCommodities() {
    // Typed as the full Auction shape even though commodities omit `id` and
    // `time_left`, so downstream summarization can treat both auction sources
    // uniformly. The summarizer only reads item.id / quantity / unit_price.
    return this.request<{ auctions: Auction[] }>(
      `/data/wow/auctions/commodities`,
      {
        namespace: this.dynamicNs(),
      }
    );
  }

  async getWowTokenPrice() {
    return this.request<WowTokenPrice>('/data/wow/token/index', {
      namespace: this.dynamicNs(),
    });
  }

  // --- WoW Forever -------------------------------------------------------
  //
  // Forever has no realms. The market is organised by ruleset (PvP, Normal,
  // RP, Hardcore, RP PvP) and 15 auction houses with fixed ids. The ruleset
  // id in the path does not filter the data — every ruleset lists the same
  // houses — so each house is fetched once per region with a fixed ruleset
  // id. The trailing slash on the index endpoint is required (404 without).

  /** The ruleset index for this region (`dynamic-forever-{region}`). */
  async getForeverRulesets() {
    return this.request<{ rulesets: Array<{ href: string }> }>('/data/wow/ruleset/index', {
      namespace: this.dynamicNs(),
    });
  }

  /** One ruleset by id, with its auction-house links. */
  async getForeverRuleset(rulesetId: number) {
    return this.request<Record<string, unknown>>(`/data/wow/ruleset/${rulesetId}`, {
      namespace: this.dynamicNs(),
    });
  }

  /**
   * Non-stackable listings for one Forever auction house.
   *
   * `GET /data/wow/ruleset/{id}/auctions/{houseId}` — note there is no
   * trailing slash here; only the index endpoint requires one.
   */
  async getForeverAuctions(houseId: number, rulesetId = FOREVER_DEFAULT_RULESET_ID) {
    return this.request<AuctionHouse>(
      `/data/wow/ruleset/${rulesetId}/auctions/${houseId}`,
      { namespace: this.dynamicNs() }
    );
  }

  /**
   * Stackable (commodity) listings for one Forever auction house.
   *
   * `GET /data/wow/ruleset/{id}/auctions/{houseId}/commodities` — unlike
   * Retail's region-wide commodities endpoint, Forever commodities are
   * per-house and the payload key is `auctions`, not `commodities`.
   */
  async getForeverCommodities(houseId: number, rulesetId = FOREVER_DEFAULT_RULESET_ID) {
    return this.request<{ auctions: Auction[] }>(
      `/data/wow/ruleset/${rulesetId}/auctions/${houseId}/commodities`,
      { namespace: this.dynamicNs() }
    );
  }

  /**
   * Searches items by name.
   *
   * `pageSize` defaults to 20 (Blizzard's max for this endpoint is larger but
   * larger pages cost more hydration calls on our side). Results are memoised
   * per region for a short window because the same query is typically issued
   * once per keystroke-debounce and again by the typeahead endpoint.
   */
  async searchItems(query: string, page: number = 1, pageSize: number = 20) {
    const key = `${this.region}|${query.toLowerCase()}|${page}|${pageSize}`;
    const cached = this.searchCache.get(key);
    if (cached && cached.expires > Date.now()) {
      return cached.value;
    }

    const params: Record<string, any> = {
      namespace: this.staticNs(),
      orderby: 'name',
      _page: String(page),
      _pageSize: String(pageSize),
    };

    // Blizzard expects a locale-qualified name filter. `request()` already
    // forces en_US, so keep the two in sync.
    params['name.en_US'] = query;

    const value = await this.request<SearchResponse<Item>>('/data/wow/search/item', params);
    if (this.searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
      // Map preserves insertion order, so the first key is the oldest entry.
      const oldest = this.searchCache.keys().next();
      if (!oldest.done) this.searchCache.delete(oldest.value);
    }
    this.searchCache.set(key, { value, expires: Date.now() + SEARCH_CACHE_TTL_MS });
    return value;
  }

  async getItemDetails(itemId: number) {
    return this.request<Item>(`/data/wow/item/${itemId}`, {
      namespace: this.staticNs(),
    });
  }

  /**
   * Fetches the metadata for a single item.
   *
   * Used by the background metadata hydrator, which resolves the names and
   * classes of listed items in small batches. A 404 means the id does not
   * exist, which is not an error worth propagating.
   *
   * The live and Classic catalogues live in *separate* namespaces, and their
   * id spaces overlap only partially: an id such as 23704 ("Eversong Port")
   * 404s in `static-us` but resolves in `static-classic-us`. Auction listings
   * do not say which flavour they belong to, so a miss in the live namespace
   * is retried against the Classic one before the id is given up on.
   */
  async getItemMeta(itemId: number): Promise<Item | undefined> {
    for (const namespace of this.itemNamespaces()) {
      try {
        return await this.request<Item>(`/data/wow/item/${itemId}`, { namespace });
      } catch (error: any) {
        // Only a 404 means "try the next namespace". A 401/429/5xx is a real
        // failure that the other namespaces would hit as well.
        if (error?.response?.status !== 404) throw error;
      }
    }
    return undefined;
  }

  /**
   * The namespaces an item may live in, in the order they are tried.
   *
   * Retail: `static-{region}` (live) then `static-classic-{region}` (Classic
   * Era), because the auction house lists items from either flavour and does
   * not say which. Forever: `static-forever-{region}` first, then the retail
   * catalogue as a display-name fallback only.
   */
  private itemNamespaces(): string[] {
    const namespaces = itemNamespacesFor(this.edition, this.region);
    if (this.edition === 'forever' && this.foreverStaticNamespace) {
      return [this.foreverStaticNamespace, ...namespaces];
    }
    return namespaces;
  }

  async getItemMedia(itemId: number) {
    // The media endpoint mirrors the item namespaces: an id that only exists
    // in the Classic catalogue has no media under the live namespace.
    let lastError: unknown;
    for (const namespace of this.itemNamespaces()) {
      try {
        return await this.request<ItemMedia>(`/data/wow/media/item/${itemId}`, { namespace });
      } catch (error: any) {
        lastError = error;
        if (error?.response?.status !== 404) throw error;
      }
    }
    throw lastError ?? new Error(`No media for item ${itemId}`);
  }

  async getRecipe(recipeId: number) {
    return this.request<Recipe>(`/data/wow/recipe/${recipeId}`, {
      namespace: this.staticNs(),
    });
  }

  async searchRecipes(query: string) {
    return this.request<SearchResponse<Recipe>>('/data/wow/search/recipe', {
      namespace: this.staticNs(),
      'name.en_US': query,
    });
  }

  /**
   * Display metadata for a Forever item that the Forever catalogue does not
   * carry.
   *
   * Roughly 43% of Forever auctioned item ids 404 in `static-forever-*`
   * (community probes, Nov 2026). Wowhead's Forever tooltip service is the
   * fallback the existing Forever tools use: it returns name, quality and
   * icon for the id. The result is cached by the caller (the item-meta
   * cache), so this is a low-frequency, build-time-style lookup — never a
   * per-request hot path.
   */
  async getForeverWowheadTooltip(itemId: number): Promise<{ name?: string; quality?: string } | undefined> {
    try {
      const response = await axios.get<Record<string, unknown>>(
        `https://nether.wowhead.com/forever/enus/tooltip/item/${itemId}`,
        { timeout: 8000, headers: { Accept: 'application/json' } }
      );
      const data = response.data ?? {};
      const name = typeof data.name === 'string' ? data.name : undefined;
      const quality = typeof data.quality === 'string' ? data.quality : undefined;
      return name ? { name, quality } : undefined;
    } catch {
      return undefined;
    }
  }

  // Utility methods
  /**
   * The icon URL for an item.
   *
   * The render service keys its images by the *file* id, which the media
   * endpoint reports as `file_data_id` — building the URL from the item id
   * returns a 403. The item id is only a fallback for the local placeholder.
   */
  getItemIconUrl(itemId: number, fileDataId?: number): string {
    if (fileDataId) {
      return `https://render.worldofwarcraft.com/${this.region}/icons/56/${fileDataId}.jpg`;
    }
    return '/item-placeholder.svg';
  }

  getItemIconUrlHighRes(itemId: number, fileDataId?: number): string {
    if (fileDataId) {
      return `https://render.worldofwarcraft.com/${this.region}/icons/256/${fileDataId}.jpg`;
    }
    return '/item-placeholder.svg';
  }

  /**
   * Public helper used by the /api/blizzard/token health-check route to
   * verify that credentials are configured and a token can be obtained.
   */
  async verifyCredentials(): Promise<void> {
    await this.ensureAccessToken();
  }
}

// Export class instead of instance to allow region-specific instances
export { BlizzardAPIClient };

// Default instance (for backward compatibility, uses default region from env)
export const blizzardAPI = new BlizzardAPIClient();
