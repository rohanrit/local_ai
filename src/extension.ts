import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import { BackendClient } from './backendClient';
import { ChatViewProvider } from './chatPanel';
import { AgentActivationManager } from './agentActivation';
import { AgentPanelProvider } from './agentPanel';
import { AgentTaskTreeProvider } from './agentTaskProvider';
import { AgentPermissionManager } from './agentPermissions';
import { FileChangeManager } from './fileChangeManager';
import { registerAgentCommands } from './agentCommands';

let backend: BackendClient | undefined;

function getDefaultModelsDir(context: vscode.ExtensionContext): string {
  const dir = path.join(context.globalStorageUri.fsPath, 'models');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore
  }
  return dir;
}

function getManagedVenvPython(context: vscode.ExtensionContext): string {
  const venvDir = path.join(context.globalStorageUri.fsPath, 'venv');
  if (process.platform === 'win32') {
    return path.join(venvDir, 'Scripts', 'python.exe');
  }
  return path.join(venvDir, 'bin', 'python');
}

async function runCommand(
  output: vscode.OutputChannel,
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv }
): Promise<void> {
  output.appendLine(`$ ${command} ${args.join(' ')}`);
  await new Promise<void>((resolve, reject) => {
    const child = cp.spawn(command, args, {
      cwd: opts?.cwd,
      env: opts?.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (d: Buffer) => output.append(formatOutput(d)));
    child.stderr?.on('data', (d: Buffer) => output.append(formatOutput(d)));
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed (exit ${code}): ${command} ${args.join(' ')}`));
    });
  });
}

function formatOutput(d: Buffer): string {
  const text = d.toString('utf8');
  return text.includes('\0') ? text.replace(/\0/g, '') : text;
}

function getWslRequirementsPath(context: vscode.ExtensionContext): string {
  const winPath = path.join(context.extensionUri.fsPath, 'backend', 'requirements-standalone.txt');
  const m = winPath.match(/^([a-zA-Z]):[\\\/](.*)$/);
  if (!m) return winPath.replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

function posixQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function posixPythonToken(s: string): string {
  const v = String(s || '').trim();
  if (v.startsWith('~/')) {
    return `"$HOME/${v.slice(2).replace(/"/g, '\\"')}"`;
  }
  if (/^[A-Za-z0-9_./-]+$/.test(v)) {
    return v;
  }
  return posixQuote(v);
}

