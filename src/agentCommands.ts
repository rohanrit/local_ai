import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { AgentOperation } from './types';
import { BackendClient } from './backendClient';
import { FileChangeManager } from './fileChangeManager';
import { AgentPanelProvider } from './agentPanel';
import { AgentTaskTreeProvider } from './agentTaskProvider';

const MAX_SELECTION_CHARS = 16000;

interface AgentCommandSpec {
  id: string;
  operation: AgentOperation;
  title: string;
  promptForSpec?: boolean;
  requiresSelection?: boolean;
}

const SPECS: AgentCommandSpec[] = [
  { id: 'ritai.generateCode', operation: 'generate-code', title: 'Generate Code', promptForSpec: true },
  { id: 'ritai.refactorCode', operation: 'refactor-code', title: 'Refactor Code', requiresSelection: true },
  { id: 'ritai.fixBugs', operation: 'analyze-bugs', title: 'Find & Fix Bugs', requiresSelection: true },
  { id: 'ritai.generateTests', operation: 'generate-tests', title: 'Generate Tests', requiresSelection: true },
  { id: 'ritai.generateDocumentation', operation: 'generate-documentation', title: 'Generate Documentation', requiresSelection: true },
  { id: 'ritai.securityAnalysis', operation: 'security-analysis', title: 'Security Analysis', requiresSelection: true },
  { id: 'ritai.performanceOptimization', operation: 'performance-analysis', title: 'Performance Optimization', requiresSelection: true },
  { id: 'ritai.codeReview', operation: 'code-review', title: 'Code Review', requiresSelection: true },
  { id: 'ritai.projectAnalysis', operation: 'project-analysis', title: 'Project Analysis' },
];

function currentProjectRoot(): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    if (folder) return folder.uri.fsPath;
  }
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length > 0 ? folders[0].uri.fsPath : undefined;
}

function projectContext(root: string): string {
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
      .slice(0, 40)
      .map((e) => (e.isDirectory() ? e.name + '/' : e.name));
    return `Project directory: ${root}\nTop-level entries: ${entries.join(', ')}`;
  } catch {
    return `Project directory: ${root}`;
  }
}

function selectionContext(): { code: string; language: string; file_path: string } | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  const text = editor.document.getText(editor.selection).trim() || editor.document.getText();
  if (!text) return undefined;
  const clipped = text.length > MAX_SELECTION_CHARS
    ? text.slice(0, MAX_SELECTION_CHARS) + '\n\n[selection truncated]'
    : text;
  return {
    code: clipped,
    language: editor.document.languageId || 'text',
    file_path: editor.document.fileName,
  };
}

