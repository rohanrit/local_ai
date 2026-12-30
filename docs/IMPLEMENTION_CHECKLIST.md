# ✅ Implementation Checklist & Progress Tracker

## Overview
This checklist guides implementation of three major features for the VS Code Extension. Use this to track progress and ensure nothing is missed.

**Total Items:** 127  
**Estimated Time:** 40-50 hours  
**Recommended Team:** 1-2 developers

---

## 🔴 Phase 0: Preparation (Estimated: 2 hours)

### Setup & Dependencies
- [ ] Review full plan documents
  - [ ] VS_CODE_EXTENSION_FIX_PLAN.md (main plan)
  - [ ] QUICK_REFERENCE.md (commands/icons)
  - [ ] ARCHITECTURE_DIAGRAMS.md (data flow)
  - [ ] This checklist (progress tracking)

- [ ] Update dependencies
  - [ ] Add `pathspec>=0.11.0` to `backend/requirements.txt`
  - [ ] Run `pip install -r backend/requirements.txt`
  - [ ] Verify all imports work: `python -c "import pathspec, rapidocr_onnxruntime, PIL, pypdf, pymupdf, docx"`

- [ ] Prepare workspace
  - [ ] Create feature branches or use main
  - [ ] Update TypeScript compilation: `npm run compile` ✓
  - [ ] Verify extension builds: `npx @vscode/vsce package` (optional)
  - [ ] Setup test environment

- [ ] Documentation setup
  - [ ] Create IMPLEMENTATION_LOG.md (track daily progress)
  - [ ] Create TEST_RESULTS.md (track test outcomes)
  - [ ] Create BUGS_FOUND.md (track issues found)

**Status:** ⬜ Not Started  
**Completed:** 0/19

---

## 🟠 Phase 1: Backend Foundation (Estimated: 10 hours)

### 1A. Image Processor Module
**File:** `backend/ai_core/image_processor.py` (NEW - ~300 lines)

#### Basic Structure
- [ ] Create file with copyright header
- [ ] Add docstring and import statements
- [ ] Add module-level constants (supported formats, size limits)
- [ ] Add CustomException classes
  - [ ] `ImageProcessingError`
  - [ ] `UnsupportedFormatError`

#### ImageProcessor Class
- [ ] Constructor
  - [ ] Initialize instance variables
  - [ ] Setup PIL Image modes
  - [ ] Load RapidOCR engine reference

#### get_metadata() Method (~60 lines)
- [ ] Parameter validation (file_path as string or Path)
- [ ] File existence check
- [ ] Open image with PIL
  - [ ] Extract format, dimensions
  - [ ] Get file size (bytes → KB)
  - [ ] Get DPI if available
  - [ ] Check alpha channel
- [ ] Run OCR on image
  - [ ] Call RapidOCR
  - [ ] Parse results
  - [ ] Handle empty OCR (no text found)
- [ ] Return metadata dict with all fields
- [ ] Error handling (corrupted image, unsupported format)

#### compress_for_llm() Method (~80 lines)
- [ ] Parameter validation (target_tokens, quality)
- [ ] Get current image dimensions
- [ ] Calculate target dimensions
  - [ ] Default to 512×384 or based on target_tokens
  - [ ] Maintain aspect ratio
- [ ] Resize image (PIL)
- [ ] Reduce quality (save with quality parameter)
- [ ] Save to temp file
- [ ] Calculate estimated tokens (rough formula)
- [ ] Return result dict
- [ ] Error handling and logging

#### resize() Method (~70 lines)
- [ ] Parameter validation (width, height, quality)
- [ ] Handle "maintain aspect ratio" case
- [ ] Load image
- [ ] Resize using PIL
- [ ] Save with quality
- [ ] Calculate before/after sizes
- [ ] Return stats dict
- [ ] Error handling

#### convert_format() Method (~60 lines)
- [ ] Parameter validation (target_format)
- [ ] Load image
- [ ] Convert color mode if needed (RGB for JPG)
- [ ] Save in target format
- [ ] Handle quality for lossy formats
- [ ] Return result dict
- [ ] Error handling

#### Helper Methods (~30 lines)
- [ ] `_estimate_tokens(width, height, format)` - Token calculation
- [ ] `_validate_image(path)` - File validation
- [ ] Error message formatting

#### Testing
- [ ] Test get_metadata() with various image formats
- [ ] Test compress_for_llm() with size reduction
- [ ] Test resize() with aspect ratio
- [ ] Test convert_format() between formats
- [ ] Test error cases (missing file, unsupported format, corrupted)

**Subtask Status:** ⬜ Not Started  
**Lines Written:** 0/300

---

### 1B. Project Reader Module
**File:** `backend/ai_core/project_reader.py` (NEW - ~400 lines)

#### Basic Structure
- [ ] Create file with copyright header
- [ ] Add imports (pathspec, pathlib, os, json)
- [ ] Add module-level constants
  - [ ] `DEFAULT_IGNORE_PATTERNS` (list of ~30 patterns)
  - [ ] `LANGUAGE_MAP` (extension → language name)
  - [ ] `MAX_FILES` (500 default)
  - [ ] `MAX_SIZE_MB` (25 or configurable)
- [ ] Add helper functions
  - [ ] `detect_language(file_path)` - Detect language from extension
  - [ ] `format_size_kb(bytes)` - Format file size

#### ProjectReader Class
- [ ] Constructor
  - [ ] Accept root_path parameter
  - [ ] Validate root exists
  - [ ] Load .gitignore patterns
  - [ ] Initialize ignore matcher (pathspec.PathSpec)

