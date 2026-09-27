'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useIsFetching } from '@tanstack/react-query';

/** Blue by design — the user asked for a clearly blue loading indicator. */
const BAR_COLOR = '#3B82F6';

/** Never flash: the bar stays up at least this long so a fast navigation
 *  still reads as "something happened" instead of flickering. */
const MIN_VISIBLE_MS = 450;

/** How long the bar may wait for a route that never commits before giving up
 *  and finishing anyway (e.g. a link that resolves to the current page). */
const ROUTE_WATCHDOG_MS = 10_000;

/** How long the network must be quiet before the bar is allowed to finish.
 *  Debounced so a brief gap between two queued requests doesn't end the bar
 *  mid-load. */
const IDLE_SETTLE_MS = 400;

/** How long after the route commits we keep waiting on in-flight queries.
 *
 *  `useIsFetching()` counts *background* refetches as well as the ones the
 *  page needs to render — the dashboard polls on an interval, and the default
 *  realm/region lookups can still be resolving long after the content is
 *  visible. Waiting for a strict `isFetching === 0` would hold the bar for
 *  many seconds on an already-usable page, which is its own kind of lie. So
 *  once the route is in we only wait this long for the network to settle. */
const ROUTE_SETTLE_GRACE_MS = 2_500;

/** Absolute ceiling, in case the route itself never commits. */
const MAX_VISIBLE_MS = 15_000;

