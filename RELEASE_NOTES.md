# Rit AI v0.2.0 - Release Notes

> **Transform your locally installed AI models into autonomous coding agents inside VS Code**

---

## 🎉 What's New in v0.2.0

This release transforms **Local AI Assistant** into **Rit AI**, a full-featured local coding agent framework with safe file editing, semantic agents, and a reimagined UI.

### Major Features

#### 1. **Collapsible Model Section** 📦
- **Right-aligned chevron** (▼/▶) in both Chat and Agent panels
- **Model loading/loaded status** displayed inside the section
- Collapse state persisted across sessions
- Color-coded status: green (ready), yellow (loading/warning), red (error)

#### 2. **Rit AI Coding Agent** 🤖
Eight powerful operations to automate coding tasks:

| Operation | Use Case |
|-----------|----------|
| **Generate Code** | Create new code from specification |
| **Refactor** | Improve readability & maintainability |
| **Fix Bugs** | Identify and repair bugs |
| **Generate Tests** | Create comprehensive unit tests |
| **Documentation** | Add docstrings & comments |
| **Security** | Find & fix vulnerabilities |
| **Performance** | Optimize algorithms & resource use |
| **Code Review** | Comprehensive style & quality review |
| **Project Analysis** | Structural insights & recommendations |

#### 3. **Safe File Editing** 🔒
- **Project-confined writes**: Files can only be modified inside the current workspace folder
- **Path-traversal protection**: Blocks `../../../etc/passwd` and similar attempts
- **Protected directories**: Blacklists `.git`, `.env`, `node_modules`, `dist`, `.vscode`, etc.
- **Atomic operations**: All changes applied together or rolled back on error
- **Diff preview**: Review proposed changes before applying
- **Full undo**: Change history lets you revert any agent modification
- **Audit logging**: Track all agent decisions in `~/.ritai/agent_audit.log`

#### 4. **Ask-Once-Per-Session Approval** ✅
- **First agent action**: Modal dialog asks for permission
- **1-hour session window**: Subsequent changes auto-approved within the session
- **Large changes always ask**: >5 files or deletes always require re-approval
- **Minimal friction**: Approvals saved per project, never blocks critical workflows

#### 5. **New Agent Panel** 🎛️
- **8 quick action buttons** for all agent operations
- **Model status display** (ready/loading/error)
- **On/off toggle** to enable/disable the agent
- **Mode selector**: Choose between `interactive`, `auto`, or `manual` approval modes
- **Refresh, settings, and help buttons**

#### 6. **Tasks & History Views** 📋
- **Tasks tab**: Running agent operations with live status
- **History tab**: Completed changes with undo button
- **Change tracking**: View which files were modified and when
- **Undo support**: Revert any applied change to its original state

#### 7. **Agent Auto-Activation** 🚀
- **Enabled by default** when you install the extension
- **Welcome dialog** on first use with quick-start options
- **Silent settings migration** from `localAi.*` to `ritai.*`
- **No action required** — it just works

#### 8. **Branding & Identity** 🎨
- **New extension name**: Rit AI - Local Coding Agent
- **New publisher**: rit-ai
- **New package ID**: ritai (all commands/settings use `ritai.*`)
- **New icons**: 1024x1024 gallery icon, optimized 128x128 activity bar icon
- **Cleaner namespace**: Consistent configuration across all features

---

## 📊 Comparison: v0.1 → v0.2

| Feature | v0.1 | v0.2 |
|---------|------|------|
| Chat with local models | ✅ | ✅ |
| Model management | ✅ | ✅ Improved |
| File/image attachment | ✅ | ✅ |
| Code assistance | ✅ Chat only | ✅ 8 agent ops |
| **Collapsible UI** | ❌ | ✅ **NEW** |
| **Model status** | ❌ | ✅ **NEW** |
| **Safe file writing** | ❌ | ✅ **NEW** |
| **Agent on/off** | ❌ | ✅ **NEW** |
| **Tasks/history** | ❌ | ✅ **NEW** |
| **Path validation** | ❌ | ✅ **NEW** |
| **Atomic apply** | ❌ | ✅ **NEW** |
| **Undo support** | ❌ | ✅ **NEW** |
| **Audit logging** | ❌ | ✅ **NEW** |
| **Code review** | ❌ | ✅ **NEW** |
| **Security analysis** | ❌ | ✅ **NEW** |
| **Performance opt** | ❌ | ✅ **NEW** |
| **Auto-enable** | ❌ | ✅ **NEW** |
| **Settings migration** | ❌ | ✅ **NEW** |

