'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useDebouncedValue, useItemSuggestions } from '@/hooks/useItemSearch';
import { highlightMatch } from '@/lib/highlight';

export interface ItemSearchBoxProps {
  /** Initial/controlled query text. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Fired when the user commits a search (Enter / "Search all" / suggestion pick). */
  onSubmit?: (query: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  /** Show the "Search all results" footer row. */
  showSearchAll?: boolean;
  autoFocus?: boolean;
  'aria-label'?: string;
}

/**
 * Accessible item search combobox.
 *
 * - Debounced live suggestions as the user types
 * - Full keyboard support: ArrowUp/Down, Enter, Escape, Tab, `/` to focus
 * - In-flight requests are aborted when the query changes
 * - Picking a suggestion commits that item's name, so the results page shows
 *   every match for the exact name rather than a single item
 */
export function ItemSearchBox({
  value,
  onValueChange,
  onSubmit,
  placeholder = 'Search items...',
  className,
  inputClassName,
  showSearchAll = true,
  autoFocus = false,
  'aria-label': ariaLabel = 'Search items',
}: ItemSearchBoxProps) {
  const router = useRouter();
  const listboxId = useId();
  const [internalValue, setInternalValue] = useState(value ?? '');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [mousedownInside, setMousedownInside] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isControlled = value !== undefined;
  const query = isControlled ? value : internalValue;

  const setQuery = useCallback(
    (next: string) => {
      if (!isControlled) setInternalValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange]
  );

  // Keep an uncontrolled box in sync if the parent later controls it.
  useEffect(() => {
    if (isControlled) setInternalValue(value ?? '');
  }, [isControlled, value]);

  const debouncedQuery = useDebouncedValue(query, 250);
  const { data, isFetching } = useItemSuggestions(debouncedQuery);

  const suggestions = useMemo(() => data?.suggestions ?? [], [data]);
  const isBelowMinLength = query.trim().length < 2;
  const hasResults = suggestions.length > 0;

  // Close the popup whenever the underlying result set changes shape.
  useEffect(() => {
    setActiveIndex(-1);
  }, [debouncedQuery]);

  // Track whether the query currently driving results matches the box, so we
  // can show a "keep typing" hint while the user is mid-keystroke.
  const isSettled = debouncedQuery.trim() === query.trim();

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen]);

  // Global "/" shortcut to focus search, as long as the user isn't already typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      event.preventDefault();
      inputRef.current?.focus();
      setIsOpen(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const commit = useCallback(
    (nextQuery: string) => {
      const trimmed = nextQuery.trim();
      setIsOpen(false);
      setActiveIndex(-1);
      if (!trimmed) return;
      if (onSubmit) {
        onSubmit(trimmed);
      } else {
        router.push(`/items?search=${encodeURIComponent(trimmed)}`);
      }
    },
    [onSubmit, router]
  );

  const openResults = isOpen && !isBelowMinLength && (hasResults || (isFetching && isSettled));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (hasResults) setActiveIndex((index) => (index + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (hasResults) {
        setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (isOpen && activeIndex >= 0 && suggestions[activeIndex]) {
        commit(suggestions[activeIndex].name);
      } else {
        commit(query);
      }
      return;
    }
    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        setActiveIndex(-1);
      } else if (query) {
        setQuery('');
      }
      return;
    }
    if (event.key === 'Tab') {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const showMinLengthHint = isOpen && isBelowMinLength && query.length > 0;

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full', className)}
      onMouseDown={() => setMousedownInside(true)}
      onMouseUp={() => setMousedownInside(false)}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
        <Input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={openResults}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            openResults && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className={cn('pl-10 pr-9', inputClassName)}
        />
        {isFetching && isSettled && (
          <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-text-secondary" />
        )}
      </div>

      {openResults && (
        <div
          className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-md border border-border bg-popover shadow-lg"
          // Keep focus in the input so arrow keys keep working.
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul id={listboxId} role="listbox" aria-label="Item suggestions" className="max-h-80 overflow-y-auto py-1">
            {suggestions.map((suggestion, index) => (
              <li
                key={suggestion.id}
                id={`${listboxId}-option-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className={cn(
                  'flex cursor-pointer items-center gap-3 px-3 py-2 text-sm',
                  index === activeIndex && 'bg-surface'
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commit(suggestion.name)}
              >
                {suggestion.iconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={suggestion.iconUrl}
                    alt=""
                    width={28}
                    height={28}
                    loading="lazy"
                    className="shrink-0 rounded"
                  />
                ) : (
                  <span className="h-7 w-7 shrink-0 rounded bg-surface" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {highlightMatch(suggestion.name, query)}
                  </span>
                  <span className="block truncate text-xs text-text-secondary">
                    {[suggestion.itemClass, suggestion.itemLevel ? `iLvl ${suggestion.itemLevel}` : null]
                      .filter(Boolean)
                      .join(' • ') || 'Item'}
                  </span>
                </span>
              </li>
            ))}
          </ul>

          {showSearchAll && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-border px-3 py-2 text-left text-xs text-text-secondary hover:bg-surface"
              onClick={() => commit(query)}
            >
              <Search className="h-3 w-3" />
              Search all results for “{query.trim()}”
            </button>
          )}
        </div>
      )}

      {showMinLengthHint && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-md border border-border bg-popover px-3 py-2 text-xs text-text-secondary shadow-lg">
          Type at least 2 characters to search.
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {openResults ? `${suggestions.length} suggestions available` : ''}
      </span>
    </div>
  );
}
