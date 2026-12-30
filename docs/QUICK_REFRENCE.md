# ⚡ Quick Reference: VS Code Extension Enhancement

## 🎯 Three Features - Side by Side

### **1. 📄 Document + OCR** | **2. 🖼️ Image Manipulation** | **3. 📁 Project Files**
---|---|---
Extract PDF/DOCX/TXT | Compress/Resize images | Browse & select files
Stream OCR progress | Extract metadata | Multi-file context
Show extracted text | Convert formats | Smart .gitignore
Error recovery | Token estimation | File search/filter

---

## 🔧 Backend Changes (Python)

### New Files
```
📄 backend/ai_core/image_processor.py        (300 lines)
📄 backend/ai_core/project_reader.py         (400 lines)
📝 backend/requirements.txt                   (+1 line: pathspec)
```

### Modified Files
```
✏️ backend/server.py                         (+250 lines, 7 endpoints)
```

### New Endpoints
```
POST   /files/extract                        📄 Document extraction
POST   /images/metadata                      🖼️ Image metadata
POST   /images/compress                      📉 Image compression
POST   /images/resize                        📏 Image resize
POST   /images/convert                       🔄 Format conversion
POST   /project/scan                         📁 Scan project
GET    /project/files                        📋 List files
POST   /project/read                         📖 Read file contents
GET    /project/info                         ℹ️ Project info
```

---

## 🖼️ Frontend Changes (TypeScript/HTML)

### Modified Files
```
✏️ src/backendClient.ts                      (+150 lines, 10 methods)
✏️ src/chatPanel.ts                          (+200 lines, event handlers)
✏️ src/types.ts                              (+80 lines, 8 new interfaces)
✏️ media/chat.html                           (+400 lines, 3 new panels)
✏️ media/chat.css                            (+200 lines, new styles)
✏️ package.json                              (+100 lines, commands/menus)
```

### New Methods in BackendClient
```typescript
extractFile(path, options)                   📄
cancelExtraction()                           ⏹️
getImageMetadata(path)                       🖼️
compressImage(path, options)                 📉
resizeImage(path, options)                   📏
convertImage(path, format)                   🔄
scanProject()                                📁
getProjectFiles(type)                        📋
readProjectFiles(paths)                      📖
getProjectInfo()                             ℹ️
```

---

## 🎨 UI Components to Add

### Document Panel
```
┌─────────────────────────┐
│ 📄 document.pdf         │
│ ✓ 45% [████░░░░░]       │
│ 🔍 OCR page 23/50       │
│ [Cancel] [Preview]      │
└─────────────────────────┘
```

### Image Panel
```
┌─────────────────────────┐
│ 🖼️ screenshot.png       │
│ 2048×1536 | 850KB | PNG │
│ ┌─────────────────────┐ │
│ │   [Thumbnail]       │ │
│ └─────────────────────┘ │
│ [⚙️ Compress] [📏 Resize]│
└─────────────────────────┘
```

### Project Panel
```
┌─────────────────────────┐
│ 📁 Project: my-app      │
│ [🔍 Search] [↻ Refresh] │
│ ┌─────────────────────┐ │
│ │ 📂 src/             │ │
│ │  ☐ app.ts (2.3KB)  │ │
│ │  ☑ utils.ts (1.5KB)│ │
│ │ 📂 tests/           │ │
│ └─────────────────────┘ │
│ [+ Add to Chat]         │
└─────────────────────────┘
```

---

## 🎯 VS Code Icons Used

### Document Feature
```
$(file-pdf)              📄 PDF file
$(file-word)             📄 Word file  
$(sync)                  🔄 Extracting
$(search)                🔍 OCR
$(eye)                   👁️ Preview
$(copy)                  📋 Copy
$(stop)                  ⏹️ Cancel
```

### Image Feature
```
$(file-media)            🖼️ Image file
$(inspect)               📏 Dimensions
$(file-binary)           💾 File size
$(compress)              📉 Compress
$(screen-normal)         ⚙️ Resize
$(check)                 ✅ Done
```

