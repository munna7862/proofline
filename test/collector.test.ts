import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserContext } from 'playwright-core';
import { BINDING_NAME, CoverageRecorder, flushCoverage } from '../src/coverage/collector.ts';

const ref = { testId: 't', title: 'T', file: 'f', line: 1 };
const btn = (disabled?: boolean) => ({ key: 'button|Save|', tag: 'button', role: 'button', name: 'Save', path: 'button', ...(disabled ? { disabled } : {}) });

test('an element seen disabled, then enabled, is recorded as enabled', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'inventory', view: '/', elements: [btn(true)] });
  r.handle({ type: 'inventory', view: '/', elements: [btn()] });
  assert.equal(r.toRecord(ref).inventory['/']![0]!.disabled, undefined);
});

test('an element seen enabled stays enabled when it later turns disabled', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'inventory', view: '/', elements: [btn()] });
  r.handle({ type: 'inventory', view: '/', elements: [btn(true)] });
  const els = r.toRecord(ref).inventory['/']!;
  assert.equal(els.length, 1);
  assert.equal(els[0]!.disabled, undefined);
});

const field = (name: string, disabled?: boolean) => ({
  key: `textbox|${name}|`, tag: 'input', role: 'textbox', name, path: 'input',
  ...(disabled ? { disabled } : {}),
});

test('renaming a field moves prior interactions and keeps its enabled history', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'inventory', view: '/', elements: [{ ...field('Initial'), nodeId: 'doc:1' }] });
  r.handle({ type: 'interaction', view: '/', key: 'textbox|Initial|', nodeId: 'doc:1', event: 'input' });
  r.handle({ type: 'rename', view: '/', nodeId: 'doc:1', element: field('Intermediate') });
  r.handle({ type: 'rename', view: '/', nodeId: 'doc:1', element: field('Password', true) });
  const record = r.toRecord(ref);
  assert.deepEqual(record.inventory['/'], [field('Password')]);
  assert.deepEqual(record.interactions['/'], ['textbox|Password|']);
});

test('renaming one field retains another field and its independent interaction', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'inventory', view: '/', elements: [
    { ...field('Initial'), nodeId: 'doc1:1' }, { ...field('Initial'), nodeId: 'doc2:1' },
  ] });
  r.handle({ type: 'interaction', view: '/', key: 'textbox|Initial|', nodeId: 'doc2:1', event: 'input' });
  r.handle({ type: 'rename', view: '/', nodeId: 'doc1:1', element: field('Password') });
  const record = r.toRecord(ref);
  assert.deepEqual(record.inventory['/'], [field('Password'), field('Initial')]);
  assert.deepEqual(record.interactions['/'], ['textbox|Initial|']);
});

test('a field name change stays scoped to the view where it was observed', () => {
  const r = new CoverageRecorder();
  for (const view of ['/early', '/later']) {
    r.handle({ type: 'inventory', view, elements: [{ ...field('Initial'), nodeId: 'doc:1' }] });
  }
  r.handle({ type: 'rename', view: '/later', nodeId: 'doc:1', element: field('Password') });
  assert.deepEqual(r.toRecord(ref).inventory, { '/early': [field('Initial')], '/later': [field('Password')] });
});

test('same-key fields keep the metadata of the first field seen enabled', () => {
  const r = new CoverageRecorder();
  const first = { ...field('Initial'), nodeId: 'doc:1', path: 'input#first', list: 'li > input' };
  const second = { ...field('Initial'), nodeId: 'doc:2', path: 'input#second' };
  for (const el of [{ ...first, disabled: true }, second, first]) {
    r.handle({ type: 'inventory', view: '/', elements: [el] });
  }
  assert.deepEqual(r.toRecord(ref).inventory['/'], [{ ...field('Initial'), path: 'input#second' }]);
});