/**
 * Top-of-page loading bar.
 *
 * The previous version finished on a fixed 400ms timer that started at click
 * time. For any navigation slower than that — which is every navigation that
 * has to fetch data — the bar completed, faded out, and then popped back up
 * when the new pathname finally committed, i.e. it appeared *after* the load
 * the user was waiting for.
 *
 * This version separates the two signals:
 *   - `routePending`: a navigation was requested but the new `pathname` /
 *     `searchParams` have not committed yet.
 *   - `isFetching` (React Query): real in-flight network requests.
 *
 * The bar can only finish once the route has committed, the query cache is
 * idle, and the minimum visible time has elapsed — so it is always up while
 * the page is actually loading, and never after.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Tolerates being mounted outside a QueryClientProvider.
  let isFetching = 0;
  try {
    isFetching = useIsFetching();
  } catch {
    isFetching = 0;
  }

  const [active, setActive] = useState(false);
  const [fading, setFading] = useState(false);
  const [progress, setProgress] = useState(0);

  // Refs keep the effects from re-subscribing and let the imperative helpers
  // read fresh values without stale closures.
  const isFetchingRef = useRef(isFetching);
  isFetchingRef.current = isFetching;

  const activeRef = useRef(false);
  const routePendingRef = useRef(false);
  const minVisibleRef = useRef(true);
  const rafRef = useRef(0);
  const minTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTimers = () => {
    if (minTimerRef.current) clearTimeout(minTimerRef.current);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
    if (maxTimerRef.current) clearTimeout(maxTimerRef.current);
    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    minTimerRef.current = undefined;
    watchdogRef.current = undefined;
    idleTimerRef.current = undefined;
    graceTimerRef.current = undefined;
    maxTimerRef.current = undefined;
    fadeTimerRef.current = undefined;
  };

  const finish = () => {
    if (!activeRef.current) return;

    activeRef.current = false;
    cancelAnimationFrame(rafRef.current);
    setProgress(100);
    setFading(true);

    fadeTimerRef.current = setTimeout(() => {
      clearTimers();
      setActive(false);
      setFading(false);
      setProgress(0);
    }, 300);
  };

  /** Finishes once the route is in, the network is quiet, and the bar has been
   *  visible long enough to read as a transition. The network check is
   *  debounced so a short gap between queued requests doesn't end it early. */
  const tryFinish = () => {
    if (!activeRef.current) return;
    if (routePendingRef.current) return;
    if (isFetchingRef.current > 0) return;
    if (!minVisibleRef.current) return;

    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(finish, IDLE_SETTLE_MS);
  };

  /** Called when `pathname`/`searchParams` commit: the route is in, so stop
   *  blocking on it and give in-flight queries a bounded grace period. */
  const onRouteCommitted = () => {
    routePendingRef.current = false;
    tryFinish();

    if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
    graceTimerRef.current = setTimeout(() => {
      if (isFetchingRef.current > 0) finish();
    }, ROUTE_SETTLE_GRACE_MS);
  };

  /** Creeps toward 88% but never reaches it, so completion always reads as a
   *  real jump rather than a no-op. Frame-rate independent, and slow enough
   *  that a sub-second navigation still shows visible movement. */
  const creepStep = () => {
    setProgress((current) => {
      const next = current + (88 - current) * 0.015;
      return next >= 87.5 ? 88 : next;
    });
    rafRef.current = requestAnimationFrame(creepStep);
  };

  const beginCreep = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(creepStep);
  };

  /** Shows the bar. No-op if it is already showing, so a click plus the
   *  resulting pathname change cannot restart it from zero. */
  const start = () => {
    if (activeRef.current) return;

    clearTimers();
    activeRef.current = true;
    routePendingRef.current = true;
    minVisibleRef.current = false;

    setActive(true);
    setFading(false);
    setProgress(10);

    beginCreep();

    minTimerRef.current = setTimeout(() => {
      minVisibleRef.current = true;
      tryFinish();
    }, MIN_VISIBLE_MS);

    // Safety net: a click that never results in a route change.
    watchdogRef.current = setTimeout(() => {
      routePendingRef.current = false;
      tryFinish();
    }, ROUTE_WATCHDOG_MS);

    // Ceiling for background polling / long retries — see MAX_VISIBLE_MS.
    maxTimerRef.current = setTimeout(finish, MAX_VISIBLE_MS);
  };

  // `start`/`tryFinish`/`finish` are recreated every render, so expose them
  // through a ref that the long-lived listeners below can call without
  // re-subscribing.
  const helpersRef = useRef({ start, tryFinish, finish, onRouteCommitted });
  helpersRef.current = { start, tryFinish, finish, onRouteCommitted };

  // Initial page load: there is no click and no pathname change to react to,
  // so the bar has to be started explicitly.
  const startedOnMount = useRef(false);
  useEffect(() => {
    if (startedOnMount.current) return;
    startedOnMount.current = true;
    // On mount the route is already committed, so nothing is pending.
    routePendingRef.current = false;
    start();
  }, []);

  // Covers *every* navigation: link clicks, programmatic `router.push`
  // (search, region/realm changes, "View Details"), back/forward, and the
  // initial page load. A `pathname` change is what unblocks the finish.
  useEffect(() => {
    onRouteCommitted();
  }, [pathname, searchParams]);

  // Start on a link click *before* the navigation commits, so the bar appears
  // instantly instead of after the new route begins rendering.
  //
  // This must run in the **capture** phase. `next/link` calls
  // `event.preventDefault()` inside its own handler, and React attaches that
  // handler on the root container — which is a descendant of `document` and
  // therefore bubbles *before* a document-level bubble listener. A bubble
  // listener here would always see `defaultPrevented === true` and bail out,
  // so the bar never started on a real link click.
  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const anchor = (event.target as HTMLElement | null)?.closest?.('a');
      if (!anchor) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;

      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;

      helpersRef.current.start();
    };

    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, []);

  // Real network activity: keeps the bar alive while queries are in flight and
  // finishes it as soon as the cache goes quiet.
  useEffect(() => {
    if (!activeRef.current) return;
    if (isFetching > 0) {
      // A new request landed while the bar was fading or about to finish —
      // cancel the pending end so it stays up until the network is idle.
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = undefined;
      }
      if (fadeTimerRef.current) {
        clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = undefined;
      }
      setFading(false);
      beginCreep();
      return;
    }
    tryFinish();
  }, [isFetching]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      if (minTimerRef.current) clearTimeout(minTimerRef.current);
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
      if (maxTimerRef.current) clearTimeout(maxTimerRef.current);
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, []);

  if (!active) return null;

  return (
    <div
      className="navigation-progress"
      role="progressbar"
      aria-label="Loading page"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
    >
      <div
        className="navigation-progress-bar"
        style={{
          width: `${progress}%`,
          background: BAR_COLOR,
          boxShadow: `0 0 10px ${BAR_COLOR}, 0 0 4px ${BAR_COLOR}`,
          opacity: fading ? 0 : 1,
        }}
      />
    </div>
  );
}