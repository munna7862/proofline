import { copyFileSync, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { displayPath, resetDir } from './store.ts';

/**
 * `proofline merge`: combine the coverage records of several CI jobs (Playwright shards) into one
 * `.proofline/raw/coverage`. Records are one JSON file per test (ADR-002), so merging is a copy.
 * The merged folder holds exactly the shards' records: earlier records there are replaced.
 * Everything is checked before anything is written.
 */

export interface MergeSource {
  /** What the user passed. */
  given: string;
  /** Its coverage folder. */
  coverage: string;
}

export interface MergeResult {
  /** Records copied into the target. */
  copied: number;
  /** Records that appeared in more than one shard with identical content (copied once). */
  identical: number;
  /** Earlier records in the target that the merge replaced. */
  replaced: number;
  /** Records per source, so an empty shard is visible. */
  perSource: { given: string; records: number }[];
}

export class MergeError extends Error {}

/** A `.proofline` folder (with `raw/` inside) or a `raw` folder itself. */
export function resolveSource(given: string): MergeSource {
  if (!existsSync(given) || !statSync(given).isDirectory()) throw new MergeError(`Not a folder: ${given}`);
  for (const raw of [join(given, 'raw'), given]) {
    const coverage = join(raw, 'coverage');
    if (existsSync(coverage) && statSync(coverage).isDirectory()) return { given, coverage };
  }
  throw new MergeError(`No coverage records in ${given}: expected a .proofline folder or its raw/ folder.`);
}

/** The same folder on disk, whatever the spelling (symlinks, drive-letter case on Windows). */
export function sameFolder(a: string, b: string): boolean {
  const real = (p: string) => {
    const path = existsSync(p) ? realpathSync.native(p) : resolve(p);
    return process.platform === 'win32' ? path.toLowerCase() : path;
  };
  return real(a) === real(b);
}

const recordsIn = (dir: string) => readdirSync(dir).filter((name) => name.endsWith('.json')).sort();

/**
 * Plans the merge, checks it, then replaces `targetCoverage` with the shards' records.
 * Stops before writing anything when a shard is empty (unless allowed), a record is not valid
 * JSON, or two shards hold different records for the same test.
 */
export function mergeCoverage(sources: MergeSource[], targetCoverage: string, opts: { allowEmpty?: boolean } = {}): MergeResult {
  const plan = new Map<string, string>(); // record file name -> source file
  const conflicts: string[] = [];
  const invalid: string[] = [];
  const perSource: MergeResult['perSource'] = [];
  let identical = 0;
  for (const source of sources) {
    const names = recordsIn(source.coverage);
    perSource.push({ given: source.given, records: names.length });
    for (const name of names) {
      const file = join(source.coverage, name);
      const bytes = readFileSync(file);
      try {
        JSON.parse(bytes.toString('utf8'));
      } catch {
        invalid.push(displayPath(file));
        continue;
      }
      const earlier = plan.get(name);
      if (!earlier) plan.set(name, file);
      else if (readFileSync(earlier).equals(bytes)) identical++;
      else conflicts.push(`${name}: ${displayPath(earlier)} and ${displayPath(file)} differ`);
    }
  }
  const stopped = 'Merge stopped, nothing was copied.';
  const empty = perSource.filter((s) => s.records === 0).map((s) => s.given);
  if (empty.length && !opts.allowEmpty) {
    // A shard that recorded nothing usually crashed; merging without it would hide its tests.
    throw new MergeError(`${stopped} No records in: ${empty.join(', ')}. If those shards ran no Proofline tests, pass --allow-empty.`);
  }
  if (!plan.size && !invalid.length) {
    // Nothing to merge at all: replacing the target with nothing would leave its old summary on show.
    throw new MergeError(`${stopped} No shard has any coverage records.`);
  }
  if (invalid.length) {
    throw new MergeError(`${stopped} Not valid JSON (a worker may have been killed while writing):\n- ${invalid.join('\n- ')}`);
  }
  if (conflicts.length) {
    throw new MergeError(`${stopped} The same test has different records in two shards, so it ran in two jobs. Merge only the shards of one run:\n- ${conflicts.join('\n- ')}`);
  }
  const replaced = existsSync(targetCoverage) ? recordsIn(targetCoverage).length : 0;
  resetDir(targetCoverage);
  for (const [name, file] of plan) copyFileSync(file, join(targetCoverage, name));
  return { copied: plan.size, identical, replaced, perSource };
}
