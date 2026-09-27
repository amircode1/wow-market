'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Menu, X, Moon, Sun, Monitor } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ItemSearchBox } from '@/components/items/ItemSearchBox';
import { useTheme } from '@/components/providers/ThemeProvider';
import { RegionSelector } from './RegionSelector';
import { RealmSelector } from './RealmSelector';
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
      onSubmit={(next) => {
        onNavigate?.();
      }}
      placeholder="Search items... ( / )"
      className="w-full"
      inputClassName="h-9"
    />
  );
}

export function Header() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { theme, setTheme } = useTheme();
  const pathname = usePathname();

  const navigation = [
    { name: 'Home', href: '/' },
    { name: 'Items', href: '/items' },
    { name: 'Watchlist', href: '/watchlist' },
    { name: 'Realms', href: '/realms' },
  ];

  const toggleTheme = () => {
    if (theme === 'dark') {
      setTheme('light');
    } else if (theme === 'light') {
      setTheme('system');
    } else {
      setTheme('dark');
    }
  };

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

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container mx-auto px-4">
        <div className="flex h-16 items-center justify-between">
          {/* Logo */}
          <Link href="/" className="flex items-center space-x-2">
            <div className="h-8 w-8 rounded bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-sm">W</span>
            </div>
            <span className="font-bold text-xl">WoW Market Tracker</span>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center space-x-6">
            {navigation.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className={cn(
                  'text-sm font-medium transition-colors hover:text-primary',
                  pathname === item.href
                    ? 'text-primary'
                    : 'text-text-secondary'
                )}
              >
                {item.name}
              </Link>
            ))}
          </nav>

          {/* Search and Actions */}
          <div className="flex items-center space-x-4">
            {/* Region Selector */}
            <div className="hidden sm:block">
              <RegionSelector />
            </div>

            {/* Realm Selector */}
            <div className="hidden sm:block">
              <RealmSelector />
            </div>

            {/* Search — desktop */}
            <div className="hidden sm:block w-64">
              <Suspense fallback={<div className="h-9 w-full rounded-md border border-input" />}>
                <HeaderSearch />
              </Suspense>
            </div>

            {/* Theme Toggle */}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              className="h-9 w-9"
            >
              {getThemeIcon()}
              <span className="sr-only">Toggle theme</span>
            </Button>

            {/* Mobile Menu Button */}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-9 w-9"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
            >
              {isMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
              <span className="sr-only">Toggle menu</span>
            </Button>
          </div>
        </div>

        {/* Mobile Menu */}
        {isMenuOpen && (
          <div className="md:hidden border-t py-4">
            <nav className="flex flex-col space-y-4">
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className={cn(
                    'text-sm font-medium transition-colors hover:text-primary',
                    pathname === item.href
                      ? 'text-primary'
                      : 'text-text-secondary'
                  )}
                  onClick={() => setIsMenuOpen(false)}
                >
                  {item.name}
                </Link>
              ))}
              
              {/* Mobile Region Selector */}
              <div className="pt-2">
                <RegionSelector />
              </div>

              {/* Mobile Realm Selector */}
              <div className="pt-2">
                <RealmSelector />
              </div>
              
              {/* Mobile Search */}
              <div className="pt-4">
                <Suspense fallback={<div className="h-9 w-full rounded-md border border-input" />}>
                  <HeaderSearch onNavigate={() => setIsMenuOpen(false)} />
                </Suspense>
              </div>
            </nav>
          </div>
        )}
      </div>
    </header>
  );
}