#### scan_tree() Method (~120 lines)
- [ ] Parameter validation (max_files, include_content)
- [ ] Project type detection
- [ ] Walk directory tree recursively
  - [ ] Check should_ignore() for each path
  - [ ] Collect file metadata
  - [ ] Track statistics
  - [ ] Respect max_files limit
- [ ] Build tree data structure
- [ ] Calculate statistics
  - [ ] File counts by type
  - [ ] Total size
  - [ ] Directory count
- [ ] Return structured response dict
- [ ] Error handling (permission issues, symbolic links)

#### detect_project_type() Method (~50 lines)
- [ ] Check for signature files
  - [ ] package.json → Node.js
  - [ ] pyproject.toml → Python
  - [ ] go.mod → Go
  - [ ] Cargo.toml → Rust
  - [ ] pom.xml → Java
  - [ ] etc.
- [ ] Fallback to "mixed" or "unknown"
- [ ] Also detect package manager, test framework
- [ ] Return project type string

#### read_file() Method (~60 lines)
- [ ] Parameter validation (relative_path)
- [ ] Security check (path is within root)
- [ ] Get file stats (size, modified date)
- [ ] Read content (UTF-8 or fallback)
- [ ] Detect language
- [ ] Count lines
- [ ] Return content dict
- [ ] Error handling (not found, permission, too large)

#### get_files_by_type() Method (~30 lines)
- [ ] Parameter validation (file_type as extension)
- [ ] Filter scanned files
- [ ] Return filtered list with metadata
- [ ] Error handling

#### should_ignore() Method (~40 lines)
- [ ] Parameter validation (path as Path object)
- [ ] Get relative path from root
- [ ] Match against ignore patterns
- [ ] Check default patterns
- [ ] Return boolean
- [ ] Handle edge cases (hidden files, symlinks)

#### Helper Methods (~60 lines)
- [ ] `_load_gitignore()` - Load .gitignore patterns
- [ ] `_estimate_tokens(text)` - Rough token count
- [ ] `_build_tree_node(path)` - Build tree structure recursively
- [ ] `_validate_path(path)` - Validate path is within root

#### Testing
- [ ] Test scan_tree() on small project
- [ ] Test scan_tree() on large project (500+ files)
- [ ] Test .gitignore pattern matching
- [ ] Test language detection
- [ ] Test read_file() on various file types
- [ ] Test security (path validation)
- [ ] Test error cases (missing files, permission denied)

**Subtask Status:** ⬜ Not Started  
**Lines Written:** 0/400

---

### 1C. Server Endpoints
**File:** `backend/server.py` (MODIFY - add ~250 lines)

#### Document Extraction Endpoint
- [ ] Add `@app.post("/files/extract")` decorator
- [ ] Function: `extract_file(payload)`
- [ ] Request validation
  - [ ] Extract file_path from payload
  - [ ] Validate path exists
  - [ ] Validate file size
- [ ] Security check
  - [ ] Ensure path is accessible
  - [ ] No path traversal attacks
- [ ] Call extract_content() with progress callback
- [ ] Setup SSE streaming response
- [ ] Stream progress events
  - [ ] `event: progress`
  - [ ] `event: complete`
- [ ] Error handling
  - [ ] Catch FileTooLargeError
  - [ ] Catch ScanCancelled
  - [ ] Send error events
- [ ] Test endpoint with curl/Postman

#### Image Endpoints (3 endpoints)
- [ ] Add `@app.post("/images/metadata")`
  - [ ] Parameter: file_path
  - [ ] Call ImageProcessor.get_metadata()
  - [ ] Return metadata dict
  - [ ] Error handling

- [ ] Add `@app.post("/images/compress")`
  - [ ] Parameters: file_path, quality, target_tokens
  - [ ] Call ImageProcessor.compress_for_llm()
  - [ ] Return compressed image info
  - [ ] Error handling

- [ ] Add `@app.post("/images/resize")`
  - [ ] Parameters: file_path, width, height, quality
  - [ ] Call ImageProcessor.resize()
  - [ ] Return resize result
  - [ ] Error handling

- [ ] Add `@app.post("/images/convert")`
  - [ ] Parameters: file_path, target_format, quality
  - [ ] Call ImageProcessor.convert_format()
  - [ ] Return convert result
  - [ ] Error handling

#### Project Endpoints (4 endpoints)
- [ ] Add `@app.post("/project/scan")`
  - [ ] Parameters: max_files, include_content
  - [ ] Create ProjectReader
  - [ ] Call scan_tree()
  - [ ] Return tree data
  - [ ] Error handling

- [ ] Add `@app.get("/project/files")`
  - [ ] Query params: file_type, exclude_patterns
  - [ ] Get ProjectReader from cache
  - [ ] Filter files
  - [ ] Return file list
  - [ ] Error handling

- [ ] Add `@app.post("/project/read")`
  - [ ] Parameters: files (list of paths)
  - [ ] Security validation for each path
  - [ ] Read each file
  - [ ] Estimate total tokens
  - [ ] Return contents
  - [ ] Error handling

- [ ] Add `@app.get("/project/info")`
  - [ ] Get ProjectReader from cache
  - [ ] Return project info
  - [ ] Include type, manager, test framework
  - [ ] Error handling

#### Global Improvements
- [ ] Add error handler middleware
- [ ] Add request validation decorator
- [ ] Add logging for all new endpoints
- [ ] Add timeout handlers
- [ ] Update API documentation (docstrings)

