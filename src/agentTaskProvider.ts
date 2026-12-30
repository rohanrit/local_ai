import * as vscode from 'vscode';
import { FileChangeManager } from './fileChangeManager';

export interface AgentTask {
  id: string;
  label: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  timestamp: string;
  files?: string[];
  detail?: string;
}

export class AgentTaskTreeProvider implements vscode.TreeDataProvider<AgentTask> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<AgentTask | undefined | null | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private tasks: AgentTask[] = [];
  private historyOnly: boolean;

  constructor(private readonly changes: FileChangeManager, historyOnly = false) {
    this.historyOnly = historyOnly;
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  add(task: AgentTask): void {
    this.tasks.push(task);
    this.refresh();
  }

  update(id: string, status: AgentTask['status'], detail?: string): void {
    const task = this.tasks.find((t) => t.id === id);
    if (task) {
      task.status = status;
      if (detail) task.detail = detail;
      this.refresh();
    }
  }

  getTreeItem(element: AgentTask): vscode.TreeItem {
    const item = new vscode.TreeItem(element.label);
    item.description = element.timestamp;
    item.tooltip = element.detail || element.label;
    item.iconPath = new vscode.ThemeIcon(
      element.status === 'running' ? 'sync~spin'
        : element.status === 'completed' ? 'check'
          : element.status === 'failed' ? 'error' : 'circle-outline',
      element.status === 'running' ? new vscode.ThemeColor('charts.yellow')
        : element.status === 'completed' ? new vscode.ThemeColor('charts.green')
          : element.status === 'failed' ? new vscode.ThemeColor('charts.red') : undefined
    );
    item.contextValue = `ritaiTask-${element.status}`;
    return item;
  }

  async getChildren(): Promise<AgentTask[]> {
    if (!this.historyOnly) {
      return this.tasks.filter((t) => t.status === 'queued' || t.status === 'running');
    }
    const history = await this.changes.getHistory();
    const items: AgentTask[] = history.slice().reverse().map((h) => ({
      id: h.id,
      label: h.command,
      status: h.status === 'reverted' ? 'failed' : 'completed',
      timestamp: new Date(h.timestamp).toLocaleString(),
      files: h.files.map((f) => f.path),
      detail: `${h.files.length} file(s) · ${h.status}`,
    }));
    return items;
  }
}
