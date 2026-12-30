import * as vscode from 'vscode';
import { BackendClient } from './backendClient';

export class AgentPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ritai.agentPanel';

  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri, private readonly backend: BackendClient) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (msg: any) => {
      try {
        await this.handleMessage(msg || {});
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.post({ type: 'agentStatus', status: 'offline', text: message });
        vscode.window.showErrorMessage(`Rit AI: ${message}`);
      }
    });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.pushState();
      }
    });
  }

  private async handleMessage(msg: any): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.pushState();
        break;
      case 'agentAction':
        await vscode.commands.executeCommand(`ritai.${msg.operation}`);
        break;
      case 'loadModel': {
        const filename = String(msg.filename || '');
        if (!filename) break;
        this.post({ type: 'modelStatus', state: 'loading', text: `Loading model: ${filename}...` });
        this.post({ type: 'agentStatus', status: 'thinking', text: 'Loading model...' });
        await this.backend.loadModel(filename);
        await this.pushState();
        break;
      }
      case 'refreshModels':
        await vscode.commands.executeCommand('ritai.refreshModels');
        break;
      case 'toggleAgent':
        await vscode.commands.executeCommand('ritai.toggleAgent');
        break;
      case 'configureMode':
        await vscode.commands.executeCommand('ritai.configureAgentMode');
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', 'ritai');
        break;
      case 'undo':
        await vscode.commands.executeCommand('ritai.undoLastChange');
        break;
      default:
        break;
    }
  }

  async pushState(): Promise<void> {
    const enabled = vscode.workspace.getConfiguration('ritai').get<boolean>('enabled', true);
    const mode = vscode.workspace.getConfiguration('ritai').get<string>('agentMode', 'interactive');
    const folders = vscode.workspace.workspaceFolders;
    const project = folders && folders.length ? folders[0].name : 'No workspace folder';
    this.post({ type: 'agentInfo', enabled, mode, project });
    if (!enabled) {
      this.post({ type: 'agentStatus', status: 'disabled', text: 'Agent disabled' });
      return;
    }
    const healthy = await this.backend.isHealthy();
    if (!healthy) {
      this.post({ type: 'agentStatus', status: 'offline', text: 'Backend offline' });
      this.post({ type: 'modelStatus', state: 'error', text: 'Backend not running.' });
      return;
    }
    const status = await this.backend.getStatus();
    this.post({ type: 'modelStatus', state: status.modelLoaded ? 'ready' : 'warn',
      text: status.currentModel ? `Model loaded: ${status.currentModel}` : 'No model loaded' });
    this.post({ type: 'agentStatus', status: status.modelLoaded ? 'ready' : 'offline',
      text: status.modelLoaded ? 'Ready' : 'Load a model' });
    const res = await this.backend.listModels();
    this.post({ type: 'models', models: res.models, currentModel: res.currentModel });
  }

  post(message: Record<string, unknown>): void {
    void this.view?.webview.postMessage(message);
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'agent.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'agent.css'));
    const nonce = getNonce();
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Rit AI Agent</title>
</head>
<body>
  <div class="app">
    <header class="header">
      <div class="title-row">
        <span class="title">Rit AI Agent</span>
        <span class="status-pill" id="agentStatusPill">offline</span>
      </div>
      <div class="subtitle" id="projectText">Loading project...</div>
    </header>

    <section class="panel collapsible-model" id="modelPanel">
      <button class="model-panel-header" id="modelPanelHeader" title="Toggle Model section" aria-expanded="true">
        <span class="model-panel-title">Model</span>
        <span class="model-panel-chevron" id="modelPanelChevron">&#9662;</span>
      </button>
      <div class="model-panel-body" id="modelPanelBody">
        <div class="row-inline">
          <select id="modelSelect" class="select"><option value="">No models found</option></select>
          <button id="loadModelBtn" class="btn secondary" title="Load selected model">Load</button>
        </div>
        <div class="toolbar">
          <button id="refreshModelsBtn" class="btn ghost">Refresh</button>
          <button id="configureModeBtn" class="btn ghost">Mode</button>
        </div>
        <div class="model-status" id="modelStatusText">No model loaded</div>
      </div>
    </section>

    <section class="actions-section">
      <div class="section-title">Quick Actions</div>
      <div class="action-grid">
        <button class="action-btn" data-operation="generateCode" title="Generate code from a specification">Generate</button>
        <button class="action-btn" data-operation="refactorCode" title="Refactor selected code">Refactor</button>
        <button class="action-btn" data-operation="fixBugs" title="Find and fix bugs">Fix Bugs</button>
        <button class="action-btn" data-operation="generateTests" title="Generate unit tests">Tests</button>
        <button class="action-btn" data-operation="generateDocumentation" title="Add documentation">Docs</button>
        <button class="action-btn" data-operation="securityAnalysis" title="Security analysis">Security</button>
        <button class="action-btn" data-operation="performanceOptimization" title="Performance optimization">Optimize</button>
        <button class="action-btn" data-operation="codeReview" title="Code review">Review</button>
      </div>
      <div class="toolbar extra-actions">
        <button class="btn ghost" data-operation="projectAnalysis" title="Analyze project structure">Project Analysis</button>
      </div>
    </section>

    <footer class="footer">
      <div class="mode-line" id="modeText">Mode: interactive</div>
      <div class="toolbar">
        <button id="undoBtn" class="btn ghost" title="Undo last applied change">Undo</button>
        <button id="toggleAgentBtn" class="btn secondary">Disable Agent</button>
        <button id="settingsBtn" class="btn ghost">Settings</button>
      </div>
      <div class="hint">Write access is limited to the current project directory.</div>
    </footer>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