**Subtask Status:** ⬜ Not Started  
**Lines Written:** 0/250

---

### 1D. Backend Integration & Testing
- [ ] Verify all imports work
  - [ ] `from ai_core.image_processor import ImageProcessor`
  - [ ] `from ai_core.project_reader import ProjectReader`
  - [ ] All third-party imports

- [ ] Test file_reader.py still works (unchanged)
  - [ ] Extract PDF
  - [ ] Extract DOCX
  - [ ] OCR on image
  - [ ] Error handling

- [ ] Test new modules independently
  - [ ] Import without errors
  - [ ] Instantiate classes
  - [ ] Call methods
  - [ ] No AttributeError, ImportError

- [ ] Test server startup
  - [ ] `python backend/server.py` runs
  - [ ] No startup errors
  - [ ] /health endpoint responds
  - [ ] New endpoints registered

- [ ] Test endpoints with curl
  ```bash
  # Files
  curl -X POST http://localhost:8765/files/extract \
    -H "Content-Type: application/json" \
    -d '{"file_path": "/path/to/file.pdf"}'
  
  # Images
  curl -X POST http://localhost:8765/images/metadata \
    -H "Content-Type: application/json" \
    -d '{"image_path": "/path/to/image.png"}'
  
  # Project
  curl -X POST http://localhost:8765/project/scan \
    -H "Content-Type: application/json" \
    -d '{}'
  ```

- [ ] Test error responses
  - [ ] File not found → 404
  - [ ] File too large → 413
  - [ ] Invalid JSON → 400
  - [ ] Server error → 500

- [ ] Performance baseline
  - [ ] Time small PDF extract (< 5s target)
  - [ ] Time image metadata (< 1s target)
  - [ ] Time project scan (< 5s target)

**Phase 1 Status:** ⬜ Not Started  
**Lines Written:** 0/950

---

## 🟡 Phase 2: Frontend - TypeScript (Estimated: 8 hours)

### 2A. Type Definitions
**File:** `src/types.ts` (MODIFY - add ~80 lines)

#### File Extraction Types
- [ ] `FileExtractionProgress` interface
  - [ ] percent: number
  - [ ] stage: string
  - [ ] current_page?: number
  - [ ] total_pages?: number

- [ ] `ExtractedContent` interface
  - [ ] kind: "pdf" | "docx" | "text" | "image"
  - [ ] text: string
  - [ ] metadata: object
    - [ ] total_pages?: number
    - [ ] text_pages?: number
    - [ ] ocr_pages?: number
    - [ ] file_size_mb?: number
    - [ ] extraction_time_ms?: number

#### Image Types
- [ ] `ImageMetadata` interface
  - [ ] filename: string
  - [ ] format: string
  - [ ] dimensions: { width, height }
  - [ ] file_size_kb: number
  - [ ] dpi?: { x, y }
  - [ ] has_alpha?: boolean
  - [ ] ocr_text?: string
  - [ ] detected_colors?: string[]

- [ ] `CompressOptions` interface
  - [ ] target_tokens?: number
  - [ ] quality?: number

- [ ] `ResizeOptions` interface
  - [ ] width?: number
  - [ ] height?: number
  - [ ] quality?: number

#### Project Types
- [ ] `FileNode` interface (recursive)
  - [ ] name: string
  - [ ] path: string
  - [ ] type: "file" | "directory"
  - [ ] size_kb?: number
  - [ ] language?: string
  - [ ] lines?: number
  - [ ] children?: FileNode[]

- [ ] `ProjectInfo` interface
  - [ ] root: string
  - [ ] project_type: string
  - [ ] statistics: { total_files, total_directories, total_size_kb, file_types }
  - [ ] tree: FileNode[]

- [ ] `FileContent` interface
  - [ ] path: string
  - [ ] content: string
  - [ ] language?: string
  - [ ] lines?: number

#### Message Types (extend existing)
- [ ] Add new message types
  - [ ] 'extractDocument'
  - [ ] 'cancelExtraction'
  - [ ] 'scanProject'
  - [ ] 'readProjectFiles'
  - [ ] 'processImage'
  - [ ] 'imageMetadata'

**Status:** ⬜ Not Started  
**Lines Written:** 0/80

---

### 2B. Backend Client
**File:** `src/backendClient.ts` (MODIFY - add ~150 lines)

#### Document Methods
- [ ] `async extractFile()`
  - [ ] Parameters: filePath, options (includeOcr, maxPages, timeoutSeconds, onProgress)
  - [ ] POST to /files/extract
  - [ ] Handle SSE streaming
    - [ ] Parse progress events
    - [ ] Call onProgress callback
    - [ ] Handle error events
    - [ ] Handle complete event
  - [ ] Return ExtractedContent
  - [ ] Error handling (timeout, network, server errors)

- [ ] `async cancelExtraction()`
  - [ ] Send cancellation signal to backend
  - [ ] Abort fetch if possible
  - [ ] Return success/failure

#### Image Methods
- [ ] `async getImageMetadata()`
  - [ ] Parameter: imagePath
  - [ ] POST to /images/metadata
  - [ ] Parse response
  - [ ] Return ImageMetadata
  - [ ] Error handling

- [ ] `async compressImage()`
  - [ ] Parameters: imagePath, options (target_tokens, quality)
  - [ ] POST to /images/compress
  - [ ] Parse response
  - [ ] Return { output_path, estimated_tokens, file_size_kb, dimensions }
  - [ ] Error handling

