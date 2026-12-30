import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { AgentPermissionManager } from './agentPermissions';
import { BackendClient } from './backendClient';
import { ChangeHistoryItem, FileChange } from './types';

const HISTORY_FILE = path.join(os.homedir(), '.ritai', 'change_history.json');

export class FileChangeManager {
  constructor(
    private readonly permissions: AgentPermissionManager,
    private readonly backend: BackendClient
  ) {}

  /** Extract the first fenced code block from an agent response. */
  static extractCode(response: string, language?: string): string | undefined {
    const matches = [...(response || '').matchAll(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g)];
    if (matches.length === 0) return undefined;
    if (language) {
      const exact = matches.find((m) => m[1].toLowerCase() === language.toLowerCase());
      if (exact) return exact[2].replace(/\n$/, '') + '\n';
    }
    return matches[0][2].replace(/\n$/, '') + '\n';
  }

  /**
   * Build a FileChange from the active editor or an explicitly chosen file,
   * preview the diff, request permission, and write through the validated backend.
   */
  async applyResponseToActiveFile(
    response: string,
    projectRoot: string,
    language?: string
  ): Promise<string[]> {
    const code = FileChangeManager.extractCode(response, language);
    if (!code) {
      vscode.window.showWarningMessage('Rit AI did not return a fenced code block to apply.');
      return [];
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('Open a file in the editor before applying agent changes.');
      return [];
    }
    const targetPath = editor.document.fileName;
    const original = editor.document.getText();
    if (original === code) {
      vscode.window.showInformationMessage('No changes to apply.');
      return [];
    }

    const change: FileChange = {
      path: targetPath,
      content: code,
      originalContent: original,
      changeType: 'modify',
    };
    return this.applyChanges([change], projectRoot, 'Rit AI Agent');
  }

  async applyChanges(
    changes: FileChange[],
    projectRoot: string,
    command = 'Rit AI Agent'
  ): Promise<string[]> {
    for (const change of changes) {
      const safe = this.permissions.resolveSafePath(change.path, projectRoot);
      if (change.originalContent === undefined && fs.existsSync(safe)) {
        change.originalContent = fs.readFileSync(safe, 'utf8');
      }
      change.path = safe;
    }

    const allowed = await this.permissions.requestPermission(changes, projectRoot);
    if (!allowed) {
      return [];
    }

    if (changes.length === 1) {
      await this.showDiffPreview(changes[0]);
    }

    const res = await this.backend.applyAgentChanges(changes, projectRoot);
    if (!res.ok) {
      throw new Error('Backend failed to apply changes.');
    }

    await this.recordHistory({
      id: `${Date.now()}`,
      timestamp: new Date().toISOString(),
      command,
      files: changes.map((c) => ({ path: c.path, backup: c.originalContent ?? null })),
      status: 'applied',
    });

    if (vscode.workspace.getConfiguration('ritai').get<boolean>('autoFormatCode', true)) {
      for (const file of changes) {
        try {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file.path));
          const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatDocumentProvider',
            doc.uri
          );
          if (edits && edits.length) {
            const ws = new vscode.WorkspaceEdit();
            ws.set(doc.uri, edits);
            await vscode.workspace.applyEdit(ws);
            await doc.save();
          }
        } catch {
          // Formatting providers are optional.
        }
      }
    }

    vscode.window.showInformationMessage(`Rit AI updated ${res.count} file(s) in the current project.`);
    return res.applied;
  }

  private async showDiffPreview(change: FileChange): Promise<void> {
    try {
      const tmp = path.join(os.tmpdir(), `ritai-proposed-${Date.now()}-${path.basename(change.path)}`);
      await fs.promises.writeFile(tmp, change.content, 'utf8');
      const title = `Rit AI Proposed Change: ${path.basename(change.path)}`;
      await vscode.commands.executeCommand(
        'vscode.diff',
        vscode.Uri.file(tmp),
        vscode.Uri.file(change.path),
        title
      );
      setTimeout(() => { void fs.promises.unlink(tmp).catch(() => undefined); }, 60_000);
    } catch {
      // Diff preview is informational; never block saving.
    }
  }

  async undoLastChange(): Promise<void> {
    const history = await this.getHistory();
    const last = [...history].reverse().find((h) => h.status === 'applied');
    if (!last) {
      vscode.window.showInformationMessage('No Rit AI changes to undo.');
      return;
    }
    const choice = await vscode.window.showWarningMessage(
      `Undo ${last.command} (${last.files.length} file(s))?`,
      { modal: true },
      'Undo',
      'Cancel'
    );
    if (choice !== 'Undo') return;

    for (const f of last.files) {
      if (f.backup !== null) {
        await fs.promises.writeFile(f.path, f.backup, 'utf8');
      } else if (fs.existsSync(f.path)) {
        await fs.promises.unlink(f.path);
      }
    }
    last.status = 'reverted';
    await this.saveHistory(history);
    vscode.window.showInformationMessage('Last Rit AI change undone.');
  }

  async getHistory(): Promise<ChangeHistoryItem[]> {
    try {
      const raw = await fs.promises.readFile(HISTORY_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async recordHistory(item: ChangeHistoryItem): Promise<void> {
    const history = await this.getHistory();
    history.push(item);
    await this.saveHistory(history.slice(-100));
  }

  private async saveHistory(history: ChangeHistoryItem[]): Promise<void> {
    await fs.promises.mkdir(path.dirname(HISTORY_FILE), { recursive: true });
    await fs.promises.writeFile(HISTORY_FILE, JSON.stringify(history, null, 2), 'utf8');
  }
}
