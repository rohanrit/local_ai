import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { BackendClient } from './backendClient';
import {
  AttachmentDetails,
  ChatMessage,
  ExtensionToWebviewMessage,
  ExtractedContent,
  ImageMetadata,
  ImageOperationResult,
  ProjectFileContent,
  ProjectInfo,
  WebviewToExtensionMessage,
} from './types';

const DOCUMENT_EXTS = new Set(['.pdf', '.docx', '.doc', '.txt', '.md', '.json', '.csv', '.log', '.xml',
  '.yaml', '.yml', '.html', '.css', '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.h',
  '.cs', '.go', '.rs', '.php', '.rb', '.sh', '.ps1', '.sql', '.toml', '.ini', '.cfg', '.bat', '.rtf', '.xlsx']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.webp', '.gif', '.heic', '.avif', '.svg']);
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_CONTEXT_CHARS = 60000;

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ritai.chatView';

  private view?: vscode.WebviewView;
  private messages: ChatMessage[] = [];
  private currentAbort: { cancelled: boolean } | null = null;
  private attachedFile: AttachmentDetails | null = null;
  private activeExtractionJob: string | null = null;
  private processedImagePath: string | undefined;
  private projectPanelVisible = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly backend: BackendClient,
    private readonly output: vscode.OutputChannel
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (msg: WebviewToExtensionMessage) => {
      try {
        await this.handleMessage(msg);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.output.appendLine(`[chat] Error: ${message}`);
        this.post({ type: 'error', text: message });
      }
    });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.pushStatus();
        void this.pushModels();
        this.pushAttachment();
        this.post({ type: 'projectPanel', visible: this.projectPanelVisible });
      }
    });
  }

  async handleMessage(msg: WebviewToExtensionMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        await this.ensureBackend();
        await this.pushStatus();
        await this.pushModels();
        this.pushAttachment();
        this.post({ type: 'projectPanel', visible: this.projectPanelVisible });
        break;
      case 'sendMessage':
        await this.sendChat(msg.text);
        break;
      case 'clearChat':
        this.messages = [];
        this.post({ type: 'info', text: 'Chat cleared.' });
        break;
      case 'selectModel':
        await this.selectModel(msg.filename);
        break;
      case 'downloadModel':
        await this.downloadModel(msg.key);
        break;
      case 'refreshModels':
        await this.pushModels();
        await this.pushStatus();
        break;
      case 'stopGeneration':
        this.stopGeneration();
        break;
      case 'attachFile':
        await this.pickAttachment('file');
        break;
      case 'pickImage':
        await this.pickAttachment('image');
        break;
      case 'clearAttachment':
        this.clearAttachment();
        this.post({ type: 'info', text: 'Attachment removed.' });
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', 'ritai');
        break;
      case 'addModelDirectory':
        await vscode.commands.executeCommand('ritai.addModelDirectory');
        break;
      case 'extractDocument':
        await this.attachDocument(msg.path);
        break;
      case 'cancelExtraction':
        await this.cancelExtraction();
        break;
      case 'processImage':
        await this.processImage(msg.operation, msg.options || {});
        break;
      case 'scanProject':
      case 'toggleProjectPanel':
        await this.toggleProjectPanel();
        break;
      case 'closeProjectPanel':
        this.projectPanelVisible = false;
        this.post({ type: 'projectPanel', visible: false });
        break;
      case 'readProjectFiles':
        await this.addProjectFilesToContext(msg.paths || []);
        break;
      case 'previewProjectFile':
        await this.previewProjectFile(msg.path);
        break;
      case 'findFiles':
        await this.findFiles(msg.pattern, msg.language, msg.maxResults);
        break;
      case 'readFilesBulk':
        await this.readFilesBulk(msg.paths || []);
        break;
      case 'resolveFilesForTask':
        await this.resolveFilesForTask(msg.task, msg.maxFiles, msg.language);
        break;
      case 'applyEditorChanges':
        await this.applyEditorChanges(msg.changes || [], msg.preview);
        break;
      case 'setupGpu':
        await vscode.commands.executeCommand('ritai.setupGPU');
        break;
      default:
        break;
    }
  }

  private async ensureBackend(): Promise<void> {
    const cfg = this.backend.config;
    if (!cfg.autoStart) {
      return;
    }
    if (await this.backend.isHealthy()) {
      return;
    }
    this.post({ type: 'modelStatus', state: 'loading', text: 'Starting Rit AI backend...' });
    try {
      await this.backend.start(this.extensionUri.fsPath);
      this.post({ type: 'modelStatus', state: 'ready', text: 'Backend ready.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'modelStatus', state: 'error', text: `Backend failed to start: ${message}` });
      this.post({ type: 'error', text: `Backend failed to start: ${message}` });
    }
  }

  async pushStatus(): Promise<void> {
    try {
      if (!(await this.backend.isHealthy())) {
        this.post({ type: 'status', status: null, error: 'Backend not running.' });
        this.post({ type: 'modelStatus', state: 'error', text: 'Backend not running.' });
        return;
      }
      const status = await this.backend.getStatus();
      this.post({ type: 'status', status });
      if (status.currentModel) {
        this.post({ type: 'modelStatus', state: 'ready', text: `Model loaded: ${status.currentModel}` });
      }
      if (status.engineError) {
        this.post({ type: 'error', text: `Backend engine error: ${status.engineError}` });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'status', status: null, error: message });
    }
  }

  async pushModels(): Promise<void> {
    try {
      if (!(await this.backend.isHealthy())) {
        return;
      }
      const res = await this.backend.listModels();
      this.post({ type: 'models', models: res.models, currentModel: res.currentModel, modelDirs: res.modelDirs || [] });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Failed to list models: ${message}` });
    }
  }

  private pushAttachment(): void {
    if (this.attachedFile) {
      this.post({
        type: 'attachment',
        name: this.attachedFile.name,
        path: this.attachedFile.path,
        kind: this.attachedFile.kind === 'project' ? 'file' : this.attachedFile.kind,
        details: this.attachedFile,
      });
    } else {
      this.post({ type: 'attachmentCleared' });
    }
  }

  async selectModel(filename: string): Promise<void> {
    await this.ensureBackend();
    this.post({ type: 'modelStatus', state: 'loading', text: `Loading model: ${filename}...` });
    try {
      const res = await this.backend.loadModel(filename);
      const gpuNote = res.gpuActive
        ? (res.activeGpuLayers === -1 || res.activeGpuLayers === 2147483647 ? ' | Full GPU' : ` | GPU layers: ${res.activeGpuLayers}`)
        : ' | CPU';
      this.post({ type: 'modelStatus', state: 'ready', text: `Model loaded: ${res.currentModel}${gpuNote}` });
      await this.pushStatus();
      if (res.optimization && typeof res.optimization.reason === 'string' && !res.gpuActive) {
        this.post({ type: 'info', text: `GPU status: ${res.optimization.reason}` });
      }
      await this.pushModels();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'modelStatus', state: 'error', text: `Failed to load model: ${message}` });
      this.post({ type: 'error', text: `Failed to load model: ${message}` });
    }
  }

  async downloadModel(key: string): Promise<void> {
    await this.ensureBackend();
    this.post({ type: 'downloadProgress', key, percent: 0, status: 'starting' });
    try {
      await this.backend.downloadModel(key, (data) => {
        if (data.event === 'progress') {
          this.post({
            type: 'downloadProgress',
            key,
            percent: typeof data.percent === 'number' ? data.percent : 0,
            speed: data.speed,
            eta: data.eta,
            status: data.status || 'downloading',
          });
        } else if (data.event === 'done') {
          this.post({ type: 'downloadDone', key, ok: true });
        } else if (data.event === 'error') {
          this.post({ type: 'downloadDone', key, ok: false, error: data.message || 'Download failed' });
        }
      });
      await this.pushModels();
      await this.pushStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'downloadDone', key, ok: false, error: message });
    }
  }

  async pickAttachment(kind: 'file' | 'image'): Promise<void> {
    const filters: { [name: string]: string[] } = kind === 'image'
      ? { Images: ['png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp'] }
      : {
          'Supported files': ['pdf', 'docx', 'doc', 'txt', 'md', 'py', 'js', 'ts', 'tsx', 'jsx', 'json', 'csv', 'log',
            'xml', 'yaml', 'yml', 'html', 'css', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'php', 'rb', 'sh', 'ps1',
            'sql', 'png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp'],
          'All files': ['*'],
        };
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: kind === 'image' ? 'Attach Image' : 'Attach File / Document',
      filters,
    });
    if (!uris || uris.length === 0) {
      return;
    }
    const filePath = uris[0].fsPath;
    if (kind === 'image' || IMAGE_EXTS.has(path.extname(filePath).toLowerCase())) {
      await this.attachImage(filePath);
    } else {
      await this.attachDocument(filePath);
    }
  }

  /** Attach an image with metadata, OCR and thumbnail preview. */
  async attachImage(filePath: string): Promise<void> {
    const name = path.basename(filePath);
    this.processedImagePath = undefined;
    this.attachedFile = { name, path: filePath, kind: 'image', status: 'extracting' };
    this.pushAttachment();

    try {
      await this.ensureBackend();
      if (!(await this.backend.isHealthy())) {
        throw new Error('Backend is not running.');
      }
      const meta: ImageMetadata = await this.backend.getImageMetadata(filePath);
      const ocrText = meta.ocr_text || undefined;
      this.attachedFile = {
        name,
        path: filePath,
        kind: 'image',
        content: ocrText,
        ocrText,
        metadata: meta,
        thumbnailDataUrl: meta.thumbnail_data_url,
        status: 'ready',
      };
      this.pushAttachment();
      this.post({ type: 'info', text: `Image attached: ${name} (${meta.dimensions.width}x${meta.dimensions.height})${meta.ocr_error ? ' - ' + meta.ocr_error : ''}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.attachedFile = { name, path: filePath, kind: 'image', status: 'ready' };
      this.pushAttachment();
      this.post({ type: 'info', text: `Image attached: ${name} (metadata unavailable: ${message})` });
    }
  }

  /** Extract document/image text with streaming OCR progress from backend. */
  async attachDocument(filePath?: string): Promise<void> {
    if (!filePath) {
      const uris = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: 'Attach Document',
        filters: {
          'Documents & Code': ['pdf', 'docx', 'doc', 'txt', 'md', 'json', 'csv', 'log', 'xml', 'yaml', 'yml',
            'html', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'sql',
            'png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp'],
          'All files': ['*'],
        },
      });
      if (!uris || uris.length === 0) {
        return;
      }
      filePath = uris[0].fsPath;
    }

    if (!fs.existsSync(filePath)) {
      this.post({ type: 'error', text: `File not found: ${filePath}` });
      return;
    }
    const size = fs.statSync(filePath).size;
    if (size > MAX_ATTACHMENT_BYTES) {
      this.post({ type: 'error', text: `File is ${(size / (1024 * 1024)).toFixed(1)} MB, exceeding the 25 MB limit.` });
      return;
    }

    const name = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isImage = IMAGE_EXTS.has(ext);
    this.processedImagePath = undefined;

    await this.ensureBackend();
    if (!(await this.backend.isHealthy())) {
      // Offline fallback for plain text files only
      if (DOCUMENT_EXTS.has(ext) && !['.pdf', '.docx', '.doc', '.xlsx', '.rtf'].includes(ext) && !isImage) {
        try {
          const content = fs.readFileSync(filePath, 'utf8');
          this.attachedFile = {
            name, path: filePath, kind: 'file',
            content: content.slice(0, MAX_CONTEXT_CHARS),
            status: 'ready',
          };
          this.pushAttachment();
          this.post({ type: 'info', text: `File attached locally: ${name}` });
        } catch (err) {
          this.post({ type: 'error', text: `Could not read file: ${String(err)}` });
        }
      } else {
        this.post({ type: 'error', text: 'Backend is not running. Start it before attaching documents or images.' });
      }
      return;
    }

    const jobId = `extract_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    this.activeExtractionJob = jobId;
    this.attachedFile = { name, path: filePath, kind: isImage ? 'image' : 'file', status: 'extracting' };
    this.pushAttachment();
    this.post({ type: 'extractionProgress', percent: 0, stage: 'starting' });

    try {
      const result: ExtractedContent = await this.backend.extractFile(
        filePath,
        jobId,
        (progress) => this.post({ type: 'extractionProgress', percent: progress.percent, stage: progress.stage }),
        () => undefined
      );
      const text = result.text || '';
      const trimmed = text.length > MAX_CONTEXT_CHARS
        ? text.slice(0, MAX_CONTEXT_CHARS) + `\n\n[Extracted text truncated to ${MAX_CONTEXT_CHARS} characters]`
        : text;

      let thumbnailDataUrl: string | undefined;
      let imageMeta: ImageMetadata | undefined;
      if (isImage) {
        try {
          imageMeta = await this.backend.getImageMetadata(filePath);
          thumbnailDataUrl = imageMeta.thumbnail_data_url;
        } catch {
          // Thumbnail is optional.
        }
      }

      this.attachedFile = {
        name,
        path: filePath,
        kind: isImage ? 'image' : 'file',
        content: trimmed,
        ocrText: isImage ? trimmed : undefined,
        metadata: imageMeta || result,
        thumbnailDataUrl,
        status: 'ready',
      };
      this.pushAttachment();
      const pages = result.meta && typeof result.meta.text_pages === 'number'
        ? ` (${result.meta.text_pages} text, ${result.meta.ocr_pages || 0} OCR pages)` : '';
      this.post({
        type: 'info',
        text: `Extracted ${name}${pages}: ${text.length} characters${result.ocr_error ? ' - ' + result.ocr_error : ''}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.attachedFile = null;
      this.pushAttachment();
      this.post({ type: 'error', text: `Could not extract ${name}: ${message}` });
    } finally {
      if (this.activeExtractionJob === jobId) {
        this.activeExtractionJob = null;
      }
    }
  }

  async cancelExtraction(): Promise<void> {
    if (!this.activeExtractionJob) {
      return;
    }
    await this.backend.cancelExtraction(this.activeExtractionJob);
    this.activeExtractionJob = null;
    this.post({ type: 'info', text: 'Extraction cancelled.' });
  }

  async processImage(
    operation: 'compress' | 'resize' | 'convert',
    options: Record<string, unknown>
  ): Promise<void> {
    if (!this.attachedFile || this.attachedFile.kind !== 'image') {
      this.post({ type: 'error', text: 'Attach an image first.' });
      return;
    }
    await this.ensureBackend();
    const imagePath = this.attachedFile.path;
    this.post({ type: 'info', text: `Processing image (${operation})...` });
    try {
      let result: ImageOperationResult;
      if (operation === 'compress') {
        result = await this.backend.compressImage(imagePath, {
          target_tokens: options.target_tokens ? Number(options.target_tokens) : 500,
          quality: options.quality ? Number(options.quality) : 75,
        });
      } else if (operation === 'resize') {
        result = await this.backend.resizeImage(imagePath, {
          width: options.width ? Number(options.width) : undefined,
          height: options.height ? Number(options.height) : undefined,
          quality: options.quality ? Number(options.quality) : 85,
        });
      } else {
        result = await this.backend.convertImage(imagePath, String(options.target_format || 'webp'),
          options.quality ? Number(options.quality) : 85);
      }

      const outputPath = (result as ImageOperationResult & { output_path?: string }).output_path;
      if (outputPath) {
        this.processedImagePath = outputPath;
      }
      const updated: AttachmentDetails = {
        ...this.attachedFile,
        thumbnailDataUrl: result.thumbnail_data_url || this.attachedFile.thumbnailDataUrl,
        metadata: { ...(this.attachedFile.metadata as object || {}), ...result },
        status: 'ready',
      };
      this.attachedFile = updated;
      this.pushAttachment();
      this.post({ type: 'imageOperationDone', result, details: updated });
      this.post({ type: 'info', text: `Image ${operation} complete.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Image ${operation} failed: ${message}` });
    }
  }

  private getWorkspaceRoot(): string | undefined {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) {
      for (const f of folders) {
        if (fs.existsSync(path.join(f.uri.fsPath, 'src', 'engine.py'))) {
          return f.uri.fsPath;
        }
      }
      return folders[0].uri.fsPath;
    }
    return path.resolve(this.extensionUri.fsPath, '..');
  }

  async toggleProjectPanel(): Promise<void> {
    await this.reveal();
    if (this.projectPanelVisible) {
      this.projectPanelVisible = false;
      this.post({ type: 'projectPanel', visible: false });
      return;
    }
    await this.ensureBackend();
    if (!(await this.backend.isHealthy())) {
      this.post({ type: 'error', text: 'Backend is not running. Start it before browsing project files.' });
      return;
    }
    this.projectPanelVisible = true;
    this.post({ type: 'projectPanel', visible: true });
    this.post({ type: 'projectScanning' });
    try {
      const tree: ProjectInfo = await this.backend.scanProject(this.getWorkspaceRoot());
      this.post({ type: 'projectTree', tree });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Project scan failed: ${message}` });
      this.projectPanelVisible = false;
      this.post({ type: 'projectPanel', visible: false });
    }
  }

  async addProjectFilesToContext(paths: string[]): Promise<void> {
    if (!paths || paths.length === 0) {
      this.post({ type: 'info', text: 'Select at least one file first.' });
      return;
    }
    await this.ensureBackend();
    try {
      const res = await this.backend.readProjectFiles(paths, this.getWorkspaceRoot());
      if (!res.files || res.files.length === 0) {
        this.post({ type: 'error', text: 'No files could be read.' });
        return;
      }
      const combined = res.files.map(
        (f) => `# ${f.path} (${f.language || 'text'}, ${f.lines || 0} lines)\n\`\`\`${f.language || ''}\n${f.content}\n\`\`\``
      ).join('\n\n');
      const contextText = combined.length > MAX_CONTEXT_CHARS
        ? combined.slice(0, MAX_CONTEXT_CHARS) + `\n\n[Project context truncated to ${MAX_CONTEXT_CHARS} characters]`
        : combined;
      this.processedImagePath = undefined;
      this.attachedFile = {
        name: `${res.files.length} project file${res.files.length > 1 ? 's' : ''}`,
        path: this.getWorkspaceRoot() || '',
        kind: 'project',
        content: contextText,
        metadata: { files: res.files, count: res.files.length },
        status: 'ready',
      };
      this.projectPanelVisible = false;
      this.post({ type: 'projectPanel', visible: false });
      this.pushAttachment();
      this.post({
        type: 'projectFiles',
        files: res.files,
        errors: res.errors,
        total_tokens_estimate: res.total_tokens_estimate,
      });
      this.post({
        type: 'info',
        text: `${res.files.length} files added to chat context (~${res.total_tokens_estimate} tokens).`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Failed to read project files: ${message}` });
    }
  }

  async previewProjectFile(filePath: string): Promise<void> {
    await this.ensureBackend();
    try {
      // Prefer fast index read, fall back to project read
      try {
        const indexed = await this.backend.readIndexedFile(filePath);
        this.post({ type: 'projectFilePreview', path: indexed.path, content: indexed.content.slice(0, 30000), language: indexed.language, lines: indexed.lines });
        return;
      } catch {
        // fallback
      }
      const res = await this.backend.readProjectFiles([filePath], this.getWorkspaceRoot());
      const file = res.files[0];
      if (!file) {
        this.post({ type: 'error', text: res.errors?.[0]?.error || `Could not read ${filePath}` });
        return;
      }
      this.post({
        type: 'projectFilePreview',
        path: file.path,
        content: file.content.slice(0, 30000),
        language: file.language,
        lines: file.lines,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Failed to preview file: ${message}` });
    }
  }

  async findFiles(pattern?: string, language?: string, maxResults = 500): Promise<void> {
    await this.ensureBackend();
    try {
      // ensure index exists
      try { await this.backend.scanFileIndex(false); } catch { /* ignore */ }
      const files = await this.backend.findIndexedFiles(pattern, language, maxResults);
      this.post({ type: 'fileIndexResults', files, query: pattern || '' });
      if (!files.length) {
        this.post({ type: 'info', text: `No files found${pattern ? ` for "${pattern}"` : ''}.` });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `File search failed: ${message}` });
    }
  }

  async readFilesBulk(paths: string[]): Promise<void> {
    const cleaned = paths.map((p) => String(p || '').trim()).filter(Boolean);
    if (!cleaned.length) {
      this.post({ type: 'error', text: 'No files selected.' });
      return;
    }
    await this.ensureBackend();
    try {
      const res = await this.backend.readIndexedFilesBulk(cleaned, 1000000);
      if (!res.files.length) {
        this.post({ type: 'error', text: 'No files could be read.' });
        return;
      }
      this.attachedFile = {
        name: `${res.files.length} project file(s)`,
        path: res.files.map((f) => f.path).join(', '),
        kind: 'project',
        content: this.composeProjectContext(res.files),
        metadata: { files: res.files, count: res.files.length },
        status: 'ready',
      };
      this.pushAttachment();
      const missingNote = res.missing?.length ? ` (${res.missing.length} missing)` : '';
      this.post({ type: 'info', text: `Added ${res.files.length} file(s) to context${missingNote}.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Failed to read files: ${message}` });
    }
  }

  private composeProjectContext(files: ProjectFileContent[]): string {
    const combined = files.map(
      (f) => `# ${f.path} (${f.language || 'text'}, ${f.lines || 0} lines)\n\`\`\`${f.language || ''}\n${f.content}\n\`\`\``
    ).join('\n\n');
    return combined.length > MAX_CONTEXT_CHARS
      ? combined.slice(0, MAX_CONTEXT_CHARS) + `\n\n[Project context truncated to ${MAX_CONTEXT_CHARS} characters]`
      : combined;
  }

  async resolveFilesForTask(task: string, maxFiles = 20, language?: string): Promise<void> {
    const t = String(task || '').trim();
    if (!t) {
      this.post({ type: 'error', text: 'Task description is required.' });
      return;
    }
    await this.ensureBackend();
    try {
      try { await this.backend.scanFileIndex(false); } catch { /* ignore */ }
      const res = await this.backend.resolveFilesForTask(t, maxFiles, language);
      this.post({ type: 'filesResolvedForTask', files: res.files || [], keywords: res.keywords || [], task: t });
      if (!res.files?.length) {
        this.post({ type: 'info', text: 'No matching files found for the task.' });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'error', text: `Failed to resolve files: ${message}` });
    }
  }

  async applyEditorChanges(changes: import('./types').FileChange[], preview = false): Promise<void> {
    if (!Array.isArray(changes) || changes.length === 0) {
      this.post({ type: 'error', text: 'No changes to apply.' });
      return;
    }
    try {
      const workspaceRoot = this.getWorkspaceRoot();
      if (!workspaceRoot) {
        this.post({ type: 'error', text: 'No workspace folder open.' });
        return;
      }
      if (preview) {
        const confirm = await vscode.window.showWarningMessage(
          `Apply ${changes.length} file change(s) from Rit AI?`,
          { modal: true },
          'Apply',
          'Cancel'
        );
        if (confirm !== 'Apply') {
          this.post({ type: 'editorChangesApplied', ok: false, applied: [], error: 'Cancelled by user.' });
          return;
        }
      }

      const edit = new vscode.WorkspaceEdit();
      const applied: string[] = [];
      for (const change of changes) {
        const relOrAbs = String(change.path || '').trim();
        if (!relOrAbs) continue;
        const absPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(workspaceRoot, relOrAbs);
        const uri = vscode.Uri.file(absPath);
        if (change.changeType === 'delete') {
          edit.deleteFile(uri, { ignoreIfNotExists: true });
          applied.push(relOrAbs);
          continue;
        }
        const content = String(change.content ?? '');
        try {
          await vscode.workspace.fs.stat(uri);
          // existing file: replace full content
          const doc = await vscode.workspace.openTextDocument(uri);
          const fullRange = new vscode.Range(
            doc.positionAt(0),
            doc.positionAt(doc.getText().length)
          );
          edit.replace(uri, fullRange, content);
        } catch {
          // new file
          edit.createFile(uri, { overwrite: true, ignoreIfExists: false });
          edit.insert(uri, new vscode.Position(0, 0), content);
        }
        applied.push(relOrAbs);
      }

      const ok = await vscode.workspace.applyEdit(edit);
      if (!ok) {
        this.post({ type: 'editorChangesApplied', ok: false, applied: [], error: 'VS Code rejected the edit.' });
        return;
      }

      // Save modified docs and show the first changed file in editor
      let firstDoc: vscode.TextDocument | undefined;
      for (const change of changes) {
        const relOrAbs = String(change.path || '').trim();
        if (!relOrAbs || change.changeType === 'delete') continue;
        const absPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(workspaceRoot, relOrAbs);
        const uri = vscode.Uri.file(absPath);
        try {
          const doc = await vscode.workspace.openTextDocument(uri);
          await doc.save();
          if (!firstDoc) firstDoc = doc;
        } catch { /* ignore */ }
      }
      if (firstDoc) {
        await vscode.window.showTextDocument(firstDoc, { preview: false });
      }

      this.post({ type: 'editorChangesApplied', ok: true, applied });
      this.post({ type: 'info', text: `Applied ${applied.length} file change(s) in editor.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'editorChangesApplied', ok: false, applied: [], error: message });
      this.post({ type: 'error', text: `Failed to apply changes: ${message}` });
    }
  }

  clearAttachment(): void {
    this.attachedFile = null;
    this.activeExtractionJob = null;
    this.processedImagePath = undefined;
    this.pushAttachment();
  }

  async sendChat(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }

    await this.ensureBackend();
    if (!(await this.backend.isHealthy())) {
      this.post({ type: 'error', text: 'Backend is not running. Use "Rit AI: Start Backend" or check settings.' });
      return;
    }

    let documentText: string | undefined;
    let documentName: string | undefined;
    let imagePath: string | undefined;

    if (this.attachedFile) {
      documentName = this.attachedFile.name;
      if (this.attachedFile.kind === 'image') {
        imagePath = this.processedImagePath || this.backend.toBackendPath(this.attachedFile.path);
        if (this.attachedFile.content) {
          documentText = this.attachedFile.content;
        }
      } else if (this.attachedFile.content) {
        documentText = this.attachedFile.content;
      } else {
        documentText = `__FILE_PATH__:${this.backend.toBackendPath(this.attachedFile.path)}`;
      }
    }

    this.messages.push({ role: 'user', content: trimmed });

    const maxHistory = 12;
    const history = this.messages.slice(-maxHistory);

    this.post({ type: 'chatStart' });
    this.currentAbort = { cancelled: false };
    const abort = this.currentAbort;

    let assistantText = '';
    try {
      await this.backend.chat(
        {
          messages: history,
          stream: true,
          document_text: documentText,
          document_name: documentName,
          image_path: imagePath,
        },
        {
          onChunk: (chunk) => {
            assistantText += chunk;
            this.post({ type: 'chatChunk', text: chunk });
          },
          onDone: (usage) => {
            if (assistantText.trim()) {
              this.messages.push({ role: 'assistant', content: assistantText });
            }
            this.post({ type: 'chatEnd', usage });
          },
          onError: (error) => {
            this.post({ type: 'chatEnd', error });
          },
        },
        abort
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.post({ type: 'chatEnd', error: message });
    } finally {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
      }
    }
  }

  stopGeneration(): void {
    if (this.currentAbort) {
      this.currentAbort.cancelled = true;
      this.post({ type: 'info', text: 'Stopping generation...' });
      void this.backend.request('POST', '/chat/stop', {}).catch(() => undefined);
    }
    if (this.activeExtractionJob) {
      void this.cancelExtraction();
    }
  }

  async askWithPrompt(prompt: string): Promise<void> {
    await this.reveal();
    await this.sendChat(prompt);
  }

  async reveal(): Promise<void> {
    if (this.view) {
      this.view.show?.(true);
    } else {
      await vscode.commands.executeCommand('ritai.chatView.focus');
    }
  }

  post(message: ExtensionToWebviewMessage): void {
    void this.view?.webview.postMessage(message);
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.css'));
    const nonce = getNonce();

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data: https:;" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Rit AI</title>
</head>
<body>
  <div class="app">
    <header class="header">
      <div class="title-row">
        <div class="title">Rit AI</div>
        <div class="status-pill" id="statusPill" title="Backend status">offline</div>
      </div>
      <div class="subtitle" id="statusText">Connecting...</div>
    </header>

    <nav class="tab-bar" id="tabBar">
      <button class="tab-btn active" data-tab="chat">Chat</button>
      <button class="tab-btn" data-tab="agent">Agent</button>
      <button class="tab-btn" data-tab="tasks">Tasks</button>
      <button class="tab-btn" data-tab="history">History</button>
      <button class="tab-btn" data-tab="models">Models</button>
    </nav>

    <section class="tab-content active" id="tab-chat">
      <main id="messages" class="messages" aria-live="polite">
        <div class="empty" id="emptyState">
          <div class="empty-title">Chat with your local model</div>
          <div class="empty-hint">Ask a question, attach files/images, or use Agent to auto-find and edit project files.</div>
        </div>
      </main>

      <footer class="composer">
        <div class="attachment-card" id="attachmentCard" style="display:none;">
          <div class="attachment-header">
            <span class="attachment-title" id="attachmentTitle"></span>
            <button id="removeAttachmentBtn" class="btn icon" title="Remove attachment">&#10005;</button>
          </div>
          <div class="attachment-progress" id="attachmentProgress" style="display:none;">
            <div class="progress-bar"><div class="progress-fill" id="extractionProgressFill"></div></div>
            <div class="progress-text" id="extractionProgressText"></div>
            <button id="cancelExtractionBtn" class="btn danger" title="Cancel extraction">Cancel</button>
          </div>
          <div class="attachment-preview" id="attachmentPreview" style="display:none;">
            <img id="attachmentThumb" alt="Image preview" />
            <div class="image-actions" id="imageActions">
              <button id="imgCompressBtn" class="btn secondary" title="Compress image for LLM context">Compress</button>
              <button id="imgResizeBtn" class="btn secondary" title="Resize image">Resize</button>
              <button id="imgConvertBtn" class="btn secondary" title="Convert image format">Convert</button>
            </div>
          </div>
          <div class="attachment-meta" id="attachmentMeta"></div>
          <div class="attachment-ocr" id="attachmentOcr" style="display:none;"></div>
        </div>
        <div class="composer-row">
          <textarea id="input" class="input" rows="3" placeholder="Ask something... (Ctrl+Enter to send)"></textarea>
        </div>
        <div class="composer-actions">
          <div class="left-actions">
            <button id="attachBtn" class="btn secondary" title="Attach a document or file for context">Attach</button>
            <button id="imageBtn" class="btn secondary" title="Attach an image (OCR + processing)">Image</button>
            <button id="projectBtn" class="btn secondary" title="Browse/search project files">Project</button>
          </div>
          <div class="right-actions">
            <button id="stopBtn" class="btn danger" title="Stop generation" style="display:none;">Stop</button>
            <button id="sendBtn" class="btn primary" title="Send (Ctrl+Enter)">Send</button>
          </div>
        </div>
      </footer>
    </section>

    <section class="tab-content" id="tab-agent" style="display:none;">
      <div class="panel agent-panel">
        <div class="panel-title-row">Agent Mode (project-aware)</div>
        <div class="hint">Describe a task. Rit AI will find relevant files automatically (no manual selection), load them into context, and help apply edits in the editor.</div>
        <label class="label" for="agentTaskInput">Task</label>
        <textarea id="agentTaskInput" class="input" rows="4" placeholder="e.g. Fix the bug in chat streaming and update error handling"></textarea>
        <div class="row-inline agent-actions">
          <button id="agentResolveBtn" class="btn secondary" title="Find relevant files for this task">Find Files</button>
          <button id="agentLoadBtn" class="btn secondary" title="Load resolved files into chat context">Load Files</button>
          <button id="agentRunBtn" class="btn primary" title="Send task with loaded context to model">Run Agent</button>
        </div>
        <div class="row-inline agent-actions">
          <button id="agentApplyBtn" class="btn secondary" title="Apply code blocks from latest assistant response to editor">Apply Last Code to Editor</button>
          <button id="agentClearResolvedBtn" class="btn ghost" title="Clear resolved file list">Clear</button>
        </div>
        <div class="label">Resolved files</div>
        <div id="agentResolvedFiles" class="file-list">No files resolved yet.</div>
        <div class="label">Agent notes</div>
        <div id="agentNotes" class="agent-notes">Ready.</div>
      </div>
    </section>

    <section class="tab-content" id="tab-tasks" style="display:none;">
      <div class="panel">
        <div class="panel-title-row">Tasks</div>
        <div class="hint">Active and recent agent tasks. Use the Agent tab to start a project-wide task without manual file selection.</div>
        <div id="tasksList" class="file-list">No tasks started yet.</div>
      </div>
    </section>

    <section class="tab-content" id="tab-history" style="display:none;">
      <div class="panel">
        <div class="panel-title-row">History / Applied Changes</div>
        <div class="hint">Recent editor changes applied by Rit AI in this session.</div>
        <div id="historyList" class="file-list">No changes applied yet.</div>
      </div>
    </section>

    <section class="tab-content" id="tab-models" style="display:none;">
      <section class="panel collapsible-model" id="modelPanel">
        <button class="model-panel-header" id="modelPanelHeader" title="Toggle Model section" aria-expanded="true">
          <span class="model-panel-title">Model</span>
          <span class="model-panel-chevron" id="modelPanelChevron">&#9662;</span>
        </button>
        <div class="model-panel-body" id="modelPanelBody">
          <div class="row">
            <label class="label" for="modelSelect">Loaded / Local Model</label>
            <div class="row-inline">
              <select id="modelSelect" class="select">
                <option value="">No models found</option>
              </select>
              <button id="loadModelBtn" class="btn secondary" title="Load selected model">Load</button>
            </div>
          </div>
          <div class="row">
            <label class="label" for="downloadSelect">Download</label>
            <div class="row-inline">
              <select id="downloadSelect" class="select">
                <option value="">Loading catalog...</option>
              </select>
              <button id="downloadBtn" class="btn secondary" title="Download selected model">Get</button>
            </div>
            <div class="progress-wrap" id="downloadProgressWrap" aria-hidden="true">
              <div class="progress-bar"><div class="progress-fill" id="downloadProgressFill"></div></div>
              <div class="progress-text" id="downloadProgressText"></div>
            </div>
          </div>
          <div class="toolbar">
            <button id="refreshBtn" class="btn ghost" title="Refresh models and status">Refresh</button>
            <button id="addModelDirBtn" class="btn ghost" title="Add a folder containing GGUF models (e.g. another drive)">Add Model Folder</button>
            <button id="setupGpuBtn" class="btn primary" title="Install CUDA GPU-enabled llama-cpp runtime for full GPU inference">Setup Full GPU</button>
            <button id="settingsBtn" class="btn ghost" title="Open extension settings">Settings</button>
            <button id="clearBtn" class="btn ghost" title="Clear chat">Clear</button>
          </div>
          <div class="model-dirs" id="modelDirsText" title="Configured model folders"></div>
          <div class="model-status" id="modelStatusText" title="Model loading status">No model loaded</div>
        </div>
      </section>
      <div class="panel">
        <div class="panel-title-row">Performance Tips</div>
        <div class="hint">For top speed: use a quantized GGUF (Q4_K_M/Q5_K_M), keep context small, enable GPU layers in llama-cpp build, and use SSD for model files. This extension auto-indexes project files for fast lookup.</div>
      </div>
    </section>
  </div>

  <div class="overlay" id="projectOverlay" style="display:none;">
    <div class="side-panel">
      <div class="panel-header">
        <span class="panel-title" id="projectTitle">Project Files</span>
        <button id="closeProjectBtn" class="btn icon" title="Close">&#10005;</button>
      </div>
      <div class="project-info" id="projectInfo"></div>
      <div class="project-tools">
        <input id="projectSearch" class="input" type="text" placeholder="Search files..." />
        <button id="projectRefreshBtn" class="btn ghost" title="Rescan project">Refresh</button>
      </div>
      <div class="project-tree" id="projectTree"></div>
      <div class="project-footer">
        <div class="project-selection" id="projectSelection">0 files selected</div>
        <div class="row-inline">
          <button id="projectSelectAllBtn" class="btn secondary">All</button>
          <button id="projectClearBtn" class="btn secondary">Clear</button>
          <button id="projectAddBtn" class="btn primary">Add to Chat</button>
        </div>
      </div>
    </div>
  </div>

  <div class="overlay" id="filePreviewOverlay" style="display:none;">
    <div class="modal">
      <div class="panel-header">
        <span class="panel-title" id="filePreviewTitle">File Preview</span>
        <button id="closeFilePreviewBtn" class="btn icon" title="Close">&#10005;</button>
      </div>
      <div class="file-preview-info" id="filePreviewInfo"></div>
      <pre class="file-preview-code" id="filePreviewCode"></pre>
    </div>
  </div>

  <div class="overlay" id="imageModalOverlay" style="display:none;">
    <div class="modal small">
      <div class="panel-header">
        <span class="panel-title" id="imageModalTitle">Image Options</span>
        <button id="closeImageModalBtn" class="btn icon" title="Close">&#10005;</button>
      </div>
      <div class="modal-body" id="imageModalBody"></div>
      <div class="panel-header modal-footer">
        <button id="imageModalCancelBtn" class="btn secondary">Cancel</button>
        <button id="imageModalApplyBtn" class="btn primary">Apply</button>
      </div>
    </div>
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
