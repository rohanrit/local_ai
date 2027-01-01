import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import {
  BackendStatus,
  ChatRequest,
  ChatUsage,
  ExtractedContent,
  FileExtractionProgress,
  ImageMetadata,
  ImageOperationResult,
  ModelInfo,
  ProjectFileContent,
  ProjectFileEntry,
  ProjectInfo,
  AgentRunResult,
  FileChange,
} from './types';

interface StreamHandlers {
  onChunk: (text: string) => void;
  onDone: (usage?: ChatUsage) => void;
  onError: (error: string) => void;
}

function winToWslPath(p: string): string {
  const s = String(p || '').trim();
  const m = s.match(/^([a-zA-Z]):[\\\/](.*)$/);
  if (!m) return s.replace(/\\/g, '/');
  const drive = m[1].toLowerCase();
  const rest = m[2].replace(/\\/g, '/');
  return `/mnt/${drive}/${rest}`;
}

function wslToWinPath(p: string): string {
  const s = String(p || '').trim();
  const m = s.match(/^\/mnt\/([a-zA-Z])\/(.*)$/);
  if (!m) return s;
  return `${m[1].toUpperCase()}:\\${m[2].replace(/\//g, '\\')}`;
}

function formatBackendOutput(data: Buffer): string {
  const text = data.toString('utf8');
  return text.includes('\0') ? text.replace(/\0/g, '') : text;
}