- [ ] `async resizeImage()`
  - [ ] Parameters: imagePath, options (width, height, quality)
  - [ ] POST to /images/resize
  - [ ] Parse response
  - [ ] Return { output_path, original_size, new_size, file_size_original_kb, file_size_new_kb }
  - [ ] Error handling

- [ ] `async convertImage()`
  - [ ] Parameters: imagePath, targetFormat, quality
  - [ ] POST to /images/convert
  - [ ] Parse response
  - [ ] Return { output_path, format, file_size_kb }
  - [ ] Error handling

#### Project Methods
- [ ] `async scanProject()`
  - [ ] POST to /project/scan
  - [ ] Parse response
  - [ ] Return ProjectInfo
  - [ ] Error handling (timeout for large projects)

- [ ] `async getProjectFiles()`
  - [ ] Parameters: fileType, excludePatterns
  - [ ] GET to /project/files with query params
  - [ ] Parse response
  - [ ] Return file list array
  - [ ] Error handling

- [ ] `async readProjectFiles()`
  - [ ] Parameters: filePaths (string[])
  - [ ] POST to /project/read
  - [ ] Parse response
  - [ ] Return { files, total_tokens_estimate }
  - [ ] Error handling

- [ ] `async getProjectInfo()`
  - [ ] GET to /project/info
  - [ ] Parse response
  - [ ] Return project metadata
  - [ ] Error handling

#### Helper Methods
- [ ] Add robust error message parsing
- [ ] Add retry logic for transient errors
- [ ] Add timeout enforcement
- [ ] Add logging for all requests

**Status:** ⬜ Not Started  
**Lines Written:** 0/150

---

### 2C. Chat Panel Handler
**File:** `src/chatPanel.ts` (MODIFY - add ~200 lines)

#### Document Handling
- [ ] Add `handleExtractDocument()` method
  - [ ] Show file picker for documents
  - [ ] Validate file
  - [ ] Call backend.extractFile()
  - [ ] Handle streaming progress
  - [ ] Update UI with extracted content
  - [ ] Error handling and user feedback

- [ ] Add `handleCancelExtraction()` method
  - [ ] Call backend.cancelExtraction()
  - [ ] Update UI (hide progress)
  - [ ] Show cancellation message

#### Image Handling
- [ ] Add `handleImageUpload()` method
  - [ ] Show file picker for images
  - [ ] Validate image
  - [ ] Call backend.getImageMetadata()
  - [ ] Update UI with metadata
  - [ ] Show thumbnail
  - [ ] Show OCR text if detected
  - [ ] Error handling

- [ ] Add `handleCompressImage()` method
  - [ ] Show compression options modal
  - [ ] Call backend.compressImage()
  - [ ] Update attachment with compressed version
  - [ ] Show before/after comparison

- [ ] Add `handleResizeImage()` method
  - [ ] Show resize options modal
  - [ ] Call backend.resizeImage()
  - [ ] Update attachment with resized version

#### Project Handling
- [ ] Add `handleScanProject()` method
  - [ ] Show scanning progress
  - [ ] Call backend.scanProject()
  - [ ] Render file tree in sidebar
  - [ ] Setup file selection checkboxes
  - [ ] Error handling (timeout, permission)

- [ ] Add `handleSelectProjectFiles()` method
  - [ ] Get selected file paths from UI
  - [ ] Call backend.readProjectFiles()
  - [ ] Update attachedFile state
  - [ ] Show file count and token estimate
  - [ ] Error handling

- [ ] Add `handleProjectFilePreview()` method
  - [ ] Show file content in modal
  - [ ] Syntax highlighting
  - [ ] File metadata display

#### Progress & Feedback
- [ ] Add `updateProgress()` method
  - [ ] Update progress bar UI
  - [ ] Update stage/status text
  - [ ] Show current page (for PDFs)
  - [ ] Show cancellation button

- [ ] Add `showAttachmentCard()` method
  - [ ] Render document card
  - [ ] Render image card
  - [ ] Render project files card
  - [ ] Show appropriate metadata
  - [ ] Show action buttons

#### State Management
- [ ] Update extractionProgress state
  - [ ] Track current operation
  - [ ] Store partial results
  - [ ] Handle cancellation state

- [ ] Update attachedFile state
  - [ ] Store document/image/project content
  - [ ] Store metadata
  - [ ] Track extraction status

- [ ] Update projectContext state
  - [ ] Store selected files
  - [ ] Store file contents
  - [ ] Track token estimate

**Status:** ⬜ Not Started  
**Lines Written:** 0/200

---

## 🟡 Phase 3: Frontend - UI/HTML (Estimated: 10 hours)

### 3A. HTML Structure
**File:** `media/chat.html` (MODIFY - add ~400 lines)

#### Document Attachment Panel
- [ ] Create document card HTML
  - [ ] Header with filename and close button
  - [ ] Progress section (while extracting)
    - [ ] Progress bar with percentage
    - [ ] Stage text (e.g., "OCR page 23/50")
    - [ ] Cancel button
  - [ ] Content section (after extraction)
    - [ ] File metadata row
    - [ ] Content preview
    - [ ] Action buttons (Preview, Copy, Include)
  - [ ] Error section (if extraction fails)
    - [ ] Error message
    - [ ] Retry button