---

## 🔧 Technical Improvements

### Backend (`backend/server.py`, `backend/ai_core/agent.py`)
- ✅ **New `/agent/run` endpoint**: Execute any agent operation (9 types)
- ✅ **New `/agent/apply-changes` endpoint**: Atomic file writes with validation
- ✅ **Path security**: Strict project-root validation, traversal protection, blacklisted dirs
- ✅ **Error handling**: Automatic rollback on write failures
- ✅ **Prompt engineering**: Optimized prompts per operation for better LLM results

### Frontend (`src/agentPanel.ts`, `src/agentCommands.ts`, `media/agent.*`)
- ✅ **TypeScript modules**: Clean separation of concerns
  - `agentPanel.ts`: Webview UI provider
  - `agentCommands.ts`: Command handlers & operation dispatch
  - `agentPermissions.ts`: Permission approval & path validation
  - `fileChangeManager.ts`: File I/O, diff, undo, history
  - `agentActivation.ts`: First-time setup, settings migration
  - `agentTaskProvider.ts`: Tree views for tasks & history

- ✅ **CSS improvements**: Collapsible sections, status colors, smooth transitions
- ✅ **Status management**: Real-time agent status (ready/thinking/offline/disabled)

### Configuration
- ✅ **New settings**: `ritai.agentMode`, `ritai.confirmLargeChanges`, `ritai.maxFilesPerOperation`
- ✅ **Legacy support**: Automatic migration from `localAi.*` → `ritai.*`
- ✅ **Defaults**: Sensible defaults for all new options

---

## 🚀 Getting Started

### Installation
1. Install VS Code (1.85.0+)
2. Download `rit-ai-assistant-0.2.0.vsix`
3. Extensions → Install from VSIX → Select the file
4. Reload VS Code

### First Use
1. Open a project folder
2. Place a `.gguf` model in `<project>/models/` or via **Model > Add Model Folder**
3. Load the model in the **Model** section
4. Click **Agent** tab
5. Click **Generate** and try it out!

### Detailed Guides
- **INSTALLATION_GUIDE.md**: Step-by-step setup
- **BUILD_SUMMARY.md**: Complete feature reference
- **This file**: Release highlights

---

## ⚙️ Configuration Reference

### New Agent Settings

```json
{
  "ritai.enabled": true,
  "ritai.agentMode": "interactive",
  "ritai.autoFormatCode": true,
  "ritai.confirmLargeChanges": true,
  "ritai.maxFilesPerOperation": 10
}
```

### Full Settings List
See `BUILD_SUMMARY.md` for complete settings table with defaults and descriptions.

---

## 🔐 Security & Safety

### Design Principles
1. **User approval required** before any file is written
2. **Project-confined writes** — agents cannot access files outside the current workspace
3. **Path validation** — symlinks and relative paths thoroughly checked
4. **Atomic operations** — changes applied together or not at all
5. **Automatic rollback** — failures undo partial changes
6. **Full audit trail** — all decisions logged for review

### Approval Flow
```
Agent Action
    ↓
Path Validation (project-only? protected dirs?)
    ↓
Permission Check (ask once per session?)
    ↓
Diff Preview (show proposed changes)
    ↓
User Approves
    ↓
Backend Validates Again
    ↓
Atomic Write with Rollback
    ↓
Success & Log to History
```

---

## 📈 Performance & Limitations

### Model Recommendations
- **Fast (~5s responses)**: Mistral 7B, Neural Chat 7B, Phi 2 (3B)
- **Quality (~15s responses)**: Llama 2 13B, CodeLlama 13B, Mistral Medium
- **Best Quality (~30s+ responses)**: Llama 2 70B, Code Llama 70B (requires 48GB+ RAM)

### Limitations
- **Models must be GGUF format** (llama.cpp compatible)
- **Tokens affect response length** (default 2048 tokens ≈ 1500 words)
- **Temperature affects randomness** (0.1 = deterministic, 1.0 = creative)
- **Large files are truncated** (16KB for chat, 24KB for agent analysis)

