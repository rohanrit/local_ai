# 🏗️ Architecture & Integration Diagrams

## System Architecture Overview

```
┌────────────────────────────────────────────────────────────────────────┐
│                        VS CODE EXTENSION                               │
├─────────────────────────────────────┬─────────────────────────────────┤
│                                     │                                 │
│         EXTENSION HOST              │      WEBVIEW (Sandbox)          │
│         (Node.js Runtime)           │      (HTML/CSS/JS)              │
│                                     │                                 │
│  extension.ts                       │   chat.html / chat.css          │
│  ├─ Activate                        │   ├─ Chat UI                    │
│  ├─ Commands registration           │   ├─ Attachment panels          │
│  └─ Context menus                   │   ├─ File browser               │
│                                     │   └─ Modals                     │
│  chatPanel.ts                       │                                 │
│  ├─ resolveWebviewView              │   Message handlers:             │
│  ├─ Message routing                 │   ├─ 'ready'                    │
│  └─ State management                │   ├─ 'sendMessage'              │
│                                     │   ├─ 'attachFile'               │
│  backendClient.ts                   │   ├─ 'extractDocument'          │
│  ├─ HTTP requests                   │   ├─ 'scanProject'              │
│  ├─ Error handling                  │   └─ 'processImage'             │
│  └─ Streaming (SSE)                 │                                 │
│                                     │                                 │
│  types.ts                           │                                 │
│  └─ Interfaces & types              │                                 │
│                                     │                                 │
└─────────────────────────────────────┴─────────────────────────────────┘
              ↓ HTTP (localhost:8765) ↓
┌────────────────────────────────────────────────────────────────────────┐
│                     BACKEND SERVER (FastAPI)                           │
│                   (Python 3.10+ subprocess)                            │
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│  server.py                                                            │
│  ├─ FastAPI app                                                      │
│  ├─ Endpoint routing                                                 │
│  ├─ Error handling                                                   │
│  └─ Streaming SSE setup                                              │
│                                                                        │
│  DOCUMENT PROCESSING                                                  │
│  │                                                                    │
│  ├─ /files/extract (POST)                                           │
│  │   ├─→ file_reader.py                                             │
│  │   │   ├─ _extract_pdf()                                          │
│  │   │   ├─ _extract_docx()                                         │
│  │   │   ├─ _extract_text()                                         │
│  │   │   ├─ _extract_image()                                        │
│  │   │   └─ get_ocr() [RapidOCR]                                    │
│  │   └─→ Stream: { progress, percent, stage, complete }             │
│                                                                        │
│  IMAGE PROCESSING                                                     │
│  │                                                                    │
│  ├─ /images/metadata (POST)      ──→ image_processor.py             │
│  │   └─ ImageProcessor.get_metadata()                               │
│  │       ├─ Pillow: image format, dimensions                        │
│  │       ├─ RapidOCR: text detection                                │
│  │       └─ File stats: size, DPI, etc.                             │
│  │                                                                    │
│  ├─ /images/compress (POST)      ──→ image_processor.py             │
│  │   └─ ImageProcessor.compress_for_llm()                           │
│  │       ├─ Resize to fit context                                   │
│  │       ├─ Reduce quality                                          │
│  │       └─ Estimate tokens                                         │
│  │                                                                    │
│  ├─ /images/resize (POST)        ──→ image_processor.py             │
│  │   └─ ImageProcessor.resize()                                     │
│  │       ├─ Maintain aspect ratio                                   │
│  │       └─ Quality control                                         │
│  │                                                                    │
│  ├─ /images/convert (POST)       ──→ image_processor.py             │
│  │   └─ ImageProcessor.convert_format()                             │
│  │       └─ PNG/JPG/WebP/BMP                                        │
│                                                                        │
│  PROJECT ANALYSIS                                                     │
│  │                                                                    │
│  ├─ /project/scan (POST)         ──→ project_reader.py              │
│  │   └─ ProjectReader.scan_tree()                                   │
│  │       ├─ Walk filesystem                                         │
│  │       ├─ Apply .gitignore (pathspec)                             │
│  │       ├─ Detect project type                                     │
│  │       └─ Return: tree + stats                                    │
│  │                                                                    │
│  ├─ /project/files (GET)         ──→ project_reader.py              │
│  │   └─ List files with metadata                                    │
│  │       ├─ File type filtering                                     │
│  │       └─ Size + language info                                    │
│  │                                                                    │
│  ├─ /project/read (POST)         ──→ project_reader.py              │
│  │   └─ Read multiple files                                         │
│  │       ├─ Content + metadata                                      │
│  │       └─ Token estimation                                        │
│  │                                                                    │
│  ├─ /project/info (GET)          ──→ project_reader.py              │
│  │   └─ Detect project type                                         │
│  │       ├─ Language                                                │
│  │       ├─ Package manager                                         │
│  │       └─ Test framework                                          │
│                                                                        │
│  CHAT & LLM                                                           │
│  │                                                                    │
│  ├─ /chat (POST, existing)       ──→ engine.py                      │
│  │   └─ LocalAIEngine                                               │
│  │       ├─ Model loading/unloading                                 │
│  │       ├─ Token counting                                          │
│  │       └─ Inference (llama-cpp-python)                            │
│                                                                        │
│  UTILITY ENDPOINTS (existing)                                        │
│  │                                                                    │
│  ├─ /health (GET)                                                    │
│  ├─ /status (GET)                                                    │
│  ├─ /models (GET)                                                    │
│  ├─ /models/load (POST)                                              │
│  └─ /models/download (POST)                                          │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
              ↓ File I/O & Process signals ↓
┌────────────────────────────────────────────────────────────────────────┐
│                      SYSTEM & LIBRARIES                                │
├────────────────────────────────────────────────────────────────────────┤
│                                                                        │
│  File System                                                          │
│  ├─ Project files (read-only)                                        │
│  ├─ Attachment uploads (temp)                                        │
│  └─ Model cache                                                      │
│                                                                        │
│  Python Libraries                                                     │
│  ├─ pypdf, pymupdf, python-docx (document processing)               │
│  ├─ rapidocr-onnxruntime (OCR)                                      │
│  ├─ pillow (image operations)                                       │
│  ├─ pathspec (gitignore patterns)                                   │
│  ├─ llama-cpp-python (LLM inference)                                │
│  └─ fastapi, uvicorn (web framework)                                │
│                                                                        │
│  External Services                                                    │
│  ├─ None (fully local/offline)                                      │
│  └─ Benefit: Privacy + speed!                                       │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
```

