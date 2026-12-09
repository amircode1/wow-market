'use client';

import { Sparkles } from 'lucide-react';
import { useEditionStore } from '@/store';
import { EDITION_META, type GameEdition } from '@/config/editions';
import { cn } from '@/lib/utils';

/**
 * Retail / WoW Forever switcher.
 *
 * The edition is part of every market key, so switching it swaps the whole
 * data source (namespaces, realms vs rulesets, history scopes) — not just a
 * label. It sits next to the region selector in the header.
 */
export function EditionSelector({ className }: { className?: string }) {
  const { selectedEdition, setEdition } = useEditionStore();

  const options: GameEdition[] = ['retail', 'forever'];

  return (
    <div
      role="tablist"
      aria-label="Game edition"
      className={cn(
        'inline-flex items-center rounded-md border border-input bg-background p-0.5',
        className
      )}
    >
      {options.map((edition) => {
        const active = selectedEdition === edition;
        return (
          <button
            key={edition}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setEdition(edition)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
              active
                ? 'bg-primary text-primary-foreground'
                : 'text-text-secondary hover:text-text-primary'
            )}
          >
            {edition === 'forever' && <Sparkles className="h-3.5 w-3.5" />}
            {EDITION_META[edition].shortLabel}
          </button>
        );
      })}
    </div>
  );
}