#### Image Attachment Panel
- [ ] Create image card HTML
  - [ ] Header with filename and close button
  - [ ] Metadata row
    - [ ] Dimensions display
    - [ ] File size display
    - [ ] Format display
  - [ ] Image thumbnail preview
  - [ ] OCR results section (if text detected)
  - [ ] Action buttons (Compress, Resize, Convert, Full View, Include)

#### Image Processing Modal
- [ ] Create modal HTML structure
  - [ ] Modal header with tabs
    - [ ] Compress tab
    - [ ] Resize tab
    - [ ] Convert tab
  - [ ] Tab 1: Compress options
    - [ ] Quality slider (1-100)
    - [ ] Token estimate display
    - [ ] Apply button
  - [ ] Tab 2: Resize options
    - [ ] Width input
    - [ ] Height input (with auto option)
    - [ ] Quality slider
    - [ ] Apply button
  - [ ] Tab 3: Convert options
    - [ ] Format dropdown (JPG, PNG, WebP, BMP)
    - [ ] Quality slider
    - [ ] Apply button

#### Project Browser Panel
- [ ] Create sidebar panel HTML
  - [ ] Panel header with close button
  - [ ] Project info bar
    - [ ] Project type icon and name
    - [ ] File count
    - [ ] Total size
  - [ ] Search/filter bar
    - [ ] Search input field
    - [ ] Refresh button
  - [ ] Filter dropdown (all files, by type)
  - [ ] File tree container (initially empty)
  - [ ] Selection info
    - [ ] Selected file count
    - [ ] Token estimate
  - [ ] Action buttons
    - [ ] Select All
    - [ ] Clear Selection
    - [ ] Add to Chat

#### File Tree Nodes (Template)
- [ ] Create file node HTML template
  - [ ] Expand/collapse toggle button
  - [ ] File/folder icon
  - [ ] Name/path label
  - [ ] File metadata (size, language)
  - [ ] Checkbox for file selection
  - [ ] Children container (recursive)

#### File Preview Modal
- [ ] Create preview modal HTML
  - [ ] Modal header with breadcrumb path
  - [ ] File info display (line count, size)
  - [ ] Code content area (with line numbers)
  - [ ] Close button

#### Context Menus
- [ ] Extract document context menu item
- [ ] Attach image context menu item
- [ ] Browse project context menu item

**Status:** ⬜ Not Started  
**Lines Written:** 0/400

---

### 3B. CSS Styling
**File:** `media/chat.css` (MODIFY - add ~200 lines)

#### Colors & Variables
- [ ] Define CSS variables for all UI elements
  - [ ] Background colors (use VS Code theme variables)
  - [ ] Text colors (use VS Code theme variables)
  - [ ] Border colors
  - [ ] Progress bar color
  - [ ] Error color
  - [ ] Success color

#### Attachment Cards
- [ ] Style .attachment-card
  - [ ] Border, padding, margin
  - [ ] Background from VS Code theme
  - [ ] Dark/light mode support

- [ ] Style card header
  - [ ] Flexbox layout
  - [ ] Icon styling
  - [ ] Filename text
  - [ ] Close button

- [ ] Style progress section
  - [ ] Progress bar with animation
  - [ ] Percentage text
  - [ ] Stage text
  - [ ] Cancel button styling

- [ ] Style content section
  - [ ] Metadata row layout
  - [ ] Icons for metadata items
  - [ ] Preview text styling
  - [ ] Action button layout

#### Progress Bar
- [ ] Style .progress-bar container
- [ ] Style .progress-fill (animated width change)
- [ ] Add smooth transitions
- [ ] Add color (from theme)

#### Buttons
- [ ] Style .btn-primary
  - [ ] Background, text color (from theme)
  - [ ] Hover state
  - [ ] Active state
  - [ ] Disabled state

- [ ] Style .btn-secondary (outline)
  - [ ] Border styling
  - [ ] Hover state
  - [ ] Text color

- [ ] Style .btn-icon (for small icons)
  - [ ] No background
  - [ ] Icon only
  - [ ] Hover effect

#### Modals
- [ ] Style .modal overlay
  - [ ] Backdrop (semi-transparent)
  - [ ] Z-index management

- [ ] Style .modal content
  - [ ] Width (responsive)
  - [ ] Max-height with scroll
  - [ ] Border and shadow
  - [ ] Padding

- [ ] Style modal header
  - [ ] Title
  - [ ] Close button position

- [ ] Style modal body
  - [ ] Form inputs
  - [ ] Labels
  - [ ] Spacing

#### Tabs
- [ ] Style .tab-buttons
  - [ ] Tab button styling
  - [ ] Active tab indicator
  - [ ] Hover effects

- [ ] Style .tab-content
  - [ ] Display/hide with display: none
  - [ ] Padding and margins
  - [ ] Form elements

#### File Tree
- [ ] Style .file-tree container
  - [ ] Scrollable area
  - [ ] Max-height
  - [ ] Borders

- [ ] Style .tree-node (recursive)
  - [ ] Indentation per level
  - [ ] Flexbox for items
  - [ ] Expandable indicators

- [ ] Style tree toggles
  - [ ] Rotation on expand/collapse
  - [ ] Transitions

- [ ] Style file/folder icons
  - [ ] Color coding by type
  - [ ] Sizing

- [ ] Style checkboxes
  - [ ] Custom checkbox styling
  - [ ] Hover effects
  - [ ] Checked state

#### File List
- [ ] Style metadata display
  - [ ] Icons before text
  - [ ] Spacing between items
  - [ ] Text sizing/color