---

## Data Flow Diagrams

### **Flow 1: Document Extraction**

```
User Right-Clicks PDF in Explorer
         ↓
"Extract & Attach to Chat"
         ↓
Extension Handler (extension.ts)
  ├─ Verify file exists
  ├─ Show attachment card (extracting state)
  └─ Call chatPanel.handleMessage('attachFile')
         ↓
ChatPanel (chatPanel.ts)
  ├─ Validate file (size, type)
  ├─ Update attachedFile state
  ├─ Show progress UI
  └─ Call backend.extractFile(path)
         ↓
BackendClient (backendClient.ts)
  ├─ POST /files/extract
  ├─ Setup SSE listener for streaming
  │   onChunk: (data) => updateProgress()
  │   onDone: (result) => setExtractedContent()
  │   onError: (error) => showError()
  └─ Stream events arrive...
         ↓
Backend Server (server.py)
  ├─ POST /files/extract handler
  ├─ Validate file path
  ├─ Determine file type
  └─ Call extract_content(path, progress_cb, cancel_event)
         ↓
File Reader (file_reader.py)
  ├─ For PDFs:
  │   ├─ Read first with pypdf (fast)
  │   ├─ Stream: "progress": {"percent": 25, "stage": "page 5/50"}
  │   ├─ For empty pages, rasterize with pymupdf
  │   ├─ Run OCR with RapidOCR
  │   └─ Stream: "progress": {"percent": 50, "stage": "OCR page 5"}
  │
  ├─ For DOCX:
  │   ├─ Read with python-docx
  │   └─ Stream: "progress": {"percent": 50, "stage": "reading"}
  │
  └─ For Images:
      ├─ Open with Pillow
      ├─ Run OCR with RapidOCR
      └─ Stream: "progress": {"percent": 100, "stage": "complete"}
         ↓
Server Response (SSE Stream)
  event: progress
  data: {"percent": 25, "stage": "page 5/50", "current_page": 5}
  
  event: progress
  data: {"percent": 50, "stage": "OCR page 5", "current_page": 25}
  
  event: complete
  data: {"kind": "pdf", "text": "...", "metadata": {...}}
         ↓
BackendClient Receives Events
  ├─ Update progress bar in real-time
  ├─ Store extracted content
  └─ Call chatPanel.updateProgress()
         ↓
ChatPanel Updates UI
  ├─ Hide progress bar
  ├─ Show document preview
  ├─ Enable action buttons
  └─ Store in attachedFile.content
         ↓
User Clicks "Include in Chat"
         ↓
Message sent to AI:
  "Here's a PDF I attached:\n[extracted text]\n..."
         ↓
AI Analyzes Document
AI: "This PDF discusses..."
```