test('position changes remain ambiguous when an element is observed again', () => {
  const r = new CoverageRecorder();
  for (const position of ['a:0', 'a:1', 'a:0']) {
    r.handle({ type: 'inventory', view: '/', elements: [{ ...btn(), position }] });
  }
  assert.deepEqual(r.toRecord(ref).inventory['/'], [{ ...btn(), position: null }]);
});

test('renamed fields retain position ambiguity and prior interactions', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'inventory', view: '/', elements: [{ ...field('Initial'), nodeId: 'doc:1', position: 'input:0' }] });
  r.handle({ type: 'interaction', view: '/', key: 'textbox|Initial|', nodeId: 'doc:1', event: 'input' });
  r.handle({ type: 'rename', view: '/', nodeId: 'doc:1', element: { ...field('Password'), position: 'input:1' } });
  const record = r.toRecord(ref);
  assert.deepEqual(record.inventory['/'], [{ ...field('Password'), position: null }]);
  assert.deepEqual(record.interactions['/'], ['textbox|Password|']);
});

test('a virtualized list is recorded once per view, and a record without one stays as it was', () => {
  const r = new CoverageRecorder();
  assert.equal('virtualLists' in r.toRecord(ref), false);
  for (const view of ['/a', '/a', '/b']) r.handle({ type: 'virtual-list', view, list: 'div > div.row > button' });
  assert.deepEqual(r.toRecord(ref).virtualLists, { '/a': ['div > div.row > button'], '/b': ['div > div.row > button'] });
});

test('a row first seen without its siblings keeps the value it gets later', () => {
  const r = new CoverageRecorder();
  const row = 'div > div.row > button';
  r.handle({ type: 'inventory', view: '/', elements: [btn()] });
  r.handle({ type: 'inventory', view: '/', elements: [{ ...btn(), rows: [row] }] });
  assert.deepEqual(r.toRecord(ref).inventory['/']![0]!.rows, [row]);
});

/** A context with one page whose functions run here, against `win` in place of the browser's window. */
async function flushPage(win: Record<string, unknown>, evaluate = (fn: (arg: unknown) => unknown, arg: unknown): Promise<unknown> => Promise.resolve(fn(arg))): Promise<void> {
  const before = (globalThis as any).window;
  (globalThis as any).window = win;
  // The collector's timers do not keep the process alive on purpose, so something else has to.
  const alive = setInterval(() => {}, 50);
  try {
    await flushCoverage({ pages: () => [{ frames: () => [{ evaluate }] }] } as unknown as BrowserContext);
  } finally {
    clearInterval(alive);
    (globalThis as any).window = before;
  }
}

test('the end of a test waits for the last scan and until its messages have arrived', async () => {
  const order: string[] = [];
  const later = (what: string) => new Promise<void>((r) => setTimeout(() => { order.push(what); r(); }, 20));
  await flushPage({ __prooflineFlush: () => later('scanned'), [BINDING_NAME]: (msg: { type: string }) => later(`${msg.type} answered`) });
  assert.deepEqual(order, ['scanned', 'flushed answered']);
});

test('a page that never answers, has no agent, or was closed does not hold up the end of a test', async () => {
  const started = Date.now();
  await flushPage({}, () => new Promise(() => {}));
  assert.ok(Date.now() - started < 2500, 'at most 1.8 s');
  await flushPage({});
  await flushPage({}, () => Promise.reject(new Error('Target closed')));
});

test('a document that replaces the page during the last scan gets one of its own', async () => {
  let scans = 0;
  let calls = 0;
  await flushPage({ __prooflineFlush: () => scans++ }, (fn, arg) =>
    ++calls === 1 ? Promise.reject(new Error('Execution context was destroyed')) : Promise.resolve(fn(arg)));
  assert.equal(scans, 1);
});

test('the delivery check leaves nothing in the record', () => {
  const r = new CoverageRecorder();
  r.handle({ type: 'flushed' } as never);
  assert.deepEqual(r.toRecord(ref), { ...ref, views: [], inventory: {}, interactions: {} });
});