async function setupWslEnvironment(context: vscode.ExtensionContext, output: vscode.OutputChannel): Promise<string> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  const distro = cfg.get<string>('wslDistro', 'Ubuntu') || 'Ubuntu';
  const wslPython = cfg.get<string>('wslPythonPath', '~/ai-proj-venv/bin/python') || '~/ai-proj-venv/bin/python';
  const py = posixPythonToken(wslPython);
  const reqPath = getWslRequirementsPath(context);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Rit AI: Setting up WSL fallback...',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Checking WSL Python...' });
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${py} --version`]);

      progress.report({ message: 'Installing backend dependencies in WSL...' });
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${py} -m ensurepip --upgrade`]);
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${py} -m pip install -r ${posixQuote(reqPath)}`]);

      progress.report({ message: 'Verifying llama-cpp-python in WSL...' });
      await runCommand(output, 'wsl.exe', ['-d', distro, '--', 'bash', '-lc', `${py} -c "from llama_cpp import Llama; print('llama_cpp OK')"`]);
    }
  );

  await cfg.update('useWsl', true, vscode.ConfigurationTarget.Global);
  await context.globalState.update('ritai.wslFallbackPrompted', true);
  output.appendLine('[setup-wsl] Enabled ritai.useWsl = true.');
  return wslPython;
}

async function maybeOfferWslFallback(
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  backendClient: BackendClient,
  chatProvider: ChatViewProvider
): Promise<void> {
  if (vscode.workspace.getConfiguration('ritai').get<boolean>('useWsl', false)) {
    return;
  }
  if (context.globalState.get<boolean>('ritai.wslFallbackPrompted', false)) {
    return;
  }
  let engineError = '';
  try {
    engineError = String((await backendClient.getStatus()).engineError || '');
  } catch {
    return;
  }
  if (!/4551|Application Control|blocked this file|WinError/i.test(engineError)) {
    return;
  }
  await context.globalState.update('ritai.wslFallbackPrompted', true);
  const choice = await vscode.window.showWarningMessage(
    'Windows blocked llama-cpp-python (WinError 4551). Switch Rit AI to the WSL fallback?',
    'Use WSL Fallback',
    'Later'
  );
  if (choice !== 'Use WSL Fallback') {
    return;
  }
  try {
    output.show(true);
    await setupWslEnvironment(context, output);
    await backendClient.stop();
    await backendClient.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
    const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
    if (dirs.length > 0) {
      await backendClient.setModelDirectories(dirs);
    }
    await chatProvider.pushStatus();
    await chatProvider.pushModels();
    vscode.window.showInformationMessage('Rit AI is now running via the WSL fallback.');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`[wsl-fallback] ${message}`);
    vscode.window.showErrorMessage(`Rit AI WSL fallback failed: ${message}`);
  }
}

async function setupEnvironment(context: vscode.ExtensionContext, output: vscode.OutputChannel): Promise<string> {
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (cfg.get<boolean>('useWsl', false)) {
    output.appendLine('[setup] ritai.useWsl is enabled; setting up WSL fallback instead of the Windows venv.');
    return await setupWslEnvironment(context, output);
  }
  const basePython = cfg.get<string>('pythonPath', 'python') || 'python';
  const venvDir = path.join(context.globalStorageUri.fsPath, 'venv');
  const venvPython = getManagedVenvPython(context);
  const reqFile = path.join(context.extensionUri.fsPath, 'backend', 'requirements-standalone.txt');

  fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
  let activePython = venvPython;

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Rit AI: Setting up environment...',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Creating virtual environment...' });
      if (!fs.existsSync(venvPython)) {
        await runCommand(output, basePython, ['-m', 'venv', venvDir]);
      } else {
        output.appendLine('[setup] Reusing existing managed venv.');
      }

      progress.report({ message: 'Upgrading pip...' });
      try {
        await runCommand(output, venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip']);
      } catch (e) {
        output.appendLine(`[setup] pip upgrade failed, trying recovery: ${e}`);
        try {
          await runCommand(output, venvPython, ['-m', 'pip', 'install', '--ignore-installed', '--no-deps', 'pip']);
        } catch (e2) {
          output.appendLine(`[setup] pip recovery also failed (continuing): ${e2}`);
        }
      }

      progress.report({ message: 'Installing backend dependencies...' });
      if (fs.existsSync(reqFile)) {
        await runCommand(output, venvPython, ['-m', 'pip', 'install', '-r', reqFile]);
      }

      progress.report({ message: 'Installing llama-cpp-python (prebuilt wheel)...' });
      try {
        await runCommand(output, venvPython, ['-m', 'pip', 'install', '--upgrade', '--only-binary=:all:', 'llama-cpp-python']);
      } catch (e) {
        output.appendLine(`[setup] Prebuilt-only llama-cpp-python install failed, retrying with extra index: ${e}`);
        await runCommand(output, venvPython, [
          '-m', 'pip', 'install', '--upgrade',
          '--extra-index-url', 'https://abetlen.github.io/llama-cpp-python/whl/cpu',
          'llama-cpp-python',
        ]);
      }

      progress.report({ message: 'Verifying llama-cpp-python...' });
      try {
        await runCommand(output, venvPython, ['-c', 'from llama_cpp import Llama; print("llama_cpp OK")']);
      } catch (e) {
        output.appendLine(`[setup] WARNING: llama-cpp-python installed but could not be imported. ${e}`);
        output.appendLine('[setup] If you see WinError 4551 (Application Control policy blocked this file), allow the DLL in Windows Security / App Control or use the WSL fallback.');
        const choice = await vscode.window.showWarningMessage(
          'Rit AI setup finished, but llama-cpp-python could not be loaded. Switch to the WSL fallback?',
          'Use WSL Fallback',
          'Later'
        );
        if (choice === 'Use WSL Fallback') {
          activePython = await setupWslEnvironment(context, output);
        } else {
          void vscode.window.showWarningMessage('Check the "Rit AI" output for details (Windows App Control may be blocking the DLL).');
        }
      }
    }
  );

  await cfg.update('pythonPath', venvPython, vscode.ConfigurationTarget.Global);
  output.appendLine(`[setup] Configured ritai.pythonPath = ${venvPython}`);
  return activePython;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('Rit AI');
  context.subscriptions.push(output);

  // Silent migration from legacy localAi.* settings must happen before backend startup.
  const activation = new AgentActivationManager();
  await activation.migrateLegacySettings();

  backend = new BackendClient(output);
  backend.setDefaultModelsDir(getDefaultModelsDir(context));
  const chatProvider = new ChatViewProvider(context.extensionUri, backend, output);
  const agentPanel = new AgentPanelProvider(context.extensionUri, backend);
  const permissions = new AgentPermissionManager();
  const fileChanges = new FileChangeManager(permissions, backend);
  const taskTree = new AgentTaskTreeProvider(fileChanges, false);
  const historyTree = new AgentTaskTreeProvider(fileChanges, true);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider(AgentPanelProvider.viewType, agentPanel, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerTreeDataProvider('ritai.agentTasks', taskTree),
    vscode.window.registerTreeDataProvider('ritai.taskHistory', historyTree)
  );

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'ritai.toggleAgent';
  context.subscriptions.push(statusBar);
  const refreshStatusBar = () => {
    const on = vscode.workspace.getConfiguration('ritai').get<boolean>('enabled', true);
    statusBar.text = on ? '$(sparkle) Rit AI: On' : '$(circle-slash) Rit AI: Off';
    statusBar.tooltip = on ? 'Rit AI coding agent enabled (click to disable)' : 'Rit AI coding agent disabled (click to enable)';
    statusBar.show();
  };
  refreshStatusBar();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('ritai.enabled')) {
        refreshStatusBar();
        void agentPanel.pushState();
      }
    })
  );

  registerAgentCommands(context, backend, fileChanges, agentPanel, taskTree, output);

  context.subscriptions.push(
    vscode.commands.registerCommand('ritai.openChat', async () => {
      await vscode.commands.executeCommand('ritai.chatView.focus');
    }),

    vscode.commands.registerCommand('ritai.startBackend', async () => {
      try {
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        vscode.window.showInformationMessage('Rit AI backend started.');
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        await maybeOfferWslFallback(context, output, backend!, chatProvider);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[startBackend] ${message}`);
        vscode.window.showErrorMessage(`Rit AI backend failed to start: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.stopBackend', async () => {
      await backend!.stop();
      vscode.window.showInformationMessage('Rit AI backend stopped.');
      await chatProvider.pushStatus();
    }),

    vscode.commands.registerCommand('ritai.refreshModels', async () => {
      await chatProvider.pushModels();
      await chatProvider.pushStatus();
      await agentPanel.pushState();
      vscode.window.showInformationMessage('Rit AI model list refreshed.');
    }),

    vscode.commands.registerCommand('ritai.setupWsl', async () => {
      try {
        output.show(true);
        await setupWslEnvironment(context, output);
        vscode.window.showInformationMessage('Rit AI WSL fallback is ready and enabled.');
        try {
          await backend!.stop();
        } catch { /* ignore */ }
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[setup-wsl] ${message}`);
        vscode.window.showErrorMessage(`Rit AI WSL setup failed: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.setupEnvironment', async () => {
      try {
        output.show(true);
        const python = await setupEnvironment(context, output);
        vscode.window.showInformationMessage(`Rit AI environment ready. Python: ${python}`);
        try {
          await backend!.stop();
        } catch { /* ignore */ }
        await backend!.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          await backend!.setModelDirectories(dirs);
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[setup] ${message}`);
        vscode.window.showErrorMessage(`Rit AI setup failed: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.addModelDirectory', async () => {
      try {
        const picked = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: 'Use as Model Folder',
          title: 'Select a folder containing GGUF model files',
        });
        if (!picked || picked.length === 0) {
          return;
        }
        const folderPath = picked[0].fsPath;
        const cfg = vscode.workspace.getConfiguration('ritai');
        const existing = cfg.get<string[]>('modelDirectories', []) || [];
        const norm = (s: string) => s.trim().toLowerCase();
        if (existing.some((p) => norm(p) === norm(folderPath))) {
          vscode.window.showInformationMessage('That model folder is already configured.');
        } else {
          const next = [...existing, folderPath];
          await cfg.update('modelDirectories', next, vscode.ConfigurationTarget.Global);
          vscode.window.showInformationMessage(`Added model folder: ${folderPath}`);
        }

        // Apply to running backend (or start it) so the folder is usable immediately.
        await ensureBackendRunning(context, backend!, output, chatProvider);
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        await backend!.setModelDirectories(dirs);
        await chatProvider.pushModels();
        await chatProvider.pushStatus();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to add model folder: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.selectModel', async (filename?: string) => {
      try {
        if (filename) {
          await ensureBackendRunning(context, backend!, output, chatProvider);
          await chatProvider.selectModel(filename);
          await agentPanel.pushState();
          return;
        }
        await ensureBackendRunning(context, backend!, output, chatProvider);
        const res = await backend!.listModels();
        const items = res.models.map((m) => ({
          label: m.filename,
          description: m.downloaded ? (m.sizeLabel || 'downloaded') : 'not downloaded',
          detail: m.key,
          picked: m.filename === res.currentModel,
          filename: m.filename,
          downloaded: m.downloaded,
        }));
        const downloadedItems = items.filter((i) => i.downloaded);
        if (downloadedItems.length === 0) {
          vscode.window.showWarningMessage('No local models found. Download a model from the Rit AI panel first.');
          return;
        }
        const picked = await vscode.window.showQuickPick(downloadedItems, {
          placeHolder: 'Select a local model to load',
          matchOnDescription: true,
          matchOnDetail: true,
        });
        if (!picked) {
          return;
        }
        await chatProvider.selectModel(picked.filename);
        await agentPanel.pushState();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to select model: ${message}`);
      }
    }),

    vscode.commands.registerCommand('ritai.attachFile', async () => {
      await vscode.commands.executeCommand('ritai.chatView.focus');
      await chatProvider.handleMessage({ type: 'attachFile' });
    }),

    vscode.commands.registerCommand('ritai.extractDocument', async (uri?: vscode.Uri) => {
      await chatProvider.reveal();
      const target = uri?.fsPath || vscode.window.activeTextEditor?.document.fileName;
      await chatProvider.handleMessage({ type: 'extractDocument', path: target });
    }),

    vscode.commands.registerCommand('ritai.attachImage', async (uri?: vscode.Uri) => {
      await chatProvider.reveal();
      if (uri?.fsPath) {
        await chatProvider.attachImage(uri.fsPath);
      } else {
        await chatProvider.handleMessage({ type: 'pickImage' });
      }
    }),

    vscode.commands.registerCommand('ritai.openProjectBrowser', async () => {
      await chatProvider.toggleProjectPanel();
    }),

    vscode.commands.registerCommand('ritai.clearChat', async () => {
      await chatProvider.handleMessage({ type: 'clearChat' });
    }),

    vscode.commands.registerCommand('ritai.explainSelection', async () => {
      const prompt = buildSelectionPrompt('Explain the following code clearly. Describe what it does, important behavior, and any risks or edge cases.');
      if (prompt) {
        await chatProvider.askWithPrompt(prompt);
      }
    }),

    vscode.commands.registerCommand('ritai.reviewSelection', async () => {
      const prompt = buildSelectionPrompt('Review the following code. List bugs, risks, and improvement suggestions. Be specific and practical.');
      if (prompt) {
        await chatProvider.askWithPrompt(prompt);
      }
    })
  );

  // Optional: auto-start on activation if configured (lazy; don't block activation)
  const cfg = vscode.workspace.getConfiguration('ritai');
  if (cfg.get<boolean>('autoStartBackend', true)) {
    void backend.start(context.extensionUri.fsPath, getDefaultModelsDir(context)).then(
      async () => {
        const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
        if (dirs.length > 0) {
          try { await backend!.setModelDirectories(dirs); } catch { /* ignore */ }
        }
        await chatProvider.pushStatus();
        await chatProvider.pushModels();
        await maybeOfferWslFallback(context, output, backend!, chatProvider);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        output.appendLine(`[autoStart] ${message}`);
      }
    );
  }

  // First-run setup prompt (standalone install experience)
  const autoSetup = cfg.get<boolean>('autoSetup', true);
  const managedPython = getManagedVenvPython(context);
  const configuredPython = cfg.get<string>('pythonPath', 'python') || 'python';
  const setupPrompted = context.globalState.get<boolean>('ritai.setupPrompted', false);
  if (autoSetup && !setupPrompted && !fs.existsSync(managedPython) && configuredPython === 'python') {
    await context.globalState.update('ritai.setupPrompted', true);
    void (async () => {
      const choice = await vscode.window.showInformationMessage(
        'Rit AI needs a one-time setup (Python virtual environment + dependencies). Set it up now?',
        'Setup Now',
        'Later'
      );
      if (choice === 'Setup Now') {
        await vscode.commands.executeCommand('ritai.setupEnvironment');
      }
    })();
  }

  await activation.showFirstTimeSetup(context);
  refreshStatusBar();

  output.appendLine('[Rit AI] Extension activated.');
}