function shellQuotePosix(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function wslCommandToken(s: string): string {
  const v = String(s || '').trim();
  if (v.startsWith('~/')) {
    return `"$HOME/${v.slice(2).replace(/"/g, '\\"')}"`;
  }
  if (/^[A-Za-z0-9_./-]+$/.test(v)) {
    return v;
  }
  return shellQuotePosix(v);
}

export class BackendClient {
  private process: cp.ChildProcess | undefined;
  private output: vscode.OutputChannel;
  private _starting: Promise<void> | undefined;
  private _defaultModelsDir: string | undefined;

  constructor(output: vscode.OutputChannel) {
    this.output = output;
  }

  setDefaultModelsDir(dir: string | undefined): void {
    this._defaultModelsDir = dir;
  }

  get config() {
    const cfg = vscode.workspace.getConfiguration('ritai');
    return {
      pythonPath: cfg.get<string>('pythonPath', 'python'),
      host: cfg.get<string>('backendHost', '127.0.0.1'),
      port: cfg.get<number>('backendPort', 8765),
      autoStart: cfg.get<boolean>('autoStartBackend', true),
      projectRoot: cfg.get<string>('projectRoot', ''),
      maxTokens: cfg.get<number>('maxTokens', 1024),
      temperature: cfg.get<number>('temperature', 0.2),
      requestTimeoutMs: cfg.get<number>('requestTimeoutMs', 300000),
      modelDirectories: cfg.get<string[]>('modelDirectories', []) || [],
      downloadModelDirectory: cfg.get<string>('downloadModelDirectory', '') || '',
      useWsl: cfg.get<boolean>('useWsl', false),
      wslDistro: cfg.get<string>('wslDistro', 'Ubuntu') || 'Ubuntu',
      wslPythonPath: cfg.get<string>('wslPythonPath', '~/ai-proj-venv/bin/python') || '~/ai-proj-venv/bin/python',
      enableGPU: cfg.get<boolean>('enableGPU', true),
      gpuLayers: cfg.get<number>('gpuLayers', -1),
      contextWindow: cfg.get<number>('contextWindow', 4096),
      inlineSuggestionMode: cfg.get<string>('inlineSuggestionMode', 'aggressive'),
      enableEditorIntegration: cfg.get<boolean>('enableEditorIntegration', true),
    };
  }

  get baseUrl(): string {
    const { host, port } = this.config;
    return `http://${host}:${port}`;
  }

  isRunning(): boolean {
    return !!this.process && !this.process.killed;
  }

  resolveProjectRoot(extensionPath: string): string {
    const cfg = this.config;
    if (cfg.projectRoot && cfg.projectRoot.trim()) {
      return cfg.projectRoot.trim();
    }

    const hasEngine = (dir: string) => fs.existsSync(path.join(dir, 'src', 'engine.py'));

    // 1) Prefer a workspace folder that directly contains src/engine.py
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (workspaceFolders) {
      for (const folder of workspaceFolders) {
        const candidate = folder.uri.fsPath;
        if (hasEngine(candidate)) {
          return candidate;
        }
      }
      // 2) Common layout: workspace is the extension folder inside the project root
      for (const folder of workspaceFolders) {
        const parent = path.resolve(folder.uri.fsPath, '..');
        if (hasEngine(parent)) {
          return parent;
        }
      }
      // 3) Fall back to the first workspace folder (will surface a clear error later)
      return workspaceFolders[0].uri.fsPath;
    }

    // 4) No workspace: use extension's parent (useful when developing inside this repo)
    const parent = path.resolve(extensionPath, '..');
    if (hasEngine(parent)) {
      return parent;
    }
    return parent;
  }

  async start(extensionPath: string, defaultModelsDir?: string): Promise<void> {
    if (this._starting) {
      return this._starting;
    }
    if (await this.isHealthy()) {
      this.output.appendLine('[backend] Already running.');
      return;
    }
    const effectiveDefaultModelsDir = defaultModelsDir || this._defaultModelsDir;
    this._starting = this._startInternal(extensionPath, effectiveDefaultModelsDir).finally(() => {
      this._starting = undefined;
    });
    return this._starting;
  }

  private async _startInternal(extensionPath: string, defaultModelsDir?: string): Promise<void> {
    const cfg = this.config;
    const projectRoot = this.resolveProjectRoot(extensionPath);
    const serverScript = path.join(extensionPath, 'backend', 'server.py');

    if (!fs.existsSync(serverScript)) {
      throw new Error(`Backend server not found at ${serverScript}`);
    }
    const bundledCore = path.join(extensionPath, 'backend', 'ai_core', 'engine.py');
    const hasBundledCore = fs.existsSync(bundledCore);
    const hasProjectEngine = fs.existsSync(path.join(projectRoot, 'src', 'engine.py'));
    if (!hasBundledCore && !hasProjectEngine) {
      throw new Error(
        `Could not find Rit AI engine. Looked for bundled core at "${bundledCore}" and project engine at "${path.join(projectRoot, 'src', 'engine.py')}". ` +
        `Set "ritai.projectRoot" in settings to your Rit AI project folder.`
      );
    }

    const modelDirs = (cfg.modelDirectories || []).map((s) => String(s).trim()).filter(Boolean);
    const explicitDownloadDir = (cfg.downloadModelDirectory && cfg.downloadModelDirectory.trim())
      ? cfg.downloadModelDirectory.trim()
      : '';
    const projectModelsDir = path.join(projectRoot, 'models');
    const candidates = [...(explicitDownloadDir ? [explicitDownloadDir] : []), ...modelDirs];
    if (fs.existsSync(projectModelsDir)) {
      candidates.push(projectModelsDir);
    }
    if (defaultModelsDir) {
      candidates.push(defaultModelsDir);
    }
    const seen = new Set<string>();
    const effectiveModelDirs = candidates.filter((dir) => {
      const normalized = path.resolve(dir).toLowerCase();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
    const downloadDir = explicitDownloadDir || (effectiveModelDirs[0] || '');

    let command: string;
    let args: string[];
    let spawnCwd = projectRoot;

    if (cfg.useWsl) {
      const wslServerScript = winToWslPath(serverScript);
      const wslProjectRoot = winToWslPath(projectRoot);
      const wslModelDirs = effectiveModelDirs.map(winToWslPath).join(';');
      const wslDownloadDir = downloadDir ? winToWslPath(downloadDir) : '';
      let wslPython = cfg.wslPythonPath || '~/ai-proj-venv/bin/python';
      
      // Verify WSL Python exists; fall back to system python3 if not
      try {
        const pythonPath = wslPython.replace(/'/g, `'\\''`);
        const pythonCheckScript = `if ! test -x '${pythonPath}'; then echo 'python3'; else echo '${pythonPath}'; fi`;
        const verifyResult = await new Promise<string>((resolve) => {
          cp.execFile('wsl.exe', ['-d', cfg.wslDistro, '--', 'bash', '-c', pythonCheckScript],
            { timeout: 5000 }, (err, stdout) => {
              resolve(String(stdout || 'python3').trim());
            });
        });
        if (verifyResult && verifyResult !== wslPython) {
          this.output.appendLine(`[backend] Configured WSL Python not found; falling back to: ${verifyResult}`);
          wslPython = verifyResult;
        }
      } catch (e) {
        this.output.appendLine(`[backend] Could not verify WSL Python; using system python3: ${e instanceof Error ? e.message : String(e)}`);
        wslPython = 'python3';
      }

      const parts: string[] = [
        wslCommandToken(wslPython), '-u', shellQuotePosix(wslServerScript),
        '--host', shellQuotePosix(cfg.host),
        '--port', String(cfg.port),
        '--project-root', shellQuotePosix(wslProjectRoot),
      ];
      if (wslModelDirs) {
        parts.push('--model-dirs', shellQuotePosix(wslModelDirs));
      }
      if (wslDownloadDir) {
        parts.push('--models-dir', shellQuotePosix(wslDownloadDir));
      }
      const optEnv = `RITAI_ENABLE_GPU=${cfg.enableGPU ? '1' : '0'} RITAI_GPU_LAYERS=${cfg.gpuLayers} `;
      const bashCmd = `${optEnv}cd ${shellQuotePosix(wslProjectRoot)} && ${parts.join(' ')}`;
      command = 'wsl.exe';
      args = ['-d', cfg.wslDistro, '--', 'bash', '-lc', bashCmd];
      spawnCwd = process.cwd();
      this.output.appendLine(`[backend] Starting (WSL ${cfg.wslDistro}): ${command} ${args.join(' ')}`);
      this.output.appendLine(`[backend] WSL project root: ${wslProjectRoot}`);
    } else {
      command = cfg.pythonPath;
      args = [
        serverScript,
        '--host', cfg.host,
        '--port', String(cfg.port),
        '--project-root', projectRoot,
      ];
      if (effectiveModelDirs.length > 0) {
        args.push('--model-dirs', effectiveModelDirs.join(';'));
      }
      if (downloadDir) {
        args.push('--models-dir', downloadDir);
      }
      this.output.appendLine(`[backend] Starting: ${command} ${args.join(' ')}`);
      this.output.appendLine(`[backend] Project root: ${projectRoot}`);
    }

    const child = cp.spawn(command, args, {
      cwd: spawnCwd,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        LOCAL_AI_PROJECT_ROOT: projectRoot,
        RITAI_ENABLE_GPU: cfg.enableGPU ? '1' : '0',
        RITAI_GPU_LAYERS: String(cfg.gpuLayers),
        RITAI_N_CTX: String(cfg.contextWindow),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.process = child;
    let recentBackendOutput = '';
    let processLaunchError: Error | undefined;
    const captureOutput = (data: Buffer) => {
      const text = formatBackendOutput(data);
      this.output.append(text);
      recentBackendOutput = (recentBackendOutput + text).slice(-4000);
    };

    child.stdout?.on('data', (data: Buffer) => {
      captureOutput(data);
    });
    child.stderr?.on('data', (data: Buffer) => {
      captureOutput(data);
    });
    child.on('error', (err) => {
      processLaunchError = err;
      this.output.appendLine(`[backend] Process error: ${err.message}`);
    });
    child.on('exit', (code, signal) => {
      this.output.appendLine(`[backend] Exited (code=${code}, signal=${signal})`);
      if (this.process === child) {
        this.process = undefined;
      }
    });

    // Wait for health
    const deadline = Date.now() + 20000;
    let lastErr: unknown;
    while (Date.now() < deadline) {
      if (processLaunchError) {
        throw new Error(`Could not start the backend process: ${processLaunchError.message}`);
      }
      if (child.exitCode !== null) {
        const wslHint = cfg.useWsl && child.exitCode === 4294967295
          ? `WSL could not start the "${cfg.wslDistro}" distribution. Check it with "wsl --list --verbose" and open it once from the Start menu if its Linux user has not been created.\n`
          : '';
        const outputDetail = recentBackendOutput.trim()
          ? `\nBackend output:\n${recentBackendOutput.trim()}`
          : '\nNo backend output was produced. Check the "Rit AI" output channel for startup diagnostics.';
        throw new Error(`${wslHint}Backend process exited early with code ${child.exitCode}.${outputDetail}`);
      }
      try {
        if (await this.isHealthy()) {
          this.output.appendLine('[backend] Ready.');
          return;
        }
      } catch (e) {
        lastErr = e;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error(`Backend did not become healthy within 20s. Last error: ${String(lastErr)}`);
  }

  async stop(): Promise<void> {
    const child = this.process;
    if (!child) {
      return;
    }
    this.output.appendLine('[backend] Stopping...');
    // Ask nicely via API first, then kill
    try {
      await this.request('POST', '/shutdown', {});
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 300));
    if (!child.killed && child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    this.process = undefined;
  }

  async isHealthy(): Promise<boolean> {
    try {
      const res = await this.request('GET', '/health');
      return !!res && (res as any).ok === true;
    } catch {
      return false;
    }
  }

  async getStatus(): Promise<BackendStatus> {
    return (await this.request('GET', '/status')) as BackendStatus;
  }

  async listModels(): Promise<{ models: ModelInfo[]; currentModel: string | null; modelDirs?: string[] }> {
    const res = (await this.request('GET', '/models')) as { models: ModelInfo[]; currentModel: string | null; modelDirs?: string[] };
    if (this.config.useWsl && res.modelDirs) {
      res.modelDirs = res.modelDirs.map(wslToWinPath);
    }
    return res;
  }

  async loadModel(filename: string): Promise<{
    ok: boolean;
    currentModel: string;
    gpuActive?: boolean;
    activeGpuLayers?: number;
    optimization?: Record<string, unknown>;
  }> {
    const cfg = this.config;
    const payload: Record<string, unknown> = {
      filename,
      gpuLayers: cfg.enableGPU ? cfg.gpuLayers : 0,
      nCtx: cfg.contextWindow,
    };
    return (await this.request('POST', '/models/load', payload, cfg.requestTimeoutMs)) as {
      ok: boolean;
      currentModel: string;
      gpuActive?: boolean;
      activeGpuLayers?: number;
      optimization?: Record<string, unknown>;
    };
  }

  async getPerformance(): Promise<Record<string, unknown>> {
    return (await this.request('GET', '/performance')) as Record<string, unknown>;
  }

  async refreshModels(): Promise<{ models: string[] }> {
    return (await this.request('POST', '/models/refresh', {})) as { models: string[] };
  }

  async downloadModel(key: string, onProgress: (data: any) => void): Promise<void> {
    const cfg = this.config;
    const payload: any = { key };
    if (cfg.downloadModelDirectory && cfg.downloadModelDirectory.trim()) {
      payload.target_dir = cfg.useWsl
        ? winToWslPath(cfg.downloadModelDirectory.trim())
        : cfg.downloadModelDirectory.trim();
    }
    await this.streamRequest('POST', '/models/download', payload, (event, data) => {
      if (event === 'progress' || event === 'done' || event === 'error') {
        onProgress({ event, ...data });
      }
    });
  }

  async setModelDirectories(dirs: string[]): Promise<{ ok: boolean; modelDirs: string[] }> {
    const cfg = this.config;
    const effectiveDirs = cfg.useWsl ? dirs.map(winToWslPath) : dirs;
    const res = (await this.request('POST', '/models/dirs', { dirs: effectiveDirs })) as { ok: boolean; modelDirs: string[] };
    if (cfg.useWsl && res.modelDirs) {
      res.modelDirs = res.modelDirs.map(wslToWinPath);
    }
    return res;
  }

  async getModelDirectories(): Promise<string[]> {
    const res = (await this.request('GET', '/models/dirs')) as { modelDirs?: string[] };
    const dirs = res.modelDirs || [];
    return this.config.useWsl ? dirs.map(wslToWinPath) : dirs;
  }

  async chat(request: ChatRequest, handlers: StreamHandlers, signal?: { cancelled: boolean }): Promise<void> {
    const cfg = this.config;
    const body = JSON.stringify({
      ...request,
      max_tokens: request.max_tokens ?? cfg.maxTokens,
      temperature: request.temperature ?? cfg.temperature,
      stream: true,
    });

    const url = new URL('/chat', this.baseUrl);
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          },
          timeout: cfg.requestTimeoutMs,
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 400) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (c) => (errBody += c));
            res.on('end', () => reject(new Error(`HTTP ${res.statusCode}: ${errBody}`)));
            return;
          }

          const contentType = String(res.headers['content-type'] || '');
          if (contentType.includes('application/json')) {
            // Non-streaming fallback
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (c) => (raw += c));
            res.on('end', () => {
              try {
                const parsed = JSON.parse(raw);
                if (parsed.error) {
                  handlers.onError(parsed.error);
                } else {
                  if (parsed.text) {
                    handlers.onChunk(parsed.text);
                  }
                  handlers.onDone(parsed.usage);
                }
                resolve();
              } catch (e) {
                reject(e);
              }
            });
            return;
          }

          // SSE stream
          res.setEncoding('utf8');
          let buffer = '';
          let resolved = false;
          const finish = (fn: () => void) => {
            if (resolved) return;
            resolved = true;
            fn();
            resolve();
          };

          res.on('data', (chunk: string) => {
            if (signal?.cancelled) {
              req.destroy();
              finish(() => handlers.onDone(undefined));
              return;
            }
            buffer += chunk;
            buffer = buffer.replace(/\r\n/g, '\n');
            let sepIndex: number;
            while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, sepIndex);
              buffer = buffer.slice(sepIndex + 2);
              this.handleSseFrame(frame, handlers, finish);
            }
          });
          res.on('end', () => {
            if (buffer.trim()) {
              this.handleSseFrame(buffer, handlers, finish);
            }
            finish(() => handlers.onDone(undefined));
          });
          res.on('error', (err) => {
            if (resolved) return;
            resolved = true;
            reject(err);
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('Request timed out'));
      });
      req.on('error', (err) => reject(err));
      req.write(body);
      req.end();
    });
  }

  private handleSseFrame(
    frame: string,
    handlers: StreamHandlers,
    finish: (fn: () => void) => void
  ): void {
    const lines = frame.split('\n');
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) {
      return;
    }
    const dataStr = dataLines.join('\n');
    let data: any;
    try {
      data = JSON.parse(dataStr);
    } catch {
      data = { text: dataStr };
    }

    if (event === 'chunk') {
      if (typeof data.text === 'string') {
        handlers.onChunk(data.text);
      }
    } else if (event === 'done') {
      finish(() => handlers.onDone(data.usage));
    } else if (event === 'error') {
      finish(() => handlers.onError(data.message || data.error || 'Unknown error'));
    }
  }

  toBackendPath(p: string): string {
    return this.config.useWsl ? winToWslPath(p) : p;
  }

  async extractFile(
    filePath: string,
    jobId: string,
    onProgress: (progress: FileExtractionProgress) => void,
    onEvent: (event: string, data: any) => void
  ): Promise<ExtractedContent> {
    if (!(await this.isHealthy())) {
      throw new Error('Backend is not running.');
    }
    let result: ExtractedContent | undefined;
    let cancelled = false;
    let errorMessage: string | undefined;

    await this.streamRequest(
      'POST',
      '/files/extract',
      { file_path: this.toBackendPath(filePath), job_id: jobId },
      (event, data) => {
        if (event === 'progress') {
          onProgress({
            percent: typeof data.percent === 'number' ? data.percent : 0,
            stage: String(data.stage || ''),
          });
        } else if (event === 'complete') {
          result = data as ExtractedContent;
          onProgress({ percent: 100, stage: 'done' });
        } else if (event === 'cancelled') {
          cancelled = true;
          errorMessage = data.message || 'Extraction cancelled.';
        } else if (event === 'error') {
          errorMessage = data.message || 'Extraction failed.';
        }
      }
    );

    if (result) {
      return result;
    }
    throw new Error(errorMessage || (cancelled ? 'Extraction cancelled.' : 'File extraction produced no result.'));
  }

  async cancelExtraction(jobId?: string): Promise<void> {
    try {
      await this.request('POST', '/files/cancel', jobId ? { job_id: jobId } : {});
    } catch {
      // Best-effort cancellation; ignore transport errors.
    }
  }

  async getImageMetadata(imagePath: string): Promise<ImageMetadata> {
    return (await this.request('POST', '/images/metadata', {
      image_path: this.toBackendPath(imagePath),
    })) as ImageMetadata;
  }

  async compressImage(
    imagePath: string,
    options: { target_tokens?: number; quality?: number; max_dimension?: number } = {}
  ): Promise<ImageOperationResult> {
    return (await this.request('POST', '/images/compress', {
      image_path: this.toBackendPath(imagePath),
      ...options,
    })) as ImageOperationResult;
  }

  async resizeImage(
    imagePath: string,
    options: { width?: number; height?: number; quality?: number } = {}
  ): Promise<ImageOperationResult> {
    return (await this.request('POST', '/images/resize', {
      image_path: this.toBackendPath(imagePath),
      ...options,
    })) as ImageOperationResult;
  }

  async convertImage(
    imagePath: string,
    targetFormat: string,
    quality = 85
  ): Promise<ImageOperationResult> {
    return (await this.request('POST', '/images/convert', {
      image_path: this.toBackendPath(imagePath),
      target_format: targetFormat,
      quality,
    })) as ImageOperationResult;
  }

  async scanFileIndex(force = false): Promise<{ ok: boolean; filesIndexed: number }> {
    return (await this.request('POST', '/file-index/scan', { force }, 120000)) as { ok: boolean; filesIndexed: number };
  }

  async findIndexedFiles(pattern?: string, language?: string, maxResults = 500): Promise<Array<{ path: string; size: number; language: string }>> {
    const res = (await this.request('POST', '/file-index/find', { pattern, language, maxResults }, 30000)) as { files?: Array<{ path: string; size: number; language: string }> };
    return res.files || [];
  }

  async readIndexedFile(filePath: string): Promise<{ path: string; content: string; language: string; lines: number }> {
    return (await this.request('POST', '/file-index/read', { path: filePath }, 60000)) as { path: string; content: string; language: string; lines: number };
  }

  async readIndexedFilesBulk(paths: string[], maxTotalChars = 1000000): Promise<{ files: ProjectFileContent[]; missing: string[]; totalChars: number }> {
    return (await this.request('POST', '/file-index/read-bulk', { paths, maxTotalChars }, 120000)) as { files: ProjectFileContent[]; missing: string[]; totalChars: number };
  }

  async resolveFilesForTask(task: string, maxFiles = 20, language?: string): Promise<{ files: Array<{ path: string; score: number; language: string }>; keywords: string[] }> {
    return (await this.request('POST', '/file-index/resolve', { task, maxFiles, language }, 60000)) as { files: Array<{ path: string; score: number; language: string }>; keywords: string[] };
  }

  async scanProject(root?: string, maxFiles = 500): Promise<ProjectInfo> {
    const payload: Record<string, unknown> = { max_files: maxFiles };
    if (root) {
      payload.root = this.toBackendPath(root);
    }
    return (await this.request('POST', '/project/scan', payload, 90000)) as ProjectInfo;
  }

  async getProjectFiles(fileType?: string, root?: string): Promise<ProjectFileEntry[]> {
    const params = new URLSearchParams();
    if (fileType) params.set('file_type', fileType);
    if (root) params.set('root', this.toBackendPath(root));
    const res = (await this.request('GET', `/project/files?${params.toString()}`, undefined, 60000)) as {
      files: ProjectFileEntry[];
    };
    return res.files || [];
  }

  async readProjectFiles(
    paths: string[],
    root?: string
  ): Promise<{ files: ProjectFileContent[]; errors: Array<{ path: string; error: string }>; total_tokens_estimate: number }> {
    const payload: Record<string, unknown> = { files: paths };
    if (root) payload.root = this.toBackendPath(root);
    return (await this.request('POST', '/project/read', payload, 60000)) as {
      files: ProjectFileContent[];
      errors: Array<{ path: string; error: string }>;
      total_tokens_estimate: number;
    };
  }

  async getProjectInfo(root?: string): Promise<Record<string, unknown>> {
    const params = root ? `?root=${encodeURIComponent(this.toBackendPath(root))}` : '';
    return (await this.request('GET', `/project/info${params}`)) as Record<string, unknown>;
  }

  async runAgent(
    operation: string,
    payload: Record<string, unknown> = {},
    timeoutMs = this.config.requestTimeoutMs
  ): Promise<AgentRunResult> {
    return (await this.request('POST', '/agent/run', { operation, ...payload }, timeoutMs)) as AgentRunResult;
  }

  async applyAgentChanges(changes: FileChange[], projectRoot: string): Promise<{ ok: boolean; applied: string[]; count: number }> {
    return (await this.request('POST', '/agent/apply-changes', {
      changes: changes.map((c) => ({
        path: this.config.useWsl ? winToWslPath(c.path) : c.path,
        content: c.content,
      })),
      project_root: this.config.useWsl ? winToWslPath(projectRoot) : projectRoot,
    }, 60000)) as { ok: boolean; applied: string[]; count: number };
  }

  async request(method: string, p: string, body?: unknown, timeoutMs = 30000): Promise<unknown> {
    const url = new URL(p, this.baseUrl);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          method,
          headers: payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {},
          timeout: timeoutMs,
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 400) {
              reject(new Error(`HTTP ${res.statusCode}: ${raw}`));
              return;
            }
            if (!raw) {
              resolve(undefined);
              return;
            }
            try {
              resolve(JSON.parse(raw));
            } catch {
              resolve(raw);
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('Request timed out')));
      req.on('error', reject);
      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  private async streamRequest(
    method: string,
    p: string,
    body: unknown,
    onEvent: (event: string, data: any) => void
  ): Promise<void> {
    const url = new URL(p, this.baseUrl);
    const payload = JSON.stringify(body);
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: 0,
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 400) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (c) => (errBody += c));
            res.on('end', () => reject(new Error(`HTTP ${res.statusCode}: ${errBody}`)));
            return;
          }
          res.setEncoding('utf8');
          let buffer = '';
          res.on('data', (chunk: string) => {
            buffer += chunk;
            buffer = buffer.replace(/\r\n/g, '\n');
            let sepIndex: number;
            while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, sepIndex);
              buffer = buffer.slice(sepIndex + 2);
              const lines = frame.split('\n');
              let event = 'message';
              const dataLines: string[] = [];
              for (const line of lines) {
                if (line.startsWith('event:')) event = line.slice(6).trim();
                else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
              }
              if (dataLines.length === 0) continue;
              const raw = dataLines.join('\n');
              let data: any;
              try { data = JSON.parse(raw); } catch { data = { raw }; }
              onEvent(event, data);
            }
          });
          res.on('end', () => resolve());
          res.on('error', reject);
        }
      );
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
  }
}