export function registerAgentCommands(
  context: vscode.ExtensionContext,
  backend: BackendClient,
  changes: FileChangeManager,
  agentPanel: AgentPanelProvider,
  tasks: AgentTaskTreeProvider,
  output: vscode.OutputChannel
): void {
  const enabled = () => vscode.workspace.getConfiguration('ritai').get<boolean>('enabled', true);

  const runOperation = async (spec: AgentCommandSpec): Promise<void> => {
    if (!enabled()) {
      vscode.window.showWarningMessage('Rit AI agent is disabled. Run "Rit AI: Toggle Agent On / Off" to enable it.');
      return;
    }
    const root = currentProjectRoot();
    if (!root) {
      vscode.window.showWarningMessage('Open a project folder before running Rit AI agent tasks.');
      return;
    }
    if (!(await backend.isHealthy())) {
      const choice = await vscode.window.showWarningMessage(
        'Rit AI backend is not running. Start it now?',
        'Start Backend',
        'Cancel'
      );
      if (choice !== 'Start Backend') return;
      await vscode.commands.executeCommand('ritai.startBackend');
    }

    let specification: string | undefined;
    if (spec.promptForSpec) {
      specification = await vscode.window.showInputBox({
        title: `Rit AI: ${spec.title}`,
        placeHolder: 'Describe what you want to generate (e.g. a TypeScript debounce function)...',
        ignoreFocusOut: true,
      });
      if (!specification) return;
    }

    const sel = selectionContext();
    if (spec.requiresSelection && !sel) {
      vscode.window.showWarningMessage('Open a file with code before running this agent task.');
      return;
    }

    const taskId = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    tasks.add({
      id: taskId,
      label: `${spec.title}: ${path.basename(sel?.file_path || root)}`,
      status: 'running',
      timestamp: new Date().toLocaleTimeString(),
    });
    agentPanel.post({ type: 'agentStatus', status: 'thinking', text: `${spec.title}...` });

    try {
      const payload: Record<string, unknown> = {
        specification,
        code: sel?.code || '',
        language: sel?.language || 'text',
        file_path: sel?.file_path || root,
        context: projectContext(root),
      };
      const result = await backend.runAgent(spec.operation, payload);
      output.appendLine(`[ritai-agent] ${spec.operation} completed (${result.usage?.total_tokens ?? '?'} tokens)`);

      if (result.code) {
        const choice = await vscode.window.showInformationMessage(
          `Rit AI: ${spec.title} ready. Apply the generated code to ${sel ? path.basename(sel.file_path) : 'the active file'}?`,
          { modal: true },
          'Review & Apply',
          'Show Response',
          'Cancel'
        );
        if (choice === 'Review & Apply') {
          const applied = await changes.applyResponseToActiveFile(result.response, root, sel?.language);
          tasks.update(taskId, applied.length ? 'completed' : 'failed', applied.length ? 'Applied' : 'Cancelled');
        } else if (choice === 'Show Response') {
          const doc = await vscode.workspace.openTextDocument({ content: result.response, language: 'markdown' });
          await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
          tasks.update(taskId, 'completed', 'Shown in editor');
        } else {
          tasks.update(taskId, 'failed', 'Cancelled');
        }
      } else {
        const doc = await vscode.workspace.openTextDocument({ content: result.response, language: 'markdown' });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
        tasks.update(taskId, 'completed', 'Shown in editor');
      }
      agentPanel.post({ type: 'agentStatus', status: 'ready', text: 'Ready' });
      void agentPanel.pushState();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      output.appendLine(`[ritai-agent] ${spec.operation} failed: ${message}`);
      tasks.update(taskId, 'failed', message);
      agentPanel.post({ type: 'agentStatus', status: 'offline', text: 'Error' });
      vscode.window.showErrorMessage(`Rit AI ${spec.title} failed: ${message}`);
    }
  };

  for (const spec of SPECS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(spec.id, () => runOperation(spec))
    );
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('ritai.toggleAgent', async () => {
      const cfg = vscode.workspace.getConfiguration('ritai');
      const next = !cfg.get<boolean>('enabled', true);
      await cfg.update('enabled', next, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(next ? 'Rit AI agent enabled.' : 'Rit AI agent disabled.');
      await agentPanel.pushState();
    }),

    vscode.commands.registerCommand('ritai.configureAgentMode', async () => {
      const mode = await vscode.window.showQuickPick(['interactive', 'auto', 'manual'], {
        placeHolder: 'Select how Rit AI applies changes',
      });
      if (!mode) return;
      await vscode.workspace.getConfiguration('ritai').update('agentMode', mode, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(`Rit AI agent mode: ${mode}`);
      await agentPanel.pushState();
    }),

    vscode.commands.registerCommand('ritai.undoLastChange', async () => {
      await changes.undoLastChange();
    })
  );

  // CodeLens provider to trigger agent actions directly above code
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file' },
      {
        provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
          if (!enabled()) return [];
          const lenses: vscode.CodeLens[] = [];
          const range = new vscode.Range(0, 0, 0, 0);
          for (const [command, title] of [
            ['ritai.refactorCode', 'Rit AI: Refactor'],
            ['ritai.fixBugs', 'Rit AI: Fix Bugs'],
            ['ritai.generateTests', 'Rit AI: Generate Tests'],
          ]) {
            lenses.push(new vscode.CodeLens(range, { title, command }));
          }
          return lenses;
        },
      }
    )
  );
}