#### Responsive Design
- [ ] Mobile-friendly layouts
- [ ] Tablet optimizations
- [ ] Desktop layouts
- [ ] Dark mode compatibility

#### Animations
- [ ] Progress bar width transition
- [ ] Modal fade-in
- [ ] Tree expand/collapse
- [ ] Button hover effects
- [ ] Loading spinner (if applicable)

**Status:** ⬜ Not Started  
**Lines Written:** 0/200

---

### 3C. JavaScript Event Handlers
**File:** `media/chat.html` → embedded script (add ~300 lines)

#### Document Card Handlers
- [ ] Handle "Remove" button click
  - [ ] Remove attachment
  - [ ] Clear extracted content
  - [ ] Update UI

- [ ] Handle "Preview" button click
  - [ ] Show document content in modal
  - [ ] Format for readability

- [ ] Handle "Copy" button click
  - [ ] Copy text to clipboard
  - [ ] Show "Copied" notification

- [ ] Handle "Include" button click
  - [ ] Add to chat message
  - [ ] Clear attachment UI
  - [ ] Enable send button

- [ ] Handle "Cancel" button click (during extraction)
  - [ ] Send cancellation to extension
  - [ ] Update progress UI

#### Image Card Handlers
- [ ] Handle "Remove" button click

- [ ] Handle "Compress" button click
  - [ ] Show compression modal
  - [ ] Show quality slider
  - [ ] Live update token estimate
  - [ ] Send compress request

- [ ] Handle "Resize" button click
  - [ ] Show resize modal
  - [ ] Update dimensions display
  - [ ] Send resize request

- [ ] Handle "Convert" button click
  - [ ] Show format selection
  - [ ] Send convert request

- [ ] Handle "Full View" button click
  - [ ] Show image in larger preview

- [ ] Handle "Include" button click
  - [ ] Add to chat message

#### Modal Handlers
- [ ] Tab switching (Compress/Resize/Convert)
  - [ ] Hide all tabs
  - [ ] Show active tab
  - [ ] Update active tab indicator

- [ ] Close modal button
  - [ ] Hide modal
  - [ ] Clear selections

- [ ] Outside click close (optional)

#### File Tree Handlers
- [ ] Expand/collapse toggle
  - [ ] Show/hide children
  - [ ] Rotate arrow icon
  - [ ] Lazy load if needed

- [ ] File selection (checkbox)
  - [ ] Update selected count
  - [ ] Update token estimate
  - [ ] Update button state

- [ ] File preview (click on file)
  - [ ] Show preview modal
  - [ ] Load file content
  - [ ] Display with syntax highlighting

- [ ] Search/filter
  - [ ] Filter tree as user types
  - [ ] Show/hide matching files
  - [ ] Clear results on clear

- [ ] Type filter dropdown
  - [ ] Filter by extension
  - [ ] Update tree display

- [ ] Refresh button
  - [ ] Rescan project
  - [ ] Update file tree

- [ ] Select All button
  - [ ] Check all visible files
  - [ ] Update counts

- [ ] Clear Selection button
  - [ ] Uncheck all
  - [ ] Reset counts

- [ ] Add to Chat button
  - [ ] Get selected files
  - [ ] Send to backend
  - [ ] Add to chat message

#### Progress Feedback
- [ ] Update progress bar animation
- [ ] Update progress text (percentage)
- [ ] Update stage text (e.g., "page 23/50")
- [ ] Show/hide cancel button

#### Message Sending
- [ ] On "Include in Chat" click
  - [ ] Add attachment content to message
  - [ ] Clear attachment UI
  - [ ] Send message
  - [ ] Log to messages array

**Status:** ⬜ Not Started  
**Lines Written:** 0/300

---

## 🔵 Phase 4: Integration & Configuration (Estimated: 5 hours)

### 4A. Package.json Updates
**File:** `package.json` (MODIFY - add ~100 lines)

#### Commands Section
- [ ] Add extractDocument command
  ```json
  {
    "command": "localAi.extractDocument",
    "title": "Local AI: Extract Document & Attach",
    "icon": "$(file-pdf)"
  }
  ```

- [ ] Add image commands
  - [ ] pickImage
  - [ ] compressImage
  - [ ] resizeImage

- [ ] Add project commands
  - [ ] openProjectBrowser
  - [ ] scanProject
  - [ ] addFilesToChat

#### Menus Section
- [ ] Add explorer/context menu items
  - [ ] Extract document (for .pdf, .docx, .txt)
  - [ ] Attach image (for image extensions)

- [ ] Add editor/context menu items
  - [ ] Same as explorer

#### Icon Reference Table (comment)
- [ ] Document: $(file-pdf)
- [ ] Image: $(file-media)
- [ ] Project: $(folder-opened)
- [ ] Compress: $(compress)
- [ ] Resize: $(screen-normal)
- [ ] etc.

**Status:** ⬜ Not Started  
**Lines Written:** 0/100

---

### 4B. Command Handlers
**File:** `src/extension.ts` (MODIFY - add ~150 lines)

#### Document Commands
- [ ] Register "localAi.extractDocument" command
  - [ ] Get active file
  - [ ] Validate it's a document
  - [ ] Call chatPanel.handleExtractDocument()

#### Image Commands
- [ ] Register "localAi.pickImage" command
  - [ ] Show file picker for images
  - [ ] Call chatPanel.handleImageUpload()

#### Project Commands
- [ ] Register "localAi.openProjectBrowser" command
  - [ ] Check workspace is open
  - [ ] Focus chat panel
  - [ ] Call chatPanel.handleScanProject()