async function ensureBackendRunning(
  context: vscode.ExtensionContext,
  backend: BackendClient,
  output: vscode.OutputChannel,
  chatProvider: ChatViewProvider
): Promise<void> {
  if (!(await backend.isHealthy())) {
    await backend.start(context.extensionUri.fsPath, getDefaultModelsDir(context));
  }
  // Sync model directory settings to the running backend.
  try {
    const dirs = (vscode.workspace.getConfiguration('ritai').get<string[]>('modelDirectories', []) || []).filter(Boolean);
    if (dirs.length > 0) {
      await backend.setModelDirectories(dirs);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`[ensureBackendRunning] Failed to sync model dirs: ${message}`);
  }
  await chatProvider.pushStatus();
  await chatProvider.pushModels();
  await maybeOfferWslFallback(context, output, backend, chatProvider);
}

function buildSelectionPrompt(prefix: string): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('No active editor.');
    return undefined;
  }
  const selection = editor.selection;
  const text = editor.document.getText(selection).trim();
  if (!text) {
    vscode.window.showWarningMessage('Select some code first.');
    return undefined;
  }

  const language = editor.document.languageId || 'text';
  const fileName = editor.document.fileName;
  const maxChars = 12000;
  const clipped = text.length > maxChars
    ? text.slice(0, maxChars) + `\n\n[Selection truncated to ${maxChars} characters]`
    : text;

  return `${prefix}\n\nFile: ${fileName}\nLanguage: ${language}\n\n\`\`\`${language}\n${clipped}\n\`\`\``;
}

export async function deactivate(): Promise<void> {
  if (backend) {
    await backend.stop();
  }
}
