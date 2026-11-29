import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig, parseCoverageConfig, scanExcludes } from '../src/config.ts';

test('ignoreEndpoints is read for the fault check and kept out of coverage options', () => {
  assert.deepEqual(parseConfig({ ignoreEndpoints: ['/api/test/'] }), { coverage: {}, ignoreEndpoints: ['/api/test/'] });
  assert.deepEqual(parseCoverageConfig({ ignoreEndpoints: ['/api/test/'], ignoreViews: ['/x'] }), { ignoreViews: ['/x'] });
  assert.deepEqual(parseConfig({}).ignoreEndpoints, []);
  assert.throws(() => parseConfig({ ignoreEndpoints: '/api/test' }), /ignoreEndpoints must be an array/);
  assert.throws(() => parseConfig({ ignoreEndpoints: [''] }), /ignoreEndpoints must be an array/);
  assert.deepEqual(parseConfig({ ignoreEndpoints: [' /api/test/ '] }).ignoreEndpoints, ['/api/test/']);
});

test('scan excludes combine --exclude and ignoreEndpoints without duplicates', () => {
  assert.deepEqual(scanExcludes(['/api/a'], ['/api/test/', '/api/a']), ['/api/a', '/api/test/']);
  assert.deepEqual(scanExcludes(undefined, ['/api/test/']), ['/api/test/']);
  assert.deepEqual(scanExcludes(undefined, []), []);
});

test('coverage settings are optional and validate each supported field', () => {
  assert.deepEqual(parseCoverageConfig({}), {});
  assert.throws(() => parseCoverageConfig([]), /Expected a JSON object/);
  assert.throws(() => parseCoverageConfig({ ignoreViews: '/login' }), /ignoreViews must be an array/);
  assert.throws(() => parseCoverageConfig({ ignoreElements: [''] }), /ignoreElements must be an array/);
  assert.throws(() => parseCoverageConfig({ viewRules: {} }), /viewRules must be an array/);
  assert.throws(() => parseCoverageConfig({ viewRules: [{ pattern: '^/settings', name: '' }] }), /nonempty view name/);
  assert.throws(() => parseCoverageConfig({ ignores: [] }), /Unknown option "ignores"/);
});
