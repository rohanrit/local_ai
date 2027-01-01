export interface ModelInfo {
  key: string;
  filename: string;
  url: string;
  sizeLabel: string;
  category: string;
  downloaded: boolean;
  mmproj?: boolean;
}

export interface BackendStatus {
  ok: boolean;
  modelLoaded: boolean;
  currentModel: string | null;
  modelsDir: string;
  modelDirs?: string[];
  models: string[];
  hasMmproj: boolean;
  projectRoot?: string;
  engineError?: string | null;
  fileIndexReady?: boolean;
  fileIndexFiles?: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
  document_text?: string;
  document_name?: string;
  image_path?: string;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

// --- Document / OCR -------------------------------------------------------

export interface FileExtractionProgress {
  percent: number;
  stage: string;
}

export interface ExtractedContent {
  kind: 'pdf' | 'docx' | 'image' | 'text';
  text: string;
  meta?: Record<string, unknown>;
  file_name?: string;
  file_size_bytes?: number;
  extraction_time_ms?: number;
  ocr_error?: string | null;
}

// --- Image manipulation ---------------------------------------------------

export interface ImageMetadata {
  filename: string;
  format: string;
  dimensions: { width: number; height: number };
  file_size_kb: number;
  dpi?: { x: number; y: number } | null;
  has_alpha?: boolean;
  detected_colors?: string[];
  estimated_tokens?: number;
  ocr_text?: string;
  ocr_error?: string | null;
  thumbnail_data_url?: string;
}

export interface ImageOperationResult {
  format?: string;
  dimensions?: { width: number; height: number };
  original_size?: { width: number; height: number };
  new_size?: { width: number; height: number };
  file_size_original_kb?: number;
  file_size_new_kb?: number;
  estimated_tokens?: number;
  target_tokens?: number;
  thumbnail_data_url?: string;
}

// --- Project file access --------------------------------------------------

export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size_kb?: number;
  language?: string;
  children?: FileNode[];
}

export interface ProjectInfo {
  root: string;
  name: string;
  project_type: string;
  statistics: {
    total_files: number;
    total_directories: number;
    total_size_kb: number;
    file_types: Record<string, number>;
    truncated?: boolean;
  };
  tree: FileNode[];
  info?: {
    has_tests?: boolean;
    package_manager?: string | null;
    test_framework?: string | null;
  };
}

export interface ProjectFileEntry {
  name: string;
  path: string;
  size_kb: number;
  language: string;
}

export interface ProjectFileContent {
  path: string;
  content: string;
  language?: string;
  lines?: number;
  size_kb?: number;
}

export interface AttachmentDetails {
  name: string;
  path: string;
  kind: 'file' | 'image' | 'project';
  content?: string;
  metadata?: ImageMetadata | ImageOperationResult | ExtractedContent | { files?: ProjectFileContent[]; count?: number };
  thumbnailDataUrl?: string;
  ocrText?: string;
  status?: 'extracting' | 'ready' | 'error';
}

export interface IndexedFile {
  path: string;
  size?: number;
  language?: string;
  score?: number;
}

export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'sendMessage'; text: string }
  | { type: 'clearChat' }
  | { type: 'selectModel'; filename: string }
  | { type: 'downloadModel'; key: string }
  | { type: 'refreshModels' }
  | { type: 'stopGeneration' }
  | { type: 'attachFile' }
  | { type: 'pickImage' }
  | { type: 'clearAttachment' }
  | { type: 'openSettings' }
  | { type: 'addModelDirectory' }
  | { type: 'extractDocument'; path?: string }
  | { type: 'cancelExtraction' }
  | { type: 'processImage'; operation: 'compress' | 'resize' | 'convert'; options: Record<string, unknown> }
  | { type: 'scanProject' }
  | { type: 'toggleProjectPanel' }
  | { type: 'readProjectFiles'; paths: string[] }
  | { type: 'previewProjectFile'; path: string }
  | { type: 'closeProjectPanel' }
  | { type: 'findFiles'; pattern?: string; language?: string; maxResults?: number }
  | { type: 'readFilesBulk'; paths: string[] }
  | { type: 'resolveFilesForTask'; task: string; maxFiles?: number; language?: string }
  | { type: 'applyEditorChanges'; changes: FileChange[]; preview?: boolean }
  | { type: 'setupGpu' }
  | { type: 'setActiveTab'; tab: 'chat' | 'agent' | 'tasks' | 'history' | 'models' | 'settings' };

// --- Rit AI Coding Agent ---------------------------------------------------

export type AgentOperation =
  | 'generate-code'
  | 'refactor-code'
  | 'analyze-bugs'
  | 'generate-tests'
  | 'generate-documentation'
  | 'security-analysis'
  | 'performance-analysis'
  | 'code-review'
  | 'project-analysis';

export interface AgentRunResult {
  ok: boolean;
  operation: string;
  response: string;
  code?: string | null;
  usage?: ChatUsage;
}

export interface FileChange {
  path: string;
  content: string;
  originalContent?: string;
  changeType?: 'create' | 'modify' | 'delete';
  reasoning?: string;
}

export interface ChangeHistoryItem {
  id: string;
  timestamp: string;
  command: string;
  files: Array<{ path: string; backup: string | null }>;
  status: 'applied' | 'rejected' | 'reverted';
}

export type AgentStatus = 'ready' | 'thinking' | 'waiting' | 'offline' | 'disabled';

export type ExtensionToWebviewMessage =
  | { type: 'modelStatus'; state: 'loading' | 'ready' | 'error' | 'warn'; text: string }
  | { type: 'agentStatus'; status: AgentStatus; text?: string }
  | { type: 'status'; status: BackendStatus | null; error?: string }
  | { type: 'models'; models: ModelInfo[]; currentModel: string | null; modelDirs?: string[] }
  | { type: 'chatStart' }
  | { type: 'chatChunk'; text: string }
  | { type: 'chatEnd'; usage?: ChatUsage; error?: string }
  | { type: 'downloadProgress'; key: string; percent: number; speed?: string; eta?: string; status: string }
  | { type: 'downloadDone'; key: string; ok: boolean; error?: string }
  | { type: 'info'; text: string }
  | { type: 'error'; text: string }
  | { type: 'attachment'; name: string; path: string; kind: 'file' | 'image'; details?: AttachmentDetails }
  | { type: 'attachmentCleared' }
  | { type: 'extractionProgress'; percent: number; stage: string }
  | { type: 'imageOperationDone'; result: ImageOperationResult; details?: AttachmentDetails }
  | { type: 'projectPanel'; visible: boolean }
  | { type: 'projectScanning' }
  | { type: 'projectTree'; tree: ProjectInfo }
  | { type: 'projectFiles'; files: ProjectFileContent[]; errors?: Array<{ path: string; error: string }>; total_tokens_estimate?: number }
  | { type: 'projectFilePreview'; path: string; content: string; language?: string; lines?: number }
  | { type: 'agentResult'; operation: string; response: string; appliedFiles?: string[] }
  | { type: 'fileIndexResults'; files: IndexedFile[]; query?: string }
  | { type: 'filesResolvedForTask'; files: IndexedFile[]; keywords?: string[]; task?: string }
  | { type: 'editorChangesApplied'; ok: boolean; applied: string[]; error?: string };
