import { NextRequest } from 'next/server';
import { BlizzardAPIClient } from '@/lib/blizzard-api';
import { isValidRegion } from '@/config/blizzard';
import { normalizeEdition, type GameEdition } from '@/config/editions';

/**
 * Shared per-region Blizzard API client instances.
 *
 * BUG FIX: Previously a NEW `BlizzardAPIClient` was created for every request.
 * Each new instance had no cached OAuth token, so every single API call
 * triggered a fresh token fetch against Blizzard's OAuth endpoint. That caused
 * slow responses, hammering the auth endpoint, and intermittent 401/429
 * failures. Instances are now cached per region so tokens are reused and only
 * auto-refreshed when they actually expire.
 */
const clients = new Map<string, BlizzardAPIClient>();

function clientKey(region: string, edition: GameEdition): string {
  return `${edition}|${region}`;
}

export function getBlizzardAPI(request?: NextRequest): BlizzardAPIClient {
  let region = 'us';
  let edition: GameEdition = 'retail';

  if (request) {
    const { searchParams } = new URL(request.url);
    const regionParam = searchParams.get('region') || 'us';
    region = isValidRegion(regionParam) ? regionParam : 'us';
    edition = normalizeEdition(searchParams.get('edition'));
  }

  const key = clientKey(region, edition);
  let client = clients.get(key);
  if (!client) {
    client = new BlizzardAPIClient(region, edition);
    clients.set(key, client);
  }
  return client;
}

/**
 * The shared client for a region + edition, without needing a request object.
 *
 * The background metadata hydrator runs outside any request, so it needs
 * direct access to the cached client — and therefore to the cached OAuth
 * token.
 */
export function getBlizzardAPIForRegion(region: string, edition: GameEdition = 'retail'): BlizzardAPIClient {
  const normalized = isValidRegion(region) ? region : 'us';
  const key = clientKey(normalized, edition);
  let client = clients.get(key);
  if (!client) {
    client = new BlizzardAPIClient(normalized, edition);
    clients.set(key, client);
  }
  return client;
}