### Project Feature
```
$(folder-opened)         📁 Project
$(file)                  📄 File
$(refresh)               ↻ Scan
$(search)                🔍 Search
$(chevron-right)         ▶️ Expand
$(chevron-down)          ▼ Collapse
$(add)                   ➕ Add
$(close)                 ✕ Remove
```

---

## ⚙️ Configuration Updates

### Add to `package.json` → `contributes.commands`
```json
{
  "command": "localAi.extractDocument",
  "title": "Local AI: Extract Document & Attach",
  "icon": "$(file-pdf)"
},
{
  "command": "localAi.pickImage", 
  "title": "Local AI: Attach Image",
  "icon": "$(file-media)"
},
{
  "command": "localAi.openProjectBrowser",
  "title": "Local AI: Browse Project Files",
  "icon": "$(folder-opened)"
}
```

### Add to `package.json` → `contributes.menus.explorer/context`
```json
{
  "command": "localAi.extractDocument",
  "when": "resourceExtname =~ /\\.(pdf|docx?|txt)$/i",
  "group": "localAi@1"
},
{
  "command": "localAi.pickImage",
  "when": "resourceExtname =~ /\\.(png|jpg|jpeg|webp|bmp|gif)$/i",
  "group": "localAi@2"
}
```

---

## 🚀 Implementation Timeline

### **Phase 1: Backend (Week 1)**
```
Day 1-2: Create image_processor.py + project_reader.py
Day 3:   Add endpoints to server.py
Day 4:   Error handling + validation
Day 5:   Testing + documentation
```

### **Phase 2: Frontend (Week 2)**
```
Day 1-2: Add BackendClient methods + types
Day 3:   Build UI components (chat.html)
Day 4:   Event handlers + styling
Day 5:   Integration + testing
```

### **Parallel Work**
```
Throughout: Testing, bug fixes, documentation
```

---

## 📊 Effort Breakdown

| Component | Backend | Frontend | Total |
|-----------|---------|----------|-------|
| Document | 150 lines | 300 lines | 450 |
| Images | 200 lines | 300 lines | 500 |
| Project | 400 lines | 300 lines | 700 |
| Integration | 100 lines | 230 lines | 330 |
| **TOTAL** | **~950** | **~1130** | **~2080** |

**Estimated Time:** 40-50 developer hours

---

## ✅ Dependencies Checklist

### Backend (Python)
```
✅ fastapi              - Already installed
✅ pillow               - Already installed
✅ pypdf                - Already installed
✅ pymupdf              - Already installed
✅ rapidocr-onnxruntime - Already installed
✅ python-docx          - Already installed
❌ pathspec             - NEEDS TO BE ADDED
```

### Frontend (TypeScript)
```
✅ @types/vscode       - Already available
✅ @types/node         - Already available
✅ typescript           - Already available
✅ HTML/CSS            - Already available
```

---

## 🧪 Testing Checklist

### Document Feature Tests
- [ ] Single-page PDF extraction
- [ ] Multi-page PDF extraction  
- [ ] PDF with OCR pages
- [ ] DOCX extraction
- [ ] Large file handling (25MB limit)
- [ ] Cancellation mid-extraction
- [ ] Timeout handling
- [ ] Error messages clear

### Image Feature Tests
- [ ] Image metadata extraction
- [ ] Image compression (quality levels)
- [ ] Image resize (maintain aspect ratio)
- [ ] Format conversion (PNG→JPG→WebP)
- [ ] OCR text detection
- [ ] Large image handling
- [ ] Multiple formats (PNG, JPG, WebP, BMP)
- [ ] Token estimation accuracy

### Project Feature Tests
- [ ] Project scanning (small projects)
- [ ] Large project handling (500+ files)
- [ ] .gitignore pattern matching
- [ ] File filtering by type
- [ ] File search functionality
- [ ] Multi-file selection
- [ ] File preview rendering
- [ ] Token estimation for multi-file

### Integration Tests
- [ ] Document + Chat flow
- [ ] Image + Chat flow
- [ ] Project files + Chat flow
- [ ] All three features together
- [ ] Error handling throughout
- [ ] Progress feedback visible
- [ ] Cancellation works
- [ ] UI responsive

---

## 🎓 Code Structure Overview

