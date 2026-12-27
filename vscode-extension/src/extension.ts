/**
 * Proofline Lens: above each Playwright test, how many faults it caught in the last `proofline scan`.
 *   Proofline: caught 1 of 5 faults | Replay one it missed
 * Everything comes from local files that the scan wrote. No network, no telemetry.
 * The rules for what may be shown are in scan.ts and files.ts, which do not need VS Code.
 */
import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
import { nearestReport, reportIn, ScanFiles } from './files.ts';
import { lineTitle, OLD_SCAN_TITLE, outermostFolder, replayCommand, REPORT_PATH, SUMMARY_PATH } from './scan.ts';

const LANGUAGES = ['typescript', 'javascript', 'typescriptreact', 'javascriptreact'];

const workspaceFolderOf = (file: string) => outermostFolder(file, (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath));

class ProoflineLens implements vscode.CodeLensProvider {
  private changed = new vscode.EventEmitter<void>();
  private retry: NodeJS.Timeout | undefined;
  private scans: ScanFiles;
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor(warn: (message: string) => void) {
    this.scans = new ScanFiles(
      (file, problem) => warn(`Proofline cannot use ${vscode.workspace.asRelativePath(file)}: ${problem}`),
      (retryInMs) => {
        clearTimeout(this.retry);
        this.retry = setTimeout(() => this.refresh(), retryInMs);
      },
    );
  }

  refresh() {
    this.changed.fire();
  }

  dispose() {
    clearTimeout(this.retry);
    this.changed.dispose();
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const folder = workspaceFolderOf(doc.uri.fsPath);
    const found = folder && this.scans.faultsOf(doc.uri.fsPath, folder, doc.isDirty);
    if (!found) return [];
    const scanned = `Scanned ${new Date(found.scannedAt).toLocaleString()}`;
    const at = (line: number, command: vscode.Command) => new vscode.CodeLens(new vscode.Range(line, 0, line, 0), command);
    if (found.outOfDate) {
      // Lines may have moved, so any number could sit above the wrong test. An empty command is plain text.
      return [at(0, { title: OLD_SCAN_TITLE, command: '', tooltip: `${scanned}. Run "npx proofline scan" to check it again.` })];
    }
    return found.lines.flatMap((l) => {
      const caught = at(l.line - 1, {
        title: `${l.caught * 2 < l.faults ? '$(warning) ' : ''}${lineTitle(l)}`,
        command: 'proofline.openReport',
        arguments: [found.scanFolder],
        tooltip: `${scanned}. Open the report.`,
      });
      if (!l.missed) return [caught];
      return [caught, at(l.line - 1, {
        title: 'Replay one it missed',
        command: 'proofline.replay',
        arguments: [found.scanFolder, l.missed.id],
        tooltip: `${l.missed.what}: watch the tests stay green in a headed browser.`,
      })];
    });
  }
}

interface ReportItem extends vscode.QuickPickItem { report: string }

/** The report to open: the one of the lens clicked, else the nearest above the open file, else any in the window. */
async function chooseReport(scanFolder: unknown, pick: TestHooks['pick']): Promise<string | 'cancelled' | undefined> {
  if (typeof scanFolder === 'string') return reportIn(scanFolder);
  const file = vscode.window.activeTextEditor?.document.uri;
  const folder = file?.scheme === 'file' ? workspaceFolderOf(file.fsPath) : undefined;
  const nearest = file && folder && nearestReport(file.fsPath, folder);
  if (nearest) return nearest;
  const found = await vscode.workspace.findFiles(`**/${REPORT_PATH.join('/')}`, '**/node_modules/**');
  // findFiles leaves out what the user hides with files.exclude, so the top of each folder is checked as well.
  const atTop = (vscode.workspace.workspaceFolders ?? []).map((f) => reportIn(f.uri.fsPath)).filter((report) => existsSync(report));
  const reports = [...new Set([...found.map((uri) => uri.fsPath), ...atTop])].sort();
  if (reports.length < 2) return reports[0];
  const items = reports.map((report) => ({
    label: vscode.workspace.asRelativePath(report, true).replace(`/${REPORT_PATH.join('/')}`, ''),
    description: report,
    report,
  }));
  return (await pick(items))?.report ?? 'cancelled';
}

async function openReport(scanFolder: unknown, { open, pick }: Pick<TestHooks, 'open' | 'pick'>): Promise<void> {
  const report = await chooseReport(scanFolder, pick);
  if (report === 'cancelled') return;
  if (!report || !existsSync(report)) {
    void vscode.window.showInformationMessage('No Proofline report here yet. Run your Playwright tests with the Proofline reporter, or "npx proofline scan".');
    return;
  }
  const uri = vscode.Uri.file(report);
  // VS Code cannot hand over a file on a remote machine, in WSL or in a container, and it encodes # and ? twice,
  // so a path like C:\C#\shop opens nothing while openExternal still answers true.
  if (!vscode.env.remoteName && !/[#?]/.test(report) && (await open(uri))) return;
  const show = 'Show in Explorer';
  const choice = await vscode.window.showInformationMessage(`VS Code cannot open the Proofline report from here. It is at ${report}`, show);
  if (choice === show) await vscode.commands.executeCommand('revealInExplorer', uri);
}

/** What the extension's own tests can see, and what they replace so that they open no browser and wait for no click. */
export interface TestHooks {
  warnings: string[];
  onRefresh: vscode.Event<void>;
  open: (target: vscode.Uri) => Thenable<boolean>;
  pick: (items: ReportItem[]) => Thenable<ReportItem | undefined>;
}

export function activate(context: vscode.ExtensionContext): TestHooks | undefined {
  const lens = new ProoflineLens((message) => {
    hooks.warnings.push(message);
    void vscode.window.showWarningMessage(message);
  });
  const hooks: TestHooks = {
    warnings: [],
    onRefresh: lens.onDidChangeCodeLenses,
    open: (target) => vscode.env.openExternal(target),
    pick: (items) => vscode.window.showQuickPick(items, { placeHolder: 'Which Proofline report?' }),
  };
  const watcher = vscode.workspace.createFileSystemWatcher(`**/${SUMMARY_PATH.join('/')}`);
  // Deleting a folder is reported for the folder only, not for the files in it.
  const folders = vscode.workspace.createFileSystemWatcher('**/{.proofline,.proofline/report}', true, true, false);
  context.subscriptions.push(
    lens,
    watcher,
    folders,
    watcher.onDidChange(() => lens.refresh()),
    watcher.onDidCreate(() => lens.refresh()),
    watcher.onDidDelete(() => lens.refresh()),
    folders.onDidDelete(() => lens.refresh()),
    vscode.languages.registerCodeLensProvider(LANGUAGES.map((language) => ({ language, scheme: 'file' })), lens),
    vscode.commands.registerCommand('proofline.openReport', (scanFolder?: unknown) => openReport(scanFolder, hooks)),
    vscode.commands.registerCommand('proofline.replay', (scanFolder?: unknown, id?: unknown) => {
      const command = replayCommand(id);
      if (typeof scanFolder !== 'string' || !command) {
        void vscode.window.showErrorMessage('Proofline did not replay this fault: its id is not one Proofline writes. Run "npx proofline scan" again.');
        return;
      }
      const terminal = vscode.window.createTerminal({ name: 'Proofline replay', cwd: scanFolder });
      terminal.show();
      terminal.sendText(command);
    }),
  );
  return context.extensionMode === vscode.ExtensionMode.Test ? hooks : undefined;
}

export function deactivate(): void {}
