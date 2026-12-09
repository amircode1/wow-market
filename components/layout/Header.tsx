'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Menu, X, Moon, Sun, Monitor, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ItemSearchBox } from '@/components/items/ItemSearchBox';
import { useTheme } from '@/components/providers/ThemeProvider';
import { RegionSelector } from './RegionSelector';
import { RealmSelector } from './RealmSelector';
import { EditionSelector } from './EditionSelector';
import { ForeverHouseSelector } from './ForeverHouseSelector';
import { useEditionStore } from '@/store';
import { cn } from '@/lib/utils';
import { Suspense } from 'react';

function HeaderSearch({ onNavigate }: { onNavigate?: () => void }) {
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get('search') || '');

  // Keep the box in sync when the URL changes underneath us (e.g. the user
  // navigates back/forward, or picks a suggestion on the results page).
  useEffect(() => {
    setQuery(searchParams.get('search') || '');
  }, [searchParams]);

  return (
    <ItemSearchBox
      value={query}
      onValueChange={setQuery}
      onSubmit={() => {
        onNavigate?.();
      }}
      placeholder="Search items... ( / )"
      className="w-full"
      inputClassName="h-9"
    />
  );
}

const NAVIGATION = [
  { name: 'Home', href: '/' },
  { name: 'Items', href: '/items' },
  { name: 'Forever', href: '/forever' },
  { name: 'Compare', href: '/compare' },
  { name: 'Calculator', href: '/calculator' },
  { name: 'Analytics', href: '/analytics' },
  { name: 'Watchlist', href: '/watchlist' },
  { name: 'Alerts', href: '/alerts' },
  { name: 'Realms', href: '/realms' },
] as const;

/**
 * Responsive header.
 *
 * Breakpoints:
 * - `< lg`  : logo + theme + hamburger. Everything else lives in the
 *             slide-down panel, so the bar never overflows on tablets.
 * - `lg`    : edition + region + realm/house selectors appear; the search
 *             box is still in the panel (the bar is already full).
 * - `xl`    : full desktop — nav links, all selectors and the search box.
 *
 * The mobile panel is a proper grouped menu (navigation, then market
 * controls, then search) instead of a flat list, and it closes on route
 * change and on Escape.
 */
export function Header() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const pathname = usePathname();
  const { selectedEdition } = useEditionStore();
  const isForever = selectedEdition === 'forever';

  // Close the mobile panel whenever the route changes.
  useEffect(() => {
    setIsMenuOpen(false);
  }, [pathname]);

  // Close the panel when the viewport grows past the breakpoint where the
  // hamburger disappears — otherwise it stays open (and scroll-locked)
  // with no way to dismiss it.
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1280px)');
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setIsMenuOpen(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Close on Escape and lock body scroll while the panel is open.
  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [isMenuOpen]);

  const getThemeIcon = () => {
    switch (theme) {
      case 'dark':
        return <Sun className="h-4 w-4" />;
      case 'light':
        return <Moon className="h-4 w-4" />;
      case 'system':
        return <Monitor className="h-4 w-4" />;
      default:
        return <Sun className="h-4 w-4" />;
    }
  };

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto w-full max-w-7xl px-3 sm:px-4 lg:px-6">
        <div className="flex h-14 items-center gap-2 sm:h-16 sm:gap-3">
          {/* Logo — icon always, wordmark from `sm` up */}
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2"
            aria-label="WoW Market Tracker — home"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded bg-primary">
              <span className="text-sm font-bold text-primary-foreground">W</span>
            </div>
            <span className="hidden text-lg font-bold leading-none min-[420px]:block sm:text-xl">
              WoW Market Tracker
            </span>
          </Link>

          {/* Desktop Navigation — xl and up, where there is room for it */}
          <nav className="ml-1 hidden min-w-0 items-center gap-0.5 xl:flex" aria-label="Primary">
            {NAVIGATION.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors hover:bg-surface hover:text-primary 2xl:px-2.5 2xl:text-sm',
                  isActive(item.href) ? 'text-primary' : 'text-text-secondary'
                )}
              >
                {item.name}
              </Link>
            ))}
          </nav>

          <div className="flex-1" />

          {/* Market controls — xl and up (below that they live in the panel) */}
          <div className="hidden items-center gap-2 xl:flex">
            <EditionSelector />
            <RegionSelector />
            {isForever ? <ForeverHouseSelector /> : <RealmSelector />}
          </div>

          {/* Search — xl and up (below that it lives in the panel) */}
          <div className="hidden w-44 shrink-0 xl:block 2xl:w-64">
            <Suspense fallback={<div className="h-9 w-full rounded-md border border-input" />}>
              <HeaderSearch />
            </Suspense>
          </div>

          {/* Theme Toggle */}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            className="h-9 w-9 shrink-0"
            aria-label="Toggle theme"
          >
            {getThemeIcon()}
          </Button>

          {/* Mobile Menu Button — below xl */}
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 xl:hidden"
            onClick={() => setIsMenuOpen((open) => !open)}
            aria-expanded={isMenuOpen}
            aria-controls="mobile-menu"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
          >
            {isMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>

      {/* Mobile / tablet panel */}
      {isMenuOpen && (
        <div
          id="mobile-menu"
          className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t bg-background xl:hidden"
        >
          <div className="mx-auto w-full max-w-7xl space-y-5 px-3 py-4 sm:px-4 lg:px-6">
            {/* Search first on small screens — it is the primary action */}
            <div className="xl:hidden">
              <Suspense fallback={<div className="h-9 w-full rounded-md border border-input" />}>
                <HeaderSearch onNavigate={() => setIsMenuOpen(false)} />
              </Suspense>
            </div>

            {/* Navigation */}
            <nav aria-label="Mobile">
              <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">
                Navigate
              </p>
              <ul className="grid grid-cols-2 gap-1 min-[420px]:grid-cols-3">
                {NAVIGATION.map((item) => (
                  <li key={item.name}>
                    <Link
                      href={item.href}
                      aria-current={isActive(item.href) ? 'page' : undefined}
                      onClick={() => setIsMenuOpen(false)}
                      className={cn(
                        'flex items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                        isActive(item.href)
                          ? 'bg-primary/10 text-primary'
                          : 'text-text-secondary hover:bg-surface hover:text-text-primary'
                      )}
                    >
                      {item.name}
                      <ChevronRight className="h-3.5 w-3.5 opacity-40" />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            {/* Market controls */}
            <div>
              <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">
                Market
              </p>
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <div className="min-[420px]:col-span-2">
                  <EditionSelector className="w-full [&>button]:flex-1" />
                </div>
                <RegionSelector className="w-full" />
                {isForever ? (
                  <ForeverHouseSelector className="w-full" />
                ) : (
                  <RealmSelector className="w-full" />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