---

### **Flow 2: Image Processing**

```
User Clicks "Attach Image" Button
         ↓
File picker opened
  User selects image
         ↓
Image attachment card displayed
         ↓
Backend Client Calls:
  getImageMetadata(imagePath)
         ↓
Server Endpoint: POST /images/metadata
         ↓
Image Processor:
  - Open with Pillow
  - Extract: format, dimensions, DPI
  - Run OCR (RapidOCR)
  - Get file stats
  - Return metadata
         ↓
Response to Frontend:
  {
    "filename": "screenshot.png",
    "format": "PNG",
    "dimensions": {"width": 2048, "height": 1536},
    "file_size_kb": 850,
    "has_alpha": false,
    "ocr_text": "Text found in image...",
    "detected_colors": ["#FF0000", ...]
  }
         ↓
ChatPanel Updates Image Card:
  ├─ Show thumbnail
  ├─ Display metadata row
  ├─ Show OCR text if detected
  └─ Enable action buttons
         ↓
User Clicks "Compress"
         ↓
Modal opened with compression options
  ├─ Quality slider (1-100)
  ├─ Live token estimation
  └─ [Apply] button
         ↓
Backend Client Calls:
  compressImage(imagePath, {quality: 75})
         ↓
Server Endpoint: POST /images/compress
         ↓
Image Processor:
  - Calculate target dimensions (512×384)
  - Resize to fit context
  - Apply quality reduction
  - Save to temp location
  - Return compressed file info
         ↓
Response:
  {
    "output_path": "/tmp/compressed_xyz.jpg",
    "estimated_tokens": 480,
    "file_size_kb": 42,
    "dimensions": {"width": 512, "height": 384}
  }
         ↓
ChatPanel:
  ├─ Update image card with new size
  ├─ Show "Optimized for LLM: 512×384"
  └─ Enable [Include in Chat]
         ↓
User Clicks "Include in Chat"
         ↓
Message to AI:
  "Here's a screenshot:\n[base64 image data]"
         ↓
AI Analyzes:
AI: "I can see the error screen shows..."
```

---

### **Flow 3: Project File Access**

```
User Clicks "Browse Project" Button
         ↓
Backend Client Calls:
  scanProject()
         ↓
Server Endpoint: POST /project/scan
         ↓
Project Reader:
  1. Load .gitignore patterns (using pathspec)
  2. Add default patterns:
     - .git, node_modules, venv, __pycache__, etc.
  3. Walk directory tree
  4. For each file/dir:
     - Check if should_ignore()
     - Calculate size
     - Detect language
     - Count lines
  5. Detect project type:
     - Look for package.json → Node.js
     - Look for pyproject.toml → Python
     - Look for go.mod → Go
     - etc.
         ↓
Response:
  {
    "root": "/path/to/project",
    "project_type": "typescript",
    "statistics": {
      "total_files": 23,
      "total_directories": 5,
      "total_size_kb": 42,
      "file_types": {"ts": 12, "tsx": 5, "json": 3}
    },
    "tree": [
      {
        "name": "src",
        "type": "directory",
        "path": "src",
        "children": [
          {
            "name": "app.ts",
            "type": "file",
            "path": "src/app.ts",
            "size_kb": 2.3,
            "language": "typescript",
            "lines": 45
          },
          {
            "name": "utils.ts",
            "path": "src/utils.ts",
            "size_kb": 1.5,
            "language": "typescript",
            "lines": 32
          }
        ]
      }
    ]
  }
         ↓
ChatPanel Renders File Browser:
  ├─ Show project info (TypeScript, 23 files, 42KB)
  ├─ Render tree with expand/collapse
  ├─ Add checkboxes for selection
  └─ Enable search/filter
         ↓
User Expands "src" Folder
  └─ Tree node expands (client-side, no API call)
         ↓
User Searches "app.ts"
  └─ Filter tree (client-side)
         ↓
User Selects Files:
  ☑ src/app.ts (2.3 KB)
  ☑ src/utils.ts (1.5 KB)
  
  Selected: 2 files | Estimated tokens: 850
         ↓
User Clicks "Add to Chat"
         ↓
Backend Client Calls:
  readProjectFiles(["src/app.ts", "src/utils.ts"])
         ↓
Server Endpoint: POST /project/read
         ↓
Project Reader:
  For each file path:
    - Validate path is within workspace
    - Read file content
    - Detect language
    - Count lines
  Estimate total tokens
         ↓
Response:
  {
    "files": [
      {
        "path": "src/app.ts",
        "content": "export const app = ...",
        "language": "typescript",
        "lines": 45
      },
      {
        "path": "src/utils.ts",
        "content": "export function parse() {...}",
        "language": "typescript",
        "lines": 32
      }
    ],
    "total_tokens_estimate": 850
  }
         ↓
ChatPanel:
  ├─ Close file browser
  ├─ Show selected files in chat context
  └─ Update attachedFile state
         ↓
Message to AI:
  "Analyze these files from my project:
   
   # src/app.ts (45 lines)
   export const app = ...
   
   # src/utils.ts (32 lines)
   export function parse() {...}"
         ↓
AI Analyzes:
AI: "Looking at your app.ts and utils.ts files,
     I can see that..."
```

