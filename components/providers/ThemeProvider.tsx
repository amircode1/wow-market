'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';

type Theme = 'dark' | 'light' | 'system';

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
}

interface ThemeProviderState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** The theme actually applied — `system` resolves to dark or light. */
  resolvedTheme: 'dark' | 'light';
  toggleTheme: () => void;
}

const initialState: ThemeProviderState = {
  theme: 'system',
  setTheme: () => null,
  resolvedTheme: 'light',
  toggleTheme: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

/** The system preference, resolved to a concrete theme. */
function getSystemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({
  children,
  defaultTheme = 'system',
  storageKey = 'theme',
  ...props
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === 'undefined') {
      return defaultTheme;
    }

    try {
      const stored = localStorage.getItem(storageKey);
      return (stored as Theme) || defaultTheme;
    } catch {
      return defaultTheme;
    }
  });

  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() =>
    theme === 'system' ? getSystemTheme() : theme
  );

  /**
   * Applies the theme to the document root.
   *
   * The class is written to `<html>` so the CSS variables in `globals.css`
   * switch. The `color-scheme` property is set alongside it so the browser's
   * own form controls and scrollbars match the theme.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const root = window.document.documentElement;
    const resolved = theme === 'system' ? getSystemTheme() : theme;

    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    root.style.colorScheme = resolved;

    setResolvedTheme(resolved);
  }, [theme]);

  /**
   * Follows the system preference while the theme is set to `system`.
   *
   * Without this, switching the OS to dark mode at runtime left the app in
   * whatever it resolved to on load.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (theme !== 'system') return;

    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const root = window.document.documentElement;
      const resolved = query.matches ? 'dark' : 'light';
      root.classList.remove('light', 'dark');
      root.classList.add(resolved);
      root.style.colorScheme = resolved;
      setResolvedTheme(resolved);
    };

    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback(
    (next: Theme) => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(storageKey, next);
        } catch {
          // Storage can be blocked; the in-memory state still applies.
        }
      }
      setThemeState(next);
    },
    [storageKey]
  );

  /** Cycles dark → light → system → dark. */
  const toggleTheme = useCallback(() => {
    setThemeState((current) => {
      const next = current === 'dark' ? 'light' : current === 'light' ? 'system' : 'dark';
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(storageKey, next);
        } catch {
          // Storage can be blocked; the in-memory state still applies.
        }
      }
      return next;
    });
  }, [storageKey]);

  /**
   * The keyboard shortcut from the PRD: Ctrl/Cmd + Shift + D toggles the
   * theme.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
      if (event.key.toLowerCase() !== 'd') return;
      // Do not steal the shortcut from a text field.
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      event.preventDefault();
      toggleTheme();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleTheme]);

  const value: ThemeProviderState = {
    theme,
    setTheme,
    resolvedTheme,
    toggleTheme,
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }

  return context;
};
