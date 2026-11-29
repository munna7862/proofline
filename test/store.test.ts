import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { displayPath } from '../src/util/store.ts';

test('displayPath is relative and uses forward slashes on every OS', () => {
  const cwd = process.cwd();
  assert.equal(displayPath(join(cwd, '.proofline', 'report', 'index.html'), cwd), '.proofline/report/index.html');
});

test('displayPath shows a path outside cwd as absolute, not as a chain of ../', () => {
  const cwd = join(process.cwd(), 'demo');
  const outside = join(process.cwd(), 'scripts', 'calibrate.ts');
  assert.equal(displayPath(outside, cwd), outside.split('\\').join('/'));
  assert.equal(displayPath(join(cwd, 'tests'), cwd), 'tests');
});
