/**
 * Next.js instrumentation hook.
 *
 * This is the one place that runs exactly once per server process, which
 * makes it the right home for the background price-history collector: the
 * collector has to survive across requests and keep polling on its own, and
 * a route handler would only ever start it as a side effect of a page view.
 *
 * `register()` only runs in the Node.js runtime — the collector needs
 * `node:sqlite` and a writable filesystem, neither of which exists in the
 * edge runtime.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  // The collector is on by default in production, because that is where the
  // shared history has to accrue: it is the only thing that makes the charts
  // work for every visitor and for every item, not just the ones somebody
  // happened to have open in a tab.
  //
  // In development it is off, because `next dev` restarts the process on
  // every change and the developer usually has the client-side collector
  // running in the browser anyway. Set WOW_MARKET_HISTORY_COLLECTOR=1 to
  // turn it on locally.
  const forced = process.env.WOW_MARKET_HISTORY_COLLECTOR;
  if (forced === '0') return;
  if (forced !== '1' && process.env.NODE_ENV !== 'production') return;

  const { startHistoryCollector } = await import('@/lib/history-collector');
  startHistoryCollector();
}