### Backend
```python
# file_reader.py (exists)
  → extract_content(path, progress_callback, stop_event)

# image_processor.py (NEW)
  → ImageProcessor.resize()
  → ImageProcessor.compress_for_llm()
  → ImageProcessor.get_metadata()
  → ImageProcessor.convert_format()

# project_reader.py (NEW)
  → ProjectReader.scan_tree()
  → ProjectReader.detect_project_type()
  → ProjectReader.read_file()
  → ProjectReader.should_ignore()

# server.py (extend)
  → @app.post("/files/extract")
  → @app.post("/images/metadata")
  → @app.post("/images/compress")
  → @app.post("/images/resize")
  → @app.post("/images/convert")
  → @app.post("/project/scan")
  → @app.get("/project/files")
  → @app.post("/project/read")
```

### Frontend
```typescript
// types.ts (extend)
  → FileExtractionProgress
  → ExtractedContent
  → ImageMetadata
  → CompressOptions
  → FileNode
  → ProjectInfo

// backendClient.ts (extend)
  → extractFile()
  → cancelExtraction()
  → getImageMetadata()
  → compressImage()
  → resizeImage()
  → convertImage()
  → scanProject()
  → getProjectFiles()
  → readProjectFiles()
  → getProjectInfo()

// chatPanel.ts (extend)
  → handleFileExtraction()
  → handleImageUpload()
  → handleProjectScan()
  → updateProgress()
  → handleCancel()

// chat.html (extend)
  → DocumentPanel
  → ImagePanel
  → ProjectPanel
  → PreviewModals
```

---

## 🔐 Error Handling Strategy

### File Errors
```
❌ File not found        → "File not found: {path}"
❌ File too large        → "File exceeds 25MB limit"
❌ Permission denied     → "Access denied: check permissions"
❌ Corrupted file        → "Cannot read file: corrupted format"
```

### Processing Errors
```
❌ OCR failed            → "OCR processing failed, using text extraction"
❌ Timeout               → "Processing timeout (5min), showing partial results"
❌ Cancelled             → "Processing cancelled by user"
❌ No content            → "No extractable content found in file"
```

### Backend Errors
```
❌ Service unavailable   → "Backend service not responding"
❌ Invalid request       → "Invalid parameters provided"
❌ Out of memory         → "Insufficient memory for operation"
❌ Disk full             → "Insufficient disk space"
```

---

## 📈 Performance Targets

| Operation | Target | Notes |
|-----------|--------|-------|
| PDF extract (10 pages) | < 5s | No OCR |
| PDF extract (10 pages) | < 15s | With OCR |
| PDF extract (50 pages) | < 30s | Mixed text+OCR |
| Image metadata | < 1s | Fast operation |
| Image compress | < 3s | Quality 75 |
| Project scan (100 files) | < 2s | No content read |
| Project scan (500 files) | < 5s | Respects limits |
| File content read | < 1s | Per file |

---

## 🛡️ Security Considerations

```
✅ File path validation - Check within workspace
✅ File size limits - 25MB max
✅ Timeout limits - 5 minute max per operation
✅ Pattern matching - Use pathspec library
✅ No execution - Only read/analyze files
✅ Temp file cleanup - Remove after use
✅ Error info - Don't leak system paths
```

---

## 📚 Documentation to Create

After implementation:

1. **User Guide** - How to use each feature
2. **API Documentation** - Endpoint reference
3. **Configuration Guide** - Settings & options
4. **Troubleshooting** - Common issues
5. **Performance Guide** - Optimization tips
6. **Security Guide** - File handling best practices

---

## 🎉 Success Metrics

After implementation, the extension should support:

```
✅ Document Processing
   - PDF/DOCX/TXT files in chat
   - Automatic OCR for scanned pages
   - Streaming progress feedback
   - Large file handling (up to 25MB)

✅ Image Analysis
   - Multiple image formats
   - Automatic OCR detection
   - Compression for LLM context
   - Format conversion options

✅ Project Analysis
   - Browse workspace files
   - Respect .gitignore patterns
   - Multi-file context in chat
   - Automatic language detection
```

**Result:** Full "AI-powered code analysis companion" for VS Code!

---

**Ready to implement? Let's build this! 🚀**