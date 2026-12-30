import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { FileChange } from './types';

const BLOCKED_PARTS = new Set(['.git', '.env', 'node_modules', 'dist', 'build', '.vscode', '__pycache__', '.venv', 'venv']);
const SESSION_WINDOW_MS = 60 * 60 * 1000;

export class AgentPermissionManager {
  private sessionApprovals = new Map<string, number>();

  /** Ensure a target path is strictly inside the current project root. */
  isPathSafe(filePath: string, projectRoot: string): boolean {
    try {
      this.resolveSafePath(filePath, projectRoot);
      return true;
    } catch {
      return false;
    }
  }

  resolveSafePath(filePath: string, projectRoot: string): string {
    const root = path.resolve(projectRoot);
    const candidate = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath);
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
      throw new Error(`Access denied: "${filePath}" is outside the current project directory.`);
    }
    const rel = path.relative(root, candidate);
    for (const part of rel.split(path.sep)) {
      if (BLOCKED_PARTS.has(part)) {
        throw new Error(`Access denied: protected path component "${part}" in "${filePath}".`);
      }
    }
    return candidate;
  }

  /**
   * Ask once per session (1 hour window) before allowing the agent to write files
   * inside the current project directory. All paths are validated first.
   */
  async requestPermission(changes: FileChange[], projectRoot: string): Promise<boolean> {
    const cfg = vscode.workspace.getConfiguration('ritai');
    if (!cfg.get<boolean>('enabled', true)) {
      throw new Error('Rit AI agent is disabled. Run "Rit AI: Toggle Agent On / Off" to enable it.');
    }
    if (cfg.get<string>('agentMode', 'interactive') === 'manual') {
      return false;
    }

    const root = path.resolve(projectRoot);
    for (const change of changes) {
      this.resolveSafePath(change.path, root);
    }
    if (changes.length > cfg.get<number>('maxFilesPerOperation', 10)) {
      throw new Error(`Operation exceeds ritai.maxFilesPerOperation (${cfg.get<number>('maxFilesPerOperation', 10)}).`);
    }

    const now = Date.now();
    const last = this.sessionApprovals.get(root);
    if (last && now - last < SESSION_WINDOW_MS) {
      await this.audit(root, 'auto-approved', changes);
      return true;
    }

    const large = changes.some((c) => c.changeType === 'delete') || changes.length > 5;
    if (large && cfg.get<boolean>('confirmLargeChanges', true)) {
      const choice = await vscode.window.showWarningMessage(
        `Rit AI wants to update ${changes.length} files in this project:\n${changes.map((c) => '• ' + path.relative(root, this.resolveSafePath(c.path, root))).slice(0, 12).join('\n')}`,
        { modal: true },
        'Review & Approve',
        'Cancel'
      );
      if (choice !== 'Review & Approve') {
        await this.audit(root, 'rejected', changes);
        return false;
      }
    } else {
      const choice = await vscode.window.showInformationMessage(
        `Allow Rit AI to modify ${changes.length} file(s) inside the current project for this session?`,
        { modal: true },
        'Allow for This Session',
        'Cancel'
      );
      if (choice !== 'Allow for This Session') {
        await this.audit(root, 'rejected', changes);
        return false;
      }
    }

    this.sessionApprovals.set(root, now);
    await this.audit(root, 'approved', changes);
    return true;
  }

  private async audit(projectRoot: string, decision: string, changes: FileChange[]): Promise<void> {
    try {
      const dir = path.join(os.homedir(), '.ritai');
      await fs.promises.mkdir(dir, { recursive: true });
      const entry = {
        timestamp: new Date().toISOString(),
        projectRoot,
        decision,
        files: changes.map((c) => c.path),
      };
      await fs.promises.appendFile(path.join(dir, 'agent_audit.log'), JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // Audit logging must never block agent operations.
    }
  }
}