---

## 🐛 Known Issues & Workarounds

### Issue: Backend fails to start on Windows
**Cause**: Smart App Control / WinError 4551  
**Workaround**: Enable `ritai.useWsl` to run in WSL Linux instead

### Issue: Model loads slowly
**Cause**: Large model file on slow storage  
**Solution**: Use a smaller model, or place on faster SSD

### Issue: Agent produces blank responses
**Cause**: Model too small or incompatible  
**Solution**: Try a different model (Mistral 7B recommended)

### Issue: Changes not applying
**Cause**: File locked or permission denied  
**Solution**: Close file editors, check file permissions, see agent audit log

---

## 📝 Migration from v0.1

If you're upgrading from v0.1:

✅ **Automatic Migration**
- All `localAi.*` settings automatically copied to `ritai.*`
- No manual action needed
- Migration is silent — you won't see any notification

✅ **What's Preserved**
- Python path configuration
- Backend host/port settings
- Model directories
- Generation parameters

✅ **What's New**
- Agent mode selection
- Large change confirmation
- Max files per operation limit
- Auto-formatting option

---

## 🎓 Example Workflows

### Workflow 1: Generate Unit Tests
1. Open a function in any language
2. Run **Agent → Generate Tests**
3. AI creates comprehensive test cases
4. Review proposed tests
5. Click "Review & Apply"
6. Tests are added to the active file

### Workflow 2: Security Audit
1. Select a login/API endpoint handler
2. Right-click → **Rit AI: Security Analysis**
3. AI flags vulnerabilities (injection, auth flaws, etc.)
4. Review findings in markdown output
5. Apply suggested fixes

### Workflow 3: Code Refactoring
1. Select messy function or class
2. Right-click → **Rit AI: Refactor Code**
3. AI improves readability, naming, structure
4. Diff preview shows changes
5. Click "Review & Apply"
6. Refactored code replaces original

### Workflow 4: Project Analysis
1. Click **Agent → Project Analysis**
2. AI scans entire project structure
3. Reports architecture insights
4. Provides recommendations
5. Output shown in markdown preview

---

## 📊 Statistics

### Code Changes
- **New TypeScript files**: 6 (`agent*.ts`, `fileChangeManager.ts`)
- **New Python files**: 1 (`backend/ai_core/agent.py`)
- **Modified TypeScript files**: 5 (`extension.ts`, `chatPanel.ts`, `backendClient.ts`, `types.ts`, + UI)
- **Modified Python files**: 2 (`server.py`, `engine.py`)
- **New UI assets**: 3 (`.agent.html/.js/.css`)

### LOC (Lines of Code)
- **New agent module**: ~550 lines (Python)
- **New agent commands**: ~350 lines (TypeScript)
- **New permission/file managers**: ~300 lines (TypeScript)
- **UI enhancements**: ~150 lines (HTML/CSS/JS)
- **Total new code**: ~1,500 LOC

### VSIX Package
- **Size**: 1.0 MB compressed
- **Files**: 62 total (source + compiled + assets + docs)
- **Compilation time**: <5 seconds

---

## 🙋 Support & Feedback

### Documentation
- **INSTALLATION_GUIDE.md**: Setup & quick start
- **BUILD_SUMMARY.md**: Complete reference
- **README.md**: Project overview
- **This file (RELEASE_NOTES.md)**: Highlights & migration

### Troubleshooting
1. Check **Rit AI** output channel for detailed errors
2. Review docs for common solutions
3. Run **Rit AI: Setup / Repair Environment** to fix issues

### Feature Requests
Future enhancements under consideration:
- Batch operations across multiple files
- Custom agent prompts
- Integration with external LLM APIs
- Advanced diff & merge UI
- Team collaboration features

---

## 📄 License

MIT License — See LICENSE file for details

---

## 🎉 Thank You

Thank you for using Rit AI! We're excited to bring AI-powered coding assistance directly into your local workflow with full privacy and control.

**Happy coding! 🚀**

---

**Version**: 0.2.0  
**Release Date**: December 30, 2026  
**Status**: ✅ Ready for Production
