'use client';

import { Fragment, type ReactNode } from 'react';
import { normalize } from '@/lib/search-ranking';

/**
 * Wraps the parts of `text` that match `query` in a `<mark>`.
 *
 * Matching is done on normalized text but the highlight is applied to the
 * original string, so punctuation and casing in item names are preserved
 * while the user still sees exactly which characters matched.
 */
export function highlightMatch(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  if (!trimmed) return text;

  const tokens = [...new Set(trimmed.toLowerCase().split(/\s+/).filter(Boolean))];
  if (tokens.length === 0) return text;

  const haystack = text.toLowerCase();
  const ranges: Array<[number, number]> = [];

  for (const token of tokens) {
    let from = 0;
    while (from < haystack.length) {
      const index = haystack.indexOf(token, from);
      if (index === -1) break;
      ranges.push([index, index + token.length]);
      from = index + token.length;
    }
  }

  if (ranges.length === 0) return text;

  ranges.sort((a, b) => a[0] - b[0]);

  // Merge overlapping/adjacent ranges so we don't emit nested <mark>s.
  const merged: Array<[number, number]> = [ranges[0]];
  for (const [start, end] of ranges.slice(1)) {
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  merged.forEach(([start, end], index) => {
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(
      <mark key={`${start}-${index}`} className="bg-transparent font-semibold text-primary">
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });
  if (cursor < text.length) nodes.push(text.slice(cursor));

  return <Fragment>{nodes}</Fragment>;
}

/** Exposed for callers that only need the normalized comparison form. */
export { normalize };