#### Menu Integration
- [ ] Setup context menu handlers
- [ ] Update when clauses for menu visibility

**Status:** ⬜ Not Started  
**Lines Written:** 0/150

---

## 🟢 Phase 5: Testing & QA (Estimated: 12 hours)

### 5A. Backend Testing

#### Document Extraction Tests
- [ ] Test PDF extraction
  - [ ] [ ] Single-page PDF (< 1 second)
  - [ ] [ ] Multi-page PDF (< 10s)
  - [ ] [ ] Large PDF 50+ pages (< 30s)
  - [ ] [ ] PDF with scanned images (OCR)
  - [ ] [ ] Extract with timeout
  - [ ] [ ] Cancel mid-extraction

- [ ] Test DOCX extraction
  - [ ] [ ] Simple DOCX
  - [ ] [ ] DOCX with tables
  - [ ] [ ] DOCX with large content

- [ ] Test image extraction
  - [ ] [ ] PNG image
  - [ ] [ ] JPG image
  - [ ] [ ] Image with text (OCR)
  - [ ] [ ] Image with no text

- [ ] Test text file extraction
  - [ ] [ ] UTF-8 text
  - [ ] [ ] Latin-1 text
  - [ ] [ ] Large text file

- [ ] Error cases
  - [ ] [ ] File not found
  - [ ] [ ] File too large (> 25MB)
  - [ ] [ ] Corrupted file
  - [ ] [ ] Permission denied
  - [ ] [ ] Wrong file type

#### Image Processing Tests
- [ ] Metadata extraction
  - [ ] [ ] Various formats (PNG, JPG, WebP, BMP)
  - [ ] [ ] Different dimensions
  - [ ] [ ] With/without DPI
  - [ ] [ ] With/without alpha channel

- [ ] Compression
  - [ ] [ ] Quality 100 (no loss)
  - [ ] [ ] Quality 75 (default)
  - [ ] [ ] Quality 50 (aggressive)
  - [ ] [ ] Token estimation accuracy

- [ ] Resize
  - [ ] [ ] Various width/height combinations
  - [ ] [ ] Aspect ratio maintenance
  - [ ] [ ] Quality preservation

- [ ] Format conversion
  - [ ] [ ] PNG to JPG
  - [ ] [ ] JPG to WebP
  - [ ] [ ] JPG to PNG
  - [ ] [ ] Error handling (unsupported format)

#### Project Scanning Tests
- [ ] Small project (< 100 files)
  - [ ] [ ] Scan completes in < 2s
  - [ ] [ ] File tree accurate
  - [ ] [ ] Language detection correct
  - [ ] [ ] .gitignore respected

- [ ] Large project (100-500 files)
  - [ ] [ ] Scan completes in < 5s
  - [ ] [ ] File count correct
  - [ ] [ ] Common junk files excluded

- [ ] Very large project (500+ files)
  - [ ] [ ] Respects max_files limit
  - [ ] [ ] No timeout
  - [ ] [ ] Performance acceptable

- [ ] File reading
  - [ ] [ ] Single file read (< 1s)
  - [ ] [ ] Multiple file read (< 5s)
  - [ ] [ ] Token estimation (ballpark correct)

- [ ] .gitignore matching
  - [ ] [ ] Respect .gitignore patterns
  - [ ] [ ] Apply default patterns
  - [ ] [ ] No false positives/negatives

#### Integration Tests
- [ ] Combined operations
  - [ ] [ ] Extract PDF + read project files + chat
  - [ ] [ ] Upload image + compress + chat
  - [ ] [ ] Browse project + select files + chat

**Status:** ⬜ Not Started  
**Tests Passed:** 0/60

---

### 5B. Frontend Testing

#### Document UI Tests
- [ ] Attachment card renders correctly
- [ ] Progress bar updates smoothly
- [ ] Progress text updates (% and stage)
- [ ] Cancel button works
- [ ] Error messages display clearly
- [ ] After completion, preview shows
- [ ] Copy button copies text
- [ ] Include button adds to chat

#### Image UI Tests
- [ ] Image card shows metadata
- [ ] Thumbnail displays
- [ ] OCR text shows (if detected)
- [ ] Compress modal opens
- [ ] Quality slider works
- [ ] Token estimate updates live
- [ ] Resize modal opens/closes
- [ ] Convert modal shows formats
- [ ] Include button works

#### Project Browser Tests
- [ ] Browser panel opens
- [ ] Project info displays correctly
- [ ] File tree renders
- [ ] Expand/collapse works
- [ ] Search/filter works
- [ ] File selection works
- [ ] Token estimate calculates
- [ ] Preview modal shows file
- [ ] Add to Chat button works

#### Integration Tests
- [ ] All features work in sequence
- [ ] State management correct
- [ ] No memory leaks
- [ ] No console errors
- [ ] Dark/light theme work

**Status:** ⬜ Not Started  
**Tests Passed:** 0/40

---

### 5C. End-to-End Tests

#### User Scenario 1: Document Analysis
1. [ ] User right-clicks PDF in explorer
2. [ ] Clicks "Extract & Attach"
3. [ ] File extraction starts
4. [ ] Progress bar shows (0-100%)
5. [ ] "OCR page X/Y" shows during OCR
6. [ ] Extraction completes
7. [ ] Document card shows preview
8. [ ] User clicks "Include in Chat"
9. [ ] Message sent to AI
10. [ ] AI responds with analysis