---

## Message Flow (ExtensionHost ↔ Webview)

```
┌─────────────────────────────────────────────────────────────┐
│                   EXTENSION HOST                            │
│                   (TypeScript)                              │
└─────────────────────┬───────────────────────────────────────┘
                      │ postMessage()
                      ↓
         ┌─────────────────────────────┐
         │ WebviewToExtensionMessage   │
         ├─────────────────────────────┤
         │ type: 'ready'               │
         │ type: 'sendMessage'         │
         │ type: 'attachFile'          │
         │ type: 'pickImage'           │
         │ type: 'extractDocument'     │
         │ type: 'scanProject'         │
         │ type: 'processImage'        │
         └─────────────────────────────┘
                      │
                      ↓
         ┌─────────────────────────────┐
         │   WEBVIEW (HTML)            │
         │  (Sandbox, restricted)      │
         └─────────────────────────────┘
                      │
                      ↓
         ┌─────────────────────────────┐
         │ ExtensionToWebviewMessage   │
         ├─────────────────────────────┤
         │ type: 'status'              │
         │ type: 'message'             │
         │ type: 'attachment'          │
         │ type: 'progress'            │
         │ type: 'error'               │
         │ type: 'treeData'            │
         │ type: 'imageMetadata'       │
         └─────────────────────────────┘
                      │
                      ↓
┌─────────────────────────────────────────────────────────────┐
│                   WEBVIEW HANDLER                           │
│                   (JavaScript)                              │
└─────────────────────────────────────────────────────────────┘
```

---

## State Management

```
ChatPanel State:
  {
    messages: ChatMessage[]
      ├─ id: string
      ├─ role: "user" | "assistant"
      ├─ content: string
      └─ timestamp: number
    
    attachedFile: Attachment | null
      ├─ name: string
      ├─ path: string
      ├─ kind: "file" | "image" | "project"
      ├─ content?: string         (extracted/read content)
      ├─ metadata?: object        (file metadata)
      └─ preview?: boolean        (show preview?)
    
    projectContext: FileContent[] | null
      ├─ path: string
      ├─ content: string
      └─ language?: string
    
    extractionProgress: Progress | null
      ├─ percent: number          (0-100)
      ├─ stage: string            (e.g., "page 5/50")
      ├─ cancelled: boolean
      └─ error?: string
    
    projectTree: FileNode[] | null
      └─ (recursive tree structure)
  }
```

---

## Error Handling Flow

```
Any Operation (extract, compress, scan)
         ↓
         ├─→ Validate input
         │   ├─ File exists?
         │   ├─ File size OK? (< 25MB)
         │   ├─ Path within workspace?
         │   └─ Permission OK?
         │
         ├─→ Operation fails
         │   ├─ Catch exception
         │   ├─ Log to output channel
         │   ├─ Determine error type
         │   │   ├─ FileTooLargeError
         │   │   ├─ PermissionError
         │   │   ├─ TimeoutError
         │   │   ├─ FileNotFoundError
         │   │   └─ ProcessingError
         │   │
         │   ├─ User-friendly message
         │   │   "File is too large (45MB > 25MB limit)"
         │   │   "Cannot access file: permission denied"
         │   │   "Processing took too long, try smaller file"
         │   │
         │   └─ Send to webview:
         │       { type: 'error', text: message }
         │
         └─→ User sees error notification
             with actionable guidance
```

