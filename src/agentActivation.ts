import * as vscode from 'vscode';

export class AgentActivationManager {
  /** First-install onboarding: auto-enable the agent, offer optional quick setup. */
  async showFirstTimeSetup(context: vscode.ExtensionContext): Promise<void> {
    if (context.globalState.get<boolean>('ritai.onboardingComplete')) {
      return;
    }
    const cfg = vscode.workspace.getConfiguration('ritai');
    await cfg.update('enabled', true, vscode.ConfigurationTarget.Global);
    await context.globalState.update('ritai.onboardingComplete', true);

    const choice = await vscode.window.showInformationMessage(
      'Rit AI is enabled — your local AI models are ready to act as coding agents.',
      {
        modal: true,
        detail:
          'Features: code generation, refactoring, bug fixes, unit tests, docs, security analysis, performance optimization, and code review.\n\n' +
          '100% local: your code never leaves your machine.\n' +
          'Write access is limited to files inside the current project; approval is requested once per session.',
      },
      'Start Using Agent',
      'Configure'
    );

    if (choice === 'Configure') {
      await vscode.commands.executeCommand('ritai.configureAgentMode');
      await vscode.commands.executeCommand('ritai.selectModel');
    }
  }

  /** Silently migrate old localAi.* settings to ritai.* on activation. */
  async migrateLegacySettings(): Promise<void> {
    const legacy = vscode.workspace.getConfiguration('localAi');
    const modern = vscode.workspace.getConfiguration('ritai');
    const keys = [
      'pythonPath', 'useWsl', 'wslDistro', 'wslPythonPath', 'backendHost', 'backendPort',
      'autoStartBackend', 'autoSetup', 'projectRoot', 'modelDirectories',
      'downloadModelDirectory', 'maxTokens', 'temperature', 'requestTimeoutMs',
    ];
    for (const key of keys) {
      const inspect = legacy.inspect<unknown>(key);
      const oldValue = inspect?.globalValue ?? inspect?.workspaceValue ?? inspect?.workspaceFolderValue;
      if (oldValue === undefined) continue;
      const current = modern.inspect<unknown>(key);
      if (current?.globalValue !== undefined || current?.workspaceValue !== undefined) continue;
      const target = inspect?.workspaceFolderValue !== undefined
        ? vscode.ConfigurationTarget.WorkspaceFolder
        : inspect?.workspaceValue !== undefined
          ? vscode.ConfigurationTarget.Workspace
          : vscode.ConfigurationTarget.Global;
      try {
        await modern.update(key, oldValue, target);
        await legacy.update(key, undefined, target);
      } catch {
        // Best-effort silent migration.
      }
    }
  }
}
