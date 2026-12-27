/** Runs inside VS Code's extension host. launch.mts prepares the folders and starts it. */
import * as assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

interface Lens { line: number; title: string; command: string; args: unknown[] }

const ID = /^[0-9a-z]{7}$/;
const tests: Record<string, [string, () => Promise<void>][]> = { fixtures: [], demo: [] };

async function lensesOf(file: string): Promise<Lens[]> {
  const uri = vscode.Uri.file(file);
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
  const found = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', uri, 1000);
  return found
    .filter((l) => l.command && (/Proofline/.test(l.command.title) || l.command.command.startsWith('proofline.')))
    .map((l) => ({ line: l.range.start.line + 1, title: l.command!.title, command: l.command!.command, args: l.command!.arguments ?? [] }));
}

const titles = (lenses: Lens[]) => lenses.map((l) => `${l.line}: ${l.title}`);

async function until<T>(what: string, check: () => Promise<T | undefined> | T | undefined, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

interface Hooks { warnings: string[]; onRefresh: vscode.Event<void>; open: (target: vscode.Uri) => Thenable<boolean> }
let hooks: Hooks;

/** Opening a test file is enough to start the extension; nothing here starts it by hand. */
async function waitForActivation(file: string): Promise<void> {
  const extension = vscode.extensions.all.find((e) => e.packageJSON.name === 'proofline-lens') as vscode.Extension<Hooks> | undefined;
  assert.ok(extension, 'the extension is loaded');
  assert.equal(extension.isActive, false, 'it waits for a file it can use');
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
  await until('the extension to start', () => extension.isActive);
  hooks = extension.exports;
}

/** Runs `change`, then waits until the extension asks VS Code to draw the lenses again. */
async function refreshAfter(what: string, change: () => void): Promise<void> {
  let refreshed = false;
  const listener = hooks.onRefresh(() => (refreshed = true));
  try {
    change();
    await until(`a refresh after ${what}`, () => refreshed);
  } finally {
    listener.dispose();
  }
}

/** The reports "Open report" opens while `act` runs, without starting a browser. */
async function reportsOpenedBy(act: () => Promise<unknown>): Promise<string[]> {
  const opened: string[] = [];
  const real = hooks.open;
  hooks.open = (target) => {
    opened.push(target.fsPath);
    return Promise.resolve(true);
  };
  try {
    await act();
  } finally {
    hooks.open = real;
  }
  return opened;
}

const at = (...parts: string[]) => path.join(process.env.PROOFLINE_WORK!, ...parts);
const APP_SPEC = ['my app', 'tests', 'shop.spec.ts'];
const APP_LENSES = [
  '3: $(warning) Proofline: caught 1 of 3 faults',
  '3: Replay one it missed',
  '7: Proofline: caught 1 of 1 fault',
];

tests.fixtures!.push(
  ['shows what each test caught, and offers a missed fault', async () => {
    const lenses = await lensesOf(at(...APP_SPEC));
    assert.deepEqual(titles(lenses), APP_LENSES);
    assert.deepEqual(lenses.map((l) => l.command), ['proofline.openReport', 'proofline.replay', 'proofline.openReport']);
    assert.ok(lenses.every((l) => l.args[0] === lenses[0]!.args[0]));
    assert.equal(path.relative(at('my app'), lenses[0]!.args[0] as string), '');
    assert.match(lenses[1]!.args[1] as string, ID);
  }],
  ['shows nothing on a file with the same ending that was not scanned', async () => {
    assert.deepEqual(titles(await lensesOf(at('my app', 'e2e', 'tests', 'shop.spec.ts'))), []);
    assert.deepEqual(titles(await lensesOf(at(...APP_SPEC))), APP_LENSES);
  }],
  ['finds a scan that ran in a package of a monorepo', async () => {
    const lenses = await lensesOf(at('mono', 'packages', 'web', 'tests', 'shop.spec.ts'));
    assert.deepEqual(titles(lenses), ['7: Proofline: caught 1 of 1 fault']);
    assert.equal(path.relative(at('mono', 'packages', 'web'), lenses[0]!.args[0] as string), '');
  }],
  ['finds a scan above a folder that is also open on its own', async () => {
    const lenses = await lensesOf(at('mono', 'packages', 'web', 'top', 'shop.spec.ts'));
    assert.deepEqual(titles(lenses), ['3: Proofline: caught 1 of 1 fault']);
    assert.equal(path.relative(at('mono'), lenses[0]!.args[0] as string), '');
  }],
  ['says once how to rebuild a summary it cannot read', async () => {
    for (const [folder, why] of [['old', /another Proofline version/], ['broken', /not valid JSON/]] as const) {
      const file = at(folder, 'tests', 'shop.spec.ts');
      assert.deepEqual(titles(await lensesOf(file)), []);
      await lensesOf(file);
      const said = hooks.warnings.filter((w) => why.test(w));
      assert.equal(said.length, 1, `one warning for ${folder}: ${JSON.stringify(hooks.warnings)}`);
      assert.match(said[0]!, /proof-summary\.json.*npx proofline scan/);
    }
  }],
  ['replaces the numbers while the file has unsaved edits, and shows them again after an undo', async () => {
    const file = at(...APP_SPEC);
    assert.deepEqual(titles(await lensesOf(file)), APP_LENSES);
    const editor = vscode.window.activeTextEditor!;
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), '// moved\n'));
    assert.deepEqual(titles(await lensesOf(file)), ['1: Proofline: scan is older than this file']);
    await vscode.commands.executeCommand('undo');
    await until('the undo', () => !editor.document.isDirty);
    assert.deepEqual(titles(await lensesOf(file)), APP_LENSES);
  }],
  ['replaces the numbers when the file was saved after the scan', async () => {
    const file = at('mono', 'packages', 'web', 'tests', 'shop.spec.ts');
    appendFileSync(file, '// edited\n');
    assert.deepEqual(titles(await lensesOf(file)), ['1: Proofline: scan is older than this file']);
    const before = new Date(Date.now() - 86_400_000);
    utimesSync(file, before, before);
    assert.deepEqual(titles(await lensesOf(file)), ['7: Proofline: caught 1 of 1 fault']);
  }],
  ['opens the report of the lens clicked, else the one nearest to the open file', async () => {
    const report = (folder: string) => path.join(folder, '.proofline', 'report', 'index.html');
    const same = (opened: string[], folder: string) => assert.deepEqual(opened.map((o) => path.relative(report(folder), o)), ['']);
    const [lens] = await lensesOf(at(...APP_SPEC));
    await vscode.window.showTextDocument(vscode.Uri.file(at('mono', 'packages', 'web', 'tests', 'shop.spec.ts')));
    same(await reportsOpenedBy(async () => vscode.commands.executeCommand(lens!.command, ...lens!.args)), at('my app'));
    same(await reportsOpenedBy(async () => vscode.commands.executeCommand('proofline.openReport')), at('mono', 'packages', 'web'));
  }],
  ['asks which report when no file is open and the window has several', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const opened = await reportsOpenedBy(async () => {
      let done = false;
      const command = Promise.resolve(vscode.commands.executeCommand('proofline.openReport')).then(() => (done = true));
      await until('a choice in the list of reports', async () => {
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        return done;
      });
      await command;
    });
    assert.equal(opened.length, 1);
    assert.match(opened[0]!, /index\.html$/);
  }],
  ['replays the missed fault in the folder of the scan, in every terminal of this system', async () => {
    const replay = (await lensesOf(at(...APP_SPEC))).find((l) => l.command === 'proofline.replay')!;
    const windows = process.platform === 'win32';
    const settings = vscode.workspace.getConfiguration('terminal.integrated');
    const ran = at('my app', 'replayed.json');
    for (const profile of windows ? ['PowerShell', 'Command Prompt', 'Git Bash'] : ['bash']) {
      await settings.update(`defaultProfile.${windows ? 'windows' : 'linux'}`, profile, vscode.ConfigurationTarget.Global);
      rmSync(ran, { force: true });
      await vscode.commands.executeCommand(replay.command, ...replay.args);
      await until(`the replay in ${profile}`, () => existsSync(ran) && readFileSync(ran, 'utf8').endsWith('}'), 60_000);
      const { args, cwd } = JSON.parse(readFileSync(ran, 'utf8')) as { args: string[]; cwd: string };
      assert.deepEqual(args, ['replay', replay.args[1]], profile);
      assert.equal(path.relative(at('my app'), cwd), '', profile);
      console.log(`     ${profile}: ok`);
      for (const terminal of vscode.window.terminals) terminal.dispose();
    }
  }],
  ['starts no terminal for an id Proofline did not write', async () => {
    const before = vscode.window.terminals.length;
    // The command answers with a message that stays open, so its end is not awaited.
    void vscode.commands.executeCommand('proofline.replay', at('my app'), '1abc234; echo hi');
    void vscode.commands.executeCommand('proofline.replay', undefined, '1abc234');
    await new Promise((r) => setTimeout(r, 1000));
    assert.equal(vscode.window.terminals.length, before);
  }],
  ['draws the lenses again after a new scan, a half-written one and a deleted one', async () => {
    const file = at('broken', 'tests', 'shop.spec.ts');
    const summary = at('broken', '.proofline', 'report', 'proof-summary.json');
    const good = readFileSync(at('my app', '.proofline', 'report', 'proof-summary.json'), 'utf8');
    await refreshAfter('a new scan', () => writeFileSync(summary, good));
    assert.deepEqual(titles(await lensesOf(file)), APP_LENSES);

    const said = hooks.warnings.length;
    await refreshAfter('a half-written scan', () => writeFileSync(summary, good.slice(0, 200)));
    assert.deepEqual(titles(await lensesOf(file)), []);
    assert.equal(hooks.warnings.length, said, 'nobody is told while the file may still be written');
    await refreshAfter('the rest was written', () => writeFileSync(summary, good));
    assert.deepEqual(titles(await lensesOf(file)), APP_LENSES);

    writeFileSync(summary, good.slice(0, 200));
    assert.deepEqual(titles(await lensesOf(file)), []);
    await until('one warning when the rest never came', async () => (await lensesOf(file), hooks.warnings.length > said));
    await lensesOf(file);
    assert.equal(hooks.warnings.length, said + 1);

    await refreshAfter('.proofline was deleted', () => rmSync(at('broken', '.proofline'), { recursive: true }));
    assert.deepEqual(titles(await lensesOf(file)), []);
  }],
);