#### User Scenario 2: Image Processing
1. [ ] User clicks "Attach Image"
2. [ ] Selects image file
3. [ ] Image card shows metadata
4. [ ] User clicks "Compress"
5. [ ] Compression modal opens
6. [ ] User adjusts quality
7. [ ] Token estimate updates
8. [ ] User clicks "Apply"
9. [ ] Compressed version shown
10. [ ] User clicks "Include in Chat"
11. [ ] Message sent to AI
12. [ ] AI responds with analysis

#### User Scenario 3: Project Analysis
1. [ ] User clicks "Browse Project"
2. [ ] Project scanning starts
3. [ ] File tree renders
4. [ ] User searches for file (e.g., "app.ts")
5. [ ] Tree filters to matches
6. [ ] User selects 2 files
7. [ ] Token estimate shows ~1000
8. [ ] User clicks "Add to Chat"
9. [ ] Files loaded from backend
10. [ ] Chat shows file previews
11. [ ] User asks AI to analyze
12. [ ] AI responds about code

#### Cross-Browser Tests (if applicable)
- [ ] Latest Chrome/Chromium
- [ ] Latest Firefox
- [ ] Latest Safari
- [ ] VS Code Insiders

**Status:** ⬜ Not Started  
**Scenarios Passed:** 0/4

---

### 5D. Performance Testing

#### Benchmarks to Hit
- [ ] PDF extract (10 pages, no OCR): < 5s
- [ ] PDF extract (50 pages, mixed): < 30s
- [ ] Image metadata: < 1s
- [ ] Image compress: < 3s
- [ ] Project scan (100 files): < 2s
- [ ] Project scan (500 files): < 5s
- [ ] File read (single): < 1s
- [ ] Chat with attachment: < 2s

#### Memory Tests
- [ ] Baseline memory (startup): < 500MB
- [ ] After PDF extract: < 700MB
- [ ] After multiple operations: < 1GB
- [ ] After closing attachment: memory freed

#### Load Tests
- [ ] Multiple attachments (3-5): no crashes
- [ ] Large project scan: no timeout
- [ ] Rapid operations: queued properly
- [ ] Cancellation: cleanup works

**Status:** ⬜ Not Started  
**Benchmarks Met:** 0/8

---

## 🟣 Phase 6: Deployment & Documentation (Estimated: 3 hours)

### 6A. Documentation

#### User Guide
- [ ] Create USAGE_GUIDE.md
  - [ ] How to extract documents
  - [ ] How to process images
  - [ ] How to browse project
  - [ ] How to analyze with AI

#### Troubleshooting Guide
- [ ] Create TROUBLESHOOTING.md
  - [ ] Common issues and solutions
  - [ ] Performance tuning
  - [ ] Error messages explained

#### Configuration Guide
- [ ] Update README.md with new features
- [ ] Document settings/options
- [ ] Add screenshots/GIFs

#### API Documentation
- [ ] Document endpoints
- [ ] Request/response formats
- [ ] Error codes
- [ ] Rate limits

**Status:** ⬜ Not Started

---

### 6B. Package & Release

- [ ] Update version number (0.1.0 → 0.2.0)
- [ ] Update CHANGELOG.md
- [ ] Compile TypeScript: `npm run compile`
- [ ] Package VSIX: `npx @vscode/vsce package`
- [ ] Test VSIX installation
- [ ] Create GitHub release
- [ ] Update marketplace listing (if published)

**Status:** ⬜ Not Started

---

## 📊 Summary

| Phase | Tasks | Hours | Status |
|-------|-------|-------|--------|
| Phase 0: Prep | 19 | 2 | ⬜ |
| Phase 1: Backend | 71 | 10 | ⬜ |
| Phase 2: Frontend TS | 35 | 8 | ⬜ |
| Phase 3: Frontend UI | 50 | 10 | ⬜ |
| Phase 4: Integration | 15 | 5 | ⬜ |
| Phase 5: Testing | 60+ | 12 | ⬜ |
| Phase 6: Deploy | 10 | 3 | ⬜ |
| **TOTAL** | **~260** | **50** | **⬜** |

---

## 🎯 Tracking Progress

### How to Use This Checklist

1. **Daily Stand-up**
   - Check off completed items
   - Note any blockers
   - Update time estimates

2. **Phase Completion**
   - Don't move to next phase until ≥80% done
   - Run test suite for each phase
   - Update status (⬜ → 🟠 → 🟡 → 🟢)

3. **Quality Gates**
   - Code review before merging
   - All tests passing
   - No critical bugs
   - Documentation complete

### Status Legend
```
⬜ Not Started
🟠 In Progress (0-30%)
🟡 In Progress (30-70%)
🟢 In Progress (70-100%)
✅ Complete
⚠️ Blocked
❌ Failed (needs rework)
```

### Quick Status Update Template
```markdown
**Date:** 2026-12-31
**Phase:** 1 (Backend)
**Progress:** 🟡 45%

Completed Today:
- [x] image_processor.py core methods
- [x] get_metadata() implementation
- [x] Server endpoint stubs

In Progress:
- [ ] compress_for_llm() edge cases
- [ ] Error handling

Blockers:
- None

Time Tracking:
- Estimate: 10 hours
- Spent: 4.5 hours
- Remaining: ~5.5 hours
```

---

**Ready to start? Pick a task and begin! 🚀**

Remember:
- Take breaks every hour
- Run tests frequently
- Commit regularly
- Document as you go
- Ask for help if stuck!