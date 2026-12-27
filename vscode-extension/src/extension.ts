/**
 * Proofline Lens: above each Playwright test, how many faults it caught in the last `proofline scan`.
 *   Proofline: caught 1 of 5 faults | Replay one it missed
 * Everything comes from local files that the scan wrote. No network, no telemetry.
 * The rules for what may be shown are in scan.ts and files.ts, which do not need VS Code.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ScanFiles } from './files.ts';
import { isFaultId, lineTitle, OLD_SCAN_TITLE, REPORT_PATH, SUMMARY_PATH } from './scan.ts';

const LANGUAGES = ['typescript', 'javascript', 'typescriptreact', 'javascriptreact'];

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
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const found = folder && this.scans.faultsOf(doc.uri.fsPath, folder.uri.fsPath, doc.isDirty);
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

/** Only the extension's own tests get something back: the warnings shown so far. */
export function activate(context: vscode.ExtensionContext): { warnings: string[] } | undefined {
  const warnings: string[] = [];
  const lens = new ProoflineLens((message) => {
    warnings.push(message);
    void vscode.window.showWarningMessage(message);
  });
  const watcher = vscode.workspace.createFileSystemWatcher(`**/${SUMMARY_PATH.join('/')}`);
  context.subscriptions.push(
    lens,
    watcher,
    watcher.onDidChange(() => lens.refresh()),
    watcher.onDidCreate(() => lens.refresh()),
    watcher.onDidDelete(() => lens.refresh()),
    vscode.languages.registerCodeLensProvider(LANGUAGES.map((language) => ({ language, scheme: 'file' })), lens),
    vscode.commands.registerCommand('proofline.openReport', (scanFolder?: string) => {
      const folder = scanFolder ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (folder) void vscode.env.openExternal(vscode.Uri.file(path.join(folder, ...REPORT_PATH)));
    }),
    vscode.commands.registerCommand('proofline.replay', (scanFolder?: unknown, id?: unknown) => {
      if (typeof scanFolder !== 'string' || !isFaultId(id)) return;
      const terminal = vscode.window.createTerminal({ name: 'Proofline replay', cwd: scanFolder });
      terminal.show();
      terminal.sendText(`npx --no-install proofline replay ${id}`);
    }),
  );
  return context.extensionMode === vscode.ExtensionMode.Test ? { warnings } : undefined;
}

export function deactivate(): void {}