tests.demo!.push(['shows every scanned demo test above its own line, with the numbers of the report', async () => {
  const demo = vscode.workspace.workspaceFolders![0]!.uri.fsPath;
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  assert.deepEqual(
    (await reportsOpenedBy(async () => vscode.commands.executeCommand('proofline.openReport'))).map((o) => path.relative(demo, o)),
    [path.join('.proofline', 'report', 'index.html')],
    'finds the report although git ignores .proofline',
  );
  const summary = JSON.parse(readFileSync(path.join(demo, '.proofline', 'report', 'proof-summary.json'), 'utf8')) as {
    testStrength: { test: { title: string; file: string; line: number }; faults: number; caught: number }[];
  };
  assert.ok(summary.testStrength.length > 5, 'the demo scan has results');
  const files = [...new Set(summary.testStrength.map((s) => s.test.file))];
  let shown = 0;
  let missed = 0;
  for (const file of files) {
    const full = path.join(demo, file);
    const source = readFileSync(full, 'utf8').split('\n');
    const lenses = await lensesOf(full);
    const counts = lenses.filter((l) => l.command === 'proofline.openReport');
    const strength = summary.testStrength.filter((s) => s.test.file === file).sort((a, b) => a.test.line - b.test.line);
    // A loop declares several tests on one line: the lens shows them together, so only single tests compare one to one.
    const expected = strength.filter((s) => strength.filter((o) => o.test.line === s.test.line).length === 1);
    assert.deepEqual(counts.map((l) => l.line), [...new Set(strength.map((s) => s.test.line))], file);
    assert.deepEqual(
      counts.filter((l) => !/tests on this line/.test(l.title)).map((l) => `${l.line}: ${/caught \d+ of \d+/.exec(l.title)?.[0]}`),
      expected.map((s) => `${s.test.line}: caught ${s.caught} of ${s.faults}`),
      file,
    );
    for (const l of counts) assert.match(source[l.line - 1]!, /\btest(\.\w+)?\(/, `${file}:${l.line} is a test`);
    const replays = lenses.filter((l) => l.command === 'proofline.replay');
    const single = (l: Lens) => expected.some((s) => s.test.line === l.line);
    assert.deepEqual(replays.filter(single).map((l) => l.line), expected.filter((s) => s.caught < s.faults).map((s) => s.test.line), `${file}: replay where a fault was missed`);
    for (const l of replays) assert.match(l.args[1] as string, ID);
    shown += counts.length;
    missed += replays.length;
  }
  console.log(`   ${shown} demo tests in ${files.length} files, ${missed} with a fault to replay`);
  assert.deepEqual(hooks.warnings, []);
}]);

export async function run(): Promise<void> {
  const failed: string[] = [];
  await waitForActivation(process.env.PROOFLINE_FIRST_FILE!);
  for (const [name, test] of tests[process.env.PROOFLINE_SUITE!]!) {
    try {
      await test();
      console.log(`ok   ${name}`);
    } catch (error) {
      failed.push(name);
      console.error(`FAIL ${name}\n${error instanceof Error ? error.stack : String(error)}`);
    }
  }
  if (failed.length) throw new Error(`${failed.length} failed: ${failed.join('; ')}`);
}
