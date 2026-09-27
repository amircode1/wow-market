/**
 * Shared search ranking utilities.
 *
 * Extracted from `app/api/blizzard/items/search/route.ts` so that the search
 * endpoint and the typeahead/suggestions endpoint score results identically.
 * All functions here are pure and safe to run on the server.
 */

export const MIN_QUERY_LENGTH = 2;

/** Strips punctuation/accents-ish noise and collapses whitespace, lowercased. */
export function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’\u2019]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits a raw query into normalized tokens, dropping empties. */
export function tokenize(query: string): string[] {
  return query
    .split(/\s+/)
    .map((token) => normalize(token))
    .filter(Boolean);
}

/**
 * Bounded Levenshtein distance. Returns `max + 1` as soon as it can prove the
 * distance exceeds `max`, which lets us cheaply reject non-matches.
 */
export function levenshtein(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length <= max ? b.length : max + 1;
  if (b.length === 0) return a.length <= max ? a.length : max + 1;
  if (Math.abs(a.length - b.length) > max) return max + 1;

  let v0 = new Array<number>(b.length + 1);
  let v1 = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) v0[j] = j;

  for (let i = 0; i < a.length; i++) {
    v1[0] = i + 1;
    let rowMin = v1[0];
    for (let j = 0; j < b.length; j++) {
      const cost = a[i] === b[j] ? 0 : 1;
      v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
      if (v1[j + 1] < rowMin) rowMin = v1[j + 1];
    }
    if (rowMin > max) return max + 1;
    const swap = v0;
    v0 = v1;
    v1 = swap;
  }

  const d = v0[b.length];
  return d <= max ? d : max + 1;
}

/** Edit distance budget grows with token length so long names tolerate typos. */
function editBudget(token: string): number {
  if (token.length <= 3) return 1;
  if (token.length <= 6) return 2;
  return 3;
}

export interface RankedCandidate<T> {
  item: T;
  score: number;
}

/**
 * Scores how well `name` matches the query. Lower is better.
 *
 * Rewards (negative) exact / prefix / substring hits and per-token presence,
 * and penalises missing tokens, accumulated edit distance and name length.
 */
export function scoreMatch(name: string, query: string, tokens: string[]): number {
  const normalizedName = normalize(name);
  const normalizedQuery = normalize(query);
  if (!normalizedName || !normalizedQuery) return Number.POSITIVE_INFINITY;

  let score = 1000;

  if (normalizedName === normalizedQuery) score -= 800;
  if (normalizedName.startsWith(normalizedQuery)) score -= 500;
  if (normalizedName.includes(normalizedQuery)) score -= 250;

  const words = normalizedName.split(' ').filter(Boolean);

  if (tokens.length > 0) {
    let missing = 0;
    let distanceSum = 0;

    for (const token of tokens) {
      if (!token) continue;

      if (normalizedName.includes(token)) {
        score -= 60;
        continue;
      }

      const budget = editBudget(token);
      let best = budget + 1;
      for (const word of words) {
        const distance = levenshtein(token, word, budget);
        if (distance < best) best = distance;
        if (best === 0) break;
      }

      if (best <= budget) {
        score -= 40 - best * 10;
        distanceSum += best;
      } else {
        missing++;
      }
    }

    score += missing * 120;
    score += distanceSum * 10;
  }

  // Whole-string typo tolerance, with a budget relative to query length.
  const wholeBudget = Math.min(6, Math.max(2, Math.floor(normalizedQuery.length / 3)));
  const wholeDistance = levenshtein(normalizedQuery, normalizedName, wholeBudget);
  if (wholeDistance <= wholeBudget) score += wholeDistance * 10;

  // Prefer shorter names when everything else ties.
  score += Math.min(normalizedName.length, 80) / 10;
  return score;
}

/** Hard filter: every query token must be present in, or near, the item name. */
export function matchesAllTokens(name: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const words = normalize(name).split(' ').filter(Boolean);
  return tokens.every((token) =>
    words.some((word) => word.includes(token) || levenshtein(token, word, editBudget(token)) <= editBudget(token))
  );
}

/** Hard filter for single-token queries: reject clearly irrelevant names. */
export function isPlausibleMatch(name: string, tokens: string[]): boolean {
  if (tokens.length !== 1) return true;
  const token = tokens[0];
  const normalizedName = normalize(name);
  if (normalizedName.includes(token)) return true;
  const budget = editBudget(token);
  return normalizedName.split(' ').some((word) => levenshtein(token, word, budget) <= budget);
}

export interface RankOptions {
  /** When true, drop candidates that do not match every query token. */
  requireAllTokens?: boolean;
  /** When true, drop candidates that are clearly unrelated to the query. */
  requirePlausible?: boolean;
}

/**
 * Scores, filters and orders candidates by relevance. Returns a new array; the
 * input is not mutated. Ties fall back to the original upstream order, which
 * for the Blizzard API is alphabetical by name.
 */
export function rankByRelevance<T>(
  candidates: Array<T>,
  query: string,
  options: RankOptions = {}
): T[] {
  const { requireAllTokens = true, requirePlausible = true } = options;
  const tokens = tokenize(query);

  const scored: RankedCandidate<T>[] = [];
  for (const item of candidates) {
    const name = (item as { name?: unknown })?.name;
    if (typeof name !== 'string' || name.length === 0) continue;

    if (requirePlausible && !isPlausibleMatch(name, tokens)) continue;
    if (requireAllTokens && tokens.length > 1 && !matchesAllTokens(name, tokens)) continue;

    scored.push({ item, score: scoreMatch(name, query, tokens) });
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map((entry) => entry.item);
}

/**
 * Runs an async mapper over a list with bounded concurrency, preserving input
 * order. Failed entries are dropped rather than surfaced as holes.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}
