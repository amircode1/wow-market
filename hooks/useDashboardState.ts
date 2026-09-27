import { useDashboardData } from './useDashboardData';
import { useDashboardStore, useChartStore, useUIStore, useRealmStore, useRegionStore } from '@/store';

/**
 * Unified dashboard state hook
 * Combines all dashboard stores + data fetching into a single subscribed state
 *
 * Every store is read through a **narrow selector**. Subscribing to a whole
 * zustand store re-rendered this hook — and therefore the entire dashboard —
 * whenever *any* field in it changed, including fields the dashboard never
 * reads. Pushing a toast notification or loading the realm list were both
 * enough to re-render the whole page.
 */
export function useDashboardState() {
  // Data
  const dashboardData = useDashboardData();

  // Stores — only the fields the dashboard actually consumes.
  const selectedItemForPanel = useDashboardStore((state) => state.selectedItemForPanel);
  const setSelectedItemForPanel = useDashboardStore((state) => state.setSelectedItemForPanel);
  const refreshRate = useDashboardStore((state) => state.refreshRate);
  const setRefreshRate = useDashboardStore((state) => state.setRefreshRate);
  const alertsEnabled = useDashboardStore((state) => state.alertsEnabled);
  const setAlertsEnabled = useDashboardStore((state) => state.setAlertsEnabled);

  const selectedTimeframe = useChartStore((state) => state.selectedTimeframe);
  const setTimeframe = useChartStore((state) => state.setTimeframe);

  const sidebarOpen = useUIStore((state) => state.sidebarOpen);
  const setSidebarOpen = useUIStore((state) => state.setSidebarOpen);

  const selectedRegion = useRegionStore((state) => state.selectedRegion);
  const setRegion = useRegionStore((state) => state.setRegion);
  const selectedRealmByRegion = useRealmStore((state) => state.selectedRealmByRegion);
  const setSelectedRealm = useRealmStore((state) => state.setSelectedRealm);

  return {
    // Data
    ...dashboardData,

    // Dashboard
    selectedItemForPanel,
    setSelectedItemForPanel,
    refreshRate,
    setRefreshRate,
    alertsEnabled,
    setAlertsEnabled,

    // Chart
    selectedTimeframe,
    setTimeframe,

    // UI
    sidebarOpen,
    setSidebarOpen,

    // Region & Realm
    selectedRegion,
    setRegion,
    selectedRealmByRegion,
    setSelectedRealm,
  };
}