---

## Streaming Response Format (SSE)

```
# Server sends Server-Sent Events

event: progress
data: {"percent": 25, "stage": "page 5/50", "current_page": 5}

event: progress
data: {"percent": 50, "stage": "running OCR", "current_page": 25}

event: progress
data: {"percent": 75, "stage": "OCR page 25", "current_page": 25}

event: complete
data: {
  "kind": "pdf",
  "text": "Full extracted text here...",
  "metadata": {
    "total_pages": 50,
    "text_pages": 45,
    "ocr_pages": 5,
    "file_size_mb": 2.3,
    "extraction_time_ms": 12000
  }
}

# Or on error:

event: error
data: {"error": "File too large (45MB > 25MB limit)"}
```

---

## Cancellation Flow

```
User Clicks "Cancel" During Extraction
         ↓
Webview sends:
  { type: 'stopGeneration' }
         ↓
ChatPanel calls:
  backend.cancelExtraction()
         ↓
BackendClient:
  ├─ Set stop_event flag
  └─ Send to backend: POST /files/cancel
         ↓
Server receives cancellation
         ↓
Backend sets stop_event
         ↓
File Reader checks:
  if stop_event.is_set():
    raise ScanCancelled()
         ↓
Current operation aborts
  (may save partial results)
         ↓
Server responds:
  event: cancelled
  data: {"partial_text": "...", "percent": 65}
         ↓
BackendClient receives cancellation
         ↓
ChatPanel:
  ├─ Update UI: "Extraction cancelled"
  ├─ Show partial results if available
  └─ Clear progress bar
```

---

## Dependency Graph

```
                        extension.ts
                        /          \
                       /            \
                  chatPanel.ts    command handlers
                      |
                      |
              backendClient.ts ←─── types.ts
                      |
                      ↓ HTTP
                 server.py
                      |
        ┌─────────────┼──────────────┬──────────────┐
        |             |              |              |
   file_reader.py  image_processor  project_reader  engine.py
        |             .py             .py           (existing)
        |             |               |
        ↓             ↓               ↓
   [RapidOCR]    [Pillow]      [pathspec]
   [pypdf]       [imageio]     [pathlib]
   [pymupdf]
   [python-docx]
```

---

## Performance Considerations

```
Operation          Backend    Frontend   Total     Notes
─────────────────────────────────────────────────────────
PDF extract        
  10 pages         < 5s       < 100ms    < 5s      No OCR
  50 pages         < 30s      < 200ms    < 30s     Mixed
  OCR page         < 2s each  < 50ms     < 2s      Per page

Image metadata     < 1s       < 100ms    < 1s      Very fast
Image compress     < 3s       < 100ms    < 3s      Quality 75
Image resize       < 2s       < 100ms    < 2s      Maintains ratio
Image convert      < 1s       < 100ms    < 1s      Most formats

Project scan
  100 files        < 2s       < 200ms    < 2s      No content
  500 files        < 5s       < 300ms    < 5s      With limits
  1000 files       > 10s      < 500ms    > 10s     May timeout

File read
  Single           < 1s       < 100ms    < 1s      Per file
  10 files         < 5s       < 200ms    < 5s      Content load

Chat inference     variable   < 100ms    variable  Model dependent
```

---

## Memory Usage Estimates

```
Operation               Memory
──────────────────────────────
PDF in memory
  10 pages             ~5-10 MB
  50 pages             ~20-50 MB
  100 pages            ~40-100 MB

OCR engine load        ~200-300 MB (one-time)

Image in memory
  2048×1536            ~10-15 MB (uncompressed)
  512×384              ~1-2 MB (compressed)

Project tree
  100 files            ~100-200 KB
  500 files            ~500 KB - 1 MB
  1000 files           ~1-2 MB

Total overhead         ~300-500 MB (baseline)
```

---

## Timeout Strategy

```
Operation              Timeout    Notes
──────────────────────────────────────────
Document extract      5 minutes  Extends per page
Image operation       1 minute   Most complete < 10s
Project scan          30 seconds Allow interruption
File read             10 seconds Per file
HTTP request          5 minutes  Configured globally

User can cancel at any time
Backend will cleanup partial results
```

---

This architecture ensures:
- ✅ Full VS Code integration
- ✅ Seamless webview communication
- ✅ Responsive UI with streaming feedback
- ✅ Robust error handling
- ✅ Efficient resource usage
- ✅ User control (cancel, timeout)