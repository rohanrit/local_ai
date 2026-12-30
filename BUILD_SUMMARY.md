# Rit AI v0.2.0 - Build Complete

## 🎉 Build Summary

**Extension Name:** Rit AI - Local Coding Agent  
**Version:** 0.2.0  
**Publisher ID:** rit-ai  
**Package ID:** ritai  

**Build Output:** `rit-ai-assistant-0.2.0.vsix` (1,036,776 bytes)

---

## 📦 Installation

### From VSIX File
1. In VS Code, go to **Extensions** (Ctrl+Shift+X / Cmd+Shift+X)
2. Click **Views and More Actions** (⋯) → **Install from VSIX**
3. Select `rit-ai-assistant-0.2.0.vsix`
4. Reload VS Code when prompted

### From VS Code Marketplace (when published)
```
Search for "Rit AI" and install from the marketplace
```

---

## 🚀 First-Time Setup

When you first open the extension:

1. **Auto-Enable:** Rit AI coding agent is **enabled by default** with a welcome dialog
2. **Quick Setup:** Optionally configure:
   - Python path (auto-detected or custom)
   - Backend port (default: 8765)
   - Model directories
3. **Load a Model:** Use `Model > Load` to select a local GGUF model (llama.cpp format)

---

## ⚙️ Configuration Settings

All settings are under `ritai.*`:

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `ritai.enabled` | boolean | `true` | Master on/off switch for the agent |
| `ritai.agentMode` | string | `interactive` | `interactive` (ask once/session), `auto` (auto-apply after first OK), `manual` (suggestions only) |
| `ritai.autoFormatCode` | boolean | `true` | Auto-format files after agent changes |
| `ritai.confirmLargeChanges` | boolean | `true` | Always ask for review on large changes (>5 files) |
| `ritai.maxFilesPerOperation` | number | `10` | Max files a single agent operation can change |
| `ritai.pythonPath` | string | `python` | Python executable (ignored if `ritai.useWsl=true`) |
| `ritai.useWsl` | boolean | `false` | Run backend in WSL (Linux) instead of Windows |
| `ritai.wslDistro` | string | `Ubuntu` | WSL distro name |
| `ritai.backendHost` | string | `127.0.0.1` | Backend server host |
| `ritai.backendPort` | number | `8765` | Backend server port |
| `ritai.autoStartBackend` | boolean | `true` | Auto-start backend when opening chat |
| `ritai.maxTokens` | number | `2048` | Max tokens per AI response |
| `ritai.temperature` | number | `0.2` | Sampling temperature (0–2) |

---

## 🎯 Core Features

### Chat Panel (`Chat` tab in Rit AI sidebar)
- Real-time streaming chat with your local model
- Collapsible **Model** section with:
  - Model selection / loading
  - Live loading/loaded status
  - Refresh, settings, and clear buttons
- File / image attachment for context
- Document extraction (OCR for PDFs, images)

### Agent Panel (`Agent` tab in Rit AI sidebar)
- **8 Quick Actions:**
  - 🔧 Generate, Refactor, Fix Bugs
  - 📝 Generate Tests, Docs
  - 🔒 Security Analysis
  - ⚡ Performance Optimization
  - 👁️ Code Review
- **9th Action:** Project Analysis (structural insights)
- **Status Display:** Current model, agent readiness
- **On/Off Toggle:** Enable/disable agent from panel or status bar

### Tasks & History Views
- **Tasks:** Running agent operations
- **History:** Completed changes with **Undo** button

### Safe File Editing
- ✅ Writes confined to **current project directory only**
- ✅ Path-traversal and protected-path checks (`.git`, `.env`, `node_modules`, etc.)
- ✅ **Ask once per session** (1-hour window) for approval
- ✅ Diff preview before applying changes
- ✅ Atomic apply with automatic rollback on error
- ✅ Auto-format after changes (optional)
- ✅ Full undo support with change history
- ✅ Audit log at `~/.ritai/agent_audit.log`

---

## 📋 Usage Guide

### Generate Code
1. Click **Generate** in Agent panel (or run `Rit AI Agent: Generate Code`)
2. Describe what you want (e.g., "a TypeScript debounce function")
3. Review and approve the generated code
4. Apply to the active editor

### Refactor / Fix Bugs / Generate Tests
1. Select code in editor
2. Right-click → Choose **Rit AI: Refactor**, **Fix Bugs**, or **Generate Tests**
3. Review the AI suggestions (shown as markdown or applied to file)
4. Approve when prompted

### Security & Performance Analysis
1. Select code or run from Agent panel
2. AI scans for vulnerabilities, bottlenecks, inefficiencies
3. Review findings and proposed fixes

### Project Analysis
1. Click **Project Analysis** in Agent panel
2. AI analyzes your project structure, dependencies, and architecture
3. Reports recommendations for improvement

### Undo Last Change
1. Click **Undo** in History view, or
2. Run `Rit AI: Undo Last Agent Change`

---

## 🔐 Security & Permissions

### Approval Flow
1. **First agent change in session:**  
   Modal dialog asks: *"Allow Rit AI to modify N files inside the current project for this session?"*
2. **User approves:** All subsequent changes in that session (1 hour) are auto-approved
3. **Large changes:** >5 files or deletes always ask, even if already approved once

### Project Root Validation
- Writes are **strictly confined** to the current workspace folder
- Relative paths are resolved from project root
- Path traversal attempts (e.g., `../../../etc/passwd`) are blocked
- Protected directories are blacklisted: `.git`, `.env`, `node_modules`, `dist`, `build`, `.vscode`, `__pycache__`, `.venv`, `venv`

### Audit Logging
- All agent decisions logged to `~/.ritai/agent_audit.log` (JSON format)
- Includes timestamp, project root, decision (approved/rejected), affected files

