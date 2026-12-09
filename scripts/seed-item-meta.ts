/**
 * Exports the in-process item-meta snapshot to the committed seed file.
 *
 * Run after the local cache has warmed up (the dev server hydrates it):
 *
 *   npx tsx scripts/seed-item-meta.ts
 *
 * The seed (`data/item-meta-seed.json`) is what gives the deployed site
 * item names on the very first request: on serverless the writable
 * snapshot in `data/item-meta/` is ephemeral, so without the seed every
 * cold instance starts nameless. Commit the regenerated seed after
 * running this.
 */
import { promises as fs } from 'fs';
import path from 'path';

const SOURCE = path.join(process.cwd(), 'data', 'item-meta', 'items.json');
const LEGACY_SOURCE = path.join(process.cwd(), '.next', 'cache', 'item-meta', 'items.json');
const TARGET = path.join(process.cwd(), 'data', 'item-meta-seed.json');

async function main(): Promise<void> {
  let raw: string | null = null;
  for (const candidate of [SOURCE, LEGACY_SOURCE]) {
    try {
      raw = await fs.readFile(candidate, 'utf8');
      break;
    } catch {
      // Try the next candidate.
    }
  }
  if (!raw) {
    console.error(`No item-meta snapshot found at ${SOURCE} (or legacy ${LEGACY_SOURCE}).`);
    console.error('Start the dev server once so the cache warms up, then re-run.');
    process.exit(1);
  }

  const parsed = JSON.parse(raw) as { version?: number; entries?: unknown[] };
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  if (entries.length === 0) {
    console.error('Snapshot has no entries; refusing to overwrite the seed with an empty file.');
    process.exit(1);
  }

  const payload = { version: 1, savedAt: Date.now(), entries };
  await fs.mkdir(path.dirname(TARGET), { recursive: true });
  await fs.writeFile(TARGET, JSON.stringify(payload), 'utf8');
  console.log(`Wrote ${entries.length} entries to ${TARGET}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
