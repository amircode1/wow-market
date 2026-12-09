import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { Realm, UserSettings } from '@/types';
import type { BlizzardRegion } from '@/config/blizzard';
import {
  FOREVER_DEFAULT_HOUSE_ID,
  normalizeEdition,
  type GameEdition,
} from '@/config/editions';
import { normalizeTimeframe, type TimeframeValue } from '@/lib/timeframes';

// Realm Store
interface RealmState {
  selectedRealmByRegion: Record<BlizzardRegion, number | null>;
  availableRealms: Realm[];
  isLoading: boolean;
  error: string | null;
  /**
   * True once the persisted state has been read from storage.
   *
   * The persisted state is only available in the browser, so the first render
   * — on the server and during hydration — always sees an empty realm
   * selection. Without this flag a component cannot tell "no realm is
   * selected" apart from "the realm has not been read yet", and a page that
   * bails out early on a missing realm (the analytics page, the dashboard)
   * would show its empty state forever.
   */
  hasHydrated: boolean;
  setSelectedRealm: (region: BlizzardRegion, realmId: number | null) => void;
  setAvailableRealms: (realms: Realm[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export const useRealmStore = create<RealmState>()(
  devtools(
    persist(
      (set) => ({
        selectedRealmByRegion: { us: null, eu: null, kr: null, tw: null, cn: null },
        availableRealms: [],
        isLoading: false,
        error: null,
        hasHydrated: false,
        setSelectedRealm: (region, realmId) =>
          set((state) => ({
            selectedRealmByRegion: {
              ...state.selectedRealmByRegion,
              [region]: realmId,
            },
          })),
        setAvailableRealms: (realms) => set({ availableRealms: realms }),
        setLoading: (loading) => set({ isLoading: loading }),
        setError: (error) => set({ error }),
      }),
      {
        name: 'wow-market-realm',
        version: 1,
        partialize: (state) => ({ selectedRealmByRegion: state.selectedRealmByRegion }),
        onRehydrateStorage: () => (state) => {
          // Flag the rehydration so the pages that depend on the realm can
          // wait for it instead of rendering their empty state. The store
          // itself is read here, so the update is applied through it rather
          // than through the (not yet defined) action.
          if (state) useRealmStore.setState({ hasHydrated: true });
        },
        migrate: (persistedState: any) => {
          // v0 -> v1 migration (selectedRealmId -> selectedRealmByRegion.us)
          if (persistedState?.selectedRealmId !== undefined) {
            return {
              selectedRealmByRegion: {
                us: persistedState.selectedRealmId ?? null,
                eu: null,
                kr: null,
                tw: null,
                cn: null,
              },
            };
          }
          return persistedState;
        },
      }
    ),
    { name: 'realm-store' }
  )
);

// UI State Store
interface UIState {
  sidebarOpen: boolean;
  searchOpen: boolean;
  notifications: Array<{
    id: string;
    type: 'success' | 'error' | 'warning' | 'info';
    message: string;
    timestamp: number;
  }>;
  setSidebarOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  addNotification: (notification: Omit<UIState['notifications'][0], 'id' | 'timestamp'>) => void;
  removeNotification: (id: string) => void;
  clearNotifications: () => void;
}

export const useUIStore = create<UIState>()(
  devtools(
    (set) => ({
      sidebarOpen: false,
      searchOpen: false,
      notifications: [],
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      setSearchOpen: (open) => set({ searchOpen: open }),
      addNotification: (notification) => set((state) => ({
        notifications: [
          ...state.notifications,
          {
            ...notification,
            id: `notification_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            timestamp: Date.now(),
          },
        ],
      })),
      removeNotification: (id) => set((state) => ({
        notifications: state.notifications.filter(n => n.id !== id),
      })),
      clearNotifications: () => set({ notifications: [] }),
    }),
    { name: 'ui-store' }
  )
);

// Market Data Store
interface MarketState {
  lastUpdate: number | null;
  isUpdating: boolean;
  updateError: string | null;
  setLastUpdate: (timestamp: number) => void;
  setUpdating: (updating: boolean) => void;
  setUpdateError: (error: string | null) => void;
}

export const useMarketStore = create<MarketState>()(
  devtools(
    (set) => ({
      lastUpdate: null,
      isUpdating: false,
      updateError: null,
      setLastUpdate: (timestamp) => set({ lastUpdate: timestamp }),
      setUpdating: (updating) => set({ isUpdating: updating }),
      setUpdateError: (error) => set({ updateError: error }),
    }),
    { name: 'market-store' }
  )
);

// Settings Store
interface SettingsState {
  settings: UserSettings;
  updateSetting: <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => void;
  resetSettings: () => void;
}

const DEFAULT_SETTINGS: UserSettings = {
  favoriteRealms: [],
  theme: { mode: 'dark' },
  autoRefreshEnabled: true,
  refreshInterval: 5,
  compactMode: false,
  animationsEnabled: true,
  chartSettings: {
    defaultTimeframe: '1d',
    defaultChartType: 'candlestick',
    indicators: ['sma-7', 'sma-25'],
  },
  notificationSettings: {
    browserEnabled: true,
    soundEnabled: false,
    volume: 0.5,
  },
  displaySettings: {
    goldFormat: 'full',
    dateFormat: 'MM/dd/yyyy',
    timeFormat: '12h',
  },
};

export const useSettingsStore = create<SettingsState>()(
  devtools(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      updateSetting: (key, value) => set((state) => ({
        settings: {
          ...state.settings,
          [key]: value,
        },
      })),
      resetSettings: () => set({ settings: DEFAULT_SETTINGS }),
    }),
    { name: 'settings-store' }
  )
);

// Search State Store
interface SearchState {
  query: string;
  results: any[];
  isLoading: boolean;
  error: string | null;
  setQuery: (query: string) => void;
  setResults: (results: any[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  clearSearch: () => void;
}

export const useSearchStore = create<SearchState>()(
  devtools(
    (set) => ({
      query: '',
      results: [],
      isLoading: false,
      error: null,
      setQuery: (query) => set({ query }),
      setResults: (results) => set({ results }),
      setLoading: (loading) => set({ isLoading: loading }),
      setError: (error) => set({ error }),
      clearSearch: () => set({ query: '', results: [], error: null }),
    }),
    { name: 'search-store' }
  )
);

// Chart State Store
interface ChartState {
  selectedTimeframe: TimeframeValue;
  selectedChartType: string;
  selectedIndicators: string[];
  /** Normalises on set so a stale persisted value can't break the selector. */
  setTimeframe: (timeframe: string) => void;
  setChartType: (type: string) => void;
  setIndicators: (indicators: string[]) => void;
  toggleIndicator: (indicator: string) => void;
}

export const useChartStore = create<ChartState>()(
  devtools(
    (set, get) => ({
      selectedTimeframe: '1d',
      selectedChartType: 'candlestick',
      selectedIndicators: ['sma-7', 'sma-25'],
      setTimeframe: (timeframe) => set({ selectedTimeframe: normalizeTimeframe(timeframe) }),
      setChartType: (type) => set({ selectedChartType: type }),
      setIndicators: (indicators) => set({ selectedIndicators: indicators }),
      toggleIndicator: (indicator) => set((state) => {
        const indicators = state.selectedIndicators.includes(indicator)
          ? state.selectedIndicators.filter(i => i !== indicator)
          : [...state.selectedIndicators, indicator];
        return { selectedIndicators: indicators };
      }),
    }),
    { name: 'chart-store' }
  )
);

// Region Store
interface RegionState {
  selectedRegion: BlizzardRegion;
  setRegion: (region: BlizzardRegion) => void;
}

export const useRegionStore = create<RegionState>()(
  devtools(
    persist(
      (set) => ({
        selectedRegion: 'us',
        setRegion: (region) => set({ selectedRegion: region }),
      }),
      {
        name: 'wow-market-region',
        partialize: (state) => ({ selectedRegion: state.selectedRegion }),
      }
    ),
    { name: 'region-store' }
  )
);

// Edition Store (Retail | WoW Forever)
//
// The edition is part of every market key, so it lives in its own persisted
// store next to the region store. Switching edition must never leak retail
// prices, names or history into the Forever view (or vice versa).
interface EditionState {
  selectedEdition: GameEdition;
  /** Selected Forever auction house id (110-125), remembered per region. */
  selectedForeverHouseByRegion: Record<BlizzardRegion, number>;
  setEdition: (edition: GameEdition) => void;
  setForeverHouse: (region: BlizzardRegion, houseId: number) => void;
}

export const useEditionStore = create<EditionState>()(
  devtools(
    persist(
      (set) => ({
        selectedEdition: 'retail',
        selectedForeverHouseByRegion: {
          us: FOREVER_DEFAULT_HOUSE_ID,
          eu: FOREVER_DEFAULT_HOUSE_ID,
          kr: FOREVER_DEFAULT_HOUSE_ID,
          tw: FOREVER_DEFAULT_HOUSE_ID,
          cn: FOREVER_DEFAULT_HOUSE_ID,
        },
        setEdition: (edition) => set({ selectedEdition: normalizeEdition(edition) }),
        setForeverHouse: (region, houseId) =>
          set((state) => ({
            selectedForeverHouseByRegion: {
              ...state.selectedForeverHouseByRegion,
              [region]: houseId,
            },
          })),
      }),
      {
        name: 'wow-market-edition',
        version: 1,
        partialize: (state) => ({
          selectedEdition: state.selectedEdition,
          selectedForeverHouseByRegion: state.selectedForeverHouseByRegion,
        }),
        migrate: (persistedState: any) => {
          if (persistedState && typeof persistedState === 'object') {
            return {
              selectedEdition: normalizeEdition(persistedState.selectedEdition),
              selectedForeverHouseByRegion: {
                us: FOREVER_DEFAULT_HOUSE_ID,
                eu: FOREVER_DEFAULT_HOUSE_ID,
                kr: FOREVER_DEFAULT_HOUSE_ID,
                tw: FOREVER_DEFAULT_HOUSE_ID,
                cn: FOREVER_DEFAULT_HOUSE_ID,
                ...(persistedState.selectedForeverHouseByRegion ?? {}),
              },
            };
          }
          return persistedState;
        },
      }
    ),
    { name: 'edition-store' }
  )
);

// Dashboard State Store
interface DashboardState {
  selectedItemForPanel: number | null;
  refreshRate: number; // seconds
  alertsEnabled: boolean;
  setSelectedItemForPanel: (itemId: number | null) => void;
  setRefreshRate: (rate: number) => void;
  setAlertsEnabled: (enabled: boolean) => void;
}

export const useDashboardStore = create<DashboardState>()(
  devtools(
    persist(
      (set) => ({
        selectedItemForPanel: null,
        refreshRate: 60,
        alertsEnabled: true,
        setSelectedItemForPanel: (itemId) => set({ selectedItemForPanel: itemId }),
        setRefreshRate: (rate) => set({ refreshRate: rate }),
        setAlertsEnabled: (enabled) => set({ alertsEnabled: enabled }),
      }),
      {
        name: 'wow-market-dashboard',
        partialize: (state) => ({ refreshRate: state.refreshRate, alertsEnabled: state.alertsEnabled }),
      }
    ),
    { name: 'dashboard-store' }
  )
);