### Change History
- Stored in `~/.ritai/change_history.json`
- Last 100 changes tracked
- Can be used to undo or review past agent modifications

---

## 🛠️ Backend Requirements

The extension includes a **FastAPI Python backend** that wraps your local LLM:

**Required:**
- Python 3.8+ (auto-installed as managed venv, or bring your own)
- `llama-cpp-python` for model inference
- `FastAPI`, `uvicorn` for HTTP server

**Setup:**
- On first run, extension automatically creates a managed Python virtual environment (Windows) or uses `~/ai-proj-venv` (WSL/Linux)
- Run `Rit AI: Setup / Repair Environment` to fix any issues

**WSL Fallback:**
- If Windows blocks `llama-cpp-python` DLLs (Smart App Control), enable `ritai.useWsl` and run in WSL Linux instead

---

## 📂 Project Structure

```
local_ai/
├── package.json              # VS Code extension metadata
├── src/
│   ├── extension.ts          # Entry point, command registration
│   ├── backendClient.ts      # HTTP client to Python backend
│   ├── chatPanel.ts          # Chat webview provider
│   ├── agentPanel.ts         # Agent control webview
│   ├── agentCommands.ts      # Agent operation handlers
│   ├── agentActivation.ts    # First-run setup, settings migration
│   ├── agentPermissions.ts   # Approval, path validation
│   ├── fileChangeManager.ts  # File I/O, diff, undo
│   ├── agentTaskProvider.ts  # Tasks/history tree views
│   └── types.ts              # Shared TypeScript types
├── media/
│   ├── chat.{html,js,css}    # Chat panel UI
│   ├── agent.{html,js,css}   # Agent panel UI
│   └── activity-icon.png     # Activity bar icon
├── backend/
│   ├── server.py             # FastAPI HTTP server
│   └── ai_core/
│       ├── agent.py          # Agent prompt building + LLM calls
│       ├── engine.py         # Local model inference (llama-cpp)
│       ├── downloader.py     # Model catalog & download
│       ├── project_reader.py # Project scanning
│       ├── file_reader.py    # File extraction
│       └── image_processor.py # Image OCR
├── out/                      # Compiled JavaScript (generated by tsc)
└── BUILD_SUMMARY.md          # This file
```

---

## 📡 Backend API

The Python backend exposes these endpoints:

### Chat
- `POST /chat` → Stream or batch response from loaded model
- `POST /chat/stop` → Cancel ongoing generation

### Models
- `GET /models` → List local + downloadable models
- `GET /models/dirs` → Configured model directories
- `POST /models/load` → Load a GGUF model
- `POST /models/refresh` → Rescan for new models

### Agent (New in v0.2.0)
- `POST /agent/run` → Run a coding agent operation
  - Operations: `generate-code`, `refactor-code`, `analyze-bugs`, `generate-tests`, `generate-documentation`, `security-analysis`, `performance-analysis`, `code-review`, `project-analysis`
  - Returns: LLM response + extracted code block
- `POST /agent/apply-changes` → Atomically write validated file changes
  - Validates all paths are inside project root
  - Applies with rollback on failure

---

## ⚡ Performance Tips

1. **Use smaller models** for faster responses (e.g., Mistral 7B instead of Llama2 13B)
2. **Increase `ritai.maxTokens`** only if you need longer responses (default 2048)
3. **Lower `ritai.temperature`** (0.1–0.3) for more focused/deterministic code
4. **GPU acceleration:** Ensure `llama-cpp-python` is built with CUDA/Metal support

---

## 🐛 Troubleshooting

### Backend won't start
1. Check **Rit AI** output channel for errors
2. Run **Rit AI: Setup / Repair Environment** to fix dependencies
3. Verify Python is installed: `python --version`

### Model won't load
1. Ensure model file is in a configured directory
2. Check file is a valid GGUF (llama.cpp) format
3. If file is very large, may take several seconds

### Agent tasks timeout
1. Increase `ritai.requestTimeoutMs` (default 300,000 ms = 5 min)
2. Try a faster/smaller model
3. Check backend logs: **View** → **Output** → **Rit AI**

### Path access errors
1. Verify file is inside current workspace folder
2. Check if path contains protected parts (`.git`, `node_modules`, etc.)
3. Use relative paths from project root

### WSL connection fails
1. Ensure WSL distro is installed: `wsl --list`
2. Set correct distro name in `ritai.wslDistro`
3. Verify WSL Python is at the path in `ritai.wslPythonPath`

---

## 📊 Settings Migration

If you used **Local AI Assistant** (v0.1.x):
- All `localAi.*` settings are **automatically migrated** to `ritai.*` on first activation
- No action needed — it's silent and transparent

---

## 🔄 Changelog

### v0.2.0 (Current)
- ✨ **Rit AI Coding Agent** with 8 core operations + project analysis
- ✨ **Collapsible Model section** with right-end chevron and model status display
- ✨ **Safe file editing** with strict project-root validation, once-per-session approval, diff preview, undo
- ✨ **Task & History views** for running/completed agent operations
- ✨ **On/off switch** (status bar + settings)
- ✨ **Branding:** New name, icons, theme colors
- 🔄 **Silent settings migration** from localAi → ritai

### v0.1.x (Previous)
- Local model chat with streaming
- Model management & download
- File/image attachment
- OCR extraction

---

## 📄 License

MIT — See `LICENSE` file in the extension

---

## 💬 Support

For issues, feature requests, or questions:
1. Check the **Rit AI** output channel for detailed error messages
2. Review this BUILD_SUMMARY.md for common solutions
3. Open an issue in the project repository

---

**Happy coding with Rit AI! 🚀**
