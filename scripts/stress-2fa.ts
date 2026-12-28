/** Temporary: does the header on Epic Stack's two short 2FA views go missing as often with the old engine as with the new one? */
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJsonDir } from '../src/util/store.ts';
import type { TestCoverageRecord } from '../src/types.ts';

const suite = process.cwd();
const engines = resolve('..', 'engines');
const VIEWS = ['/settings/profile/two-factor', '/settings/profile/two-factor/verify'];
const total: Record<string, { runs: number; missing: number; failed: number }> = {};
for (let round = 1; round <= 4; round++) for (const engine of round % 2 ? ['old', 'new'] : ['new', 'old']) {
  const pkg = join(suite, 'node_modules', 'proofline-pw');
  rmSync(pkg, { recursive: true, force: true });
  cpSync(join(engines, engine), pkg, { recursive: true });
  const dir = resolve('..', 'out', `stress-${round}-${engine}`);
  spawnSync('npx', ['playwright', 'test', '--reporter=dot', '--workers=1', '--retries=0', '--grep', 'add 2FA', '--repeat-each=30'], { cwd: suite, stdio: 'ignore', env: { ...process.env, PROOFLINE_DIR: dir } });
  const records = readJsonDir<TestCoverageRecord>(join(dir, 'raw', 'coverage'));
  const passed = records.filter((r) => r.status === 'passed');
  const missing = passed.filter((r) => VIEWS.some((v) => !(r.inventory[v] ?? []).some((e) => e.key === 'button|Search|')));
  const t = total[engine] ??= { runs: 0, missing: 0, failed: 0 };
  t.runs += passed.length; t.missing += missing.length; t.failed += records.length - passed.length;
  console.log(`round ${round} ${engine}: header missing in ${missing.length} of ${passed.length} passing runs, ${records.length - passed.length} failed`);
}
console.log(JSON.stringify(total));
