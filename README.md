# Rit AI - Local AI Assistant (VS Code Extension)

A VS Code extension that turns your locally installed `llama.cpp` GGUF models into autonomous AI assistant inside VS Code. 100% local: your code never leaves your machine.

## New in v0.2.0

- **Rit AI Agent panel**: collapsible Model section (right chevron), model loading/loaded status inside the Model section, and 8 quick actions
- **Coding agent commands**: Generate Code, Refactor, Find & Fix Bugs, Generate Tests, Generate Documentation, Security Analysis, Performance Optimization, Code Review, Project Analysis
- **Safe file editing**: agent can write only inside the current project directory; permission is asked once per session, with diff preview, atomic apply, undo, and audit logging
- **Agent on/off switch**: enabled automatically on installation, toggle from status bar or `Rit AI: Toggle Agent On / Off`
- **Task & History views**: running tasks and completed changes with undo
- **Silent settings migration**: legacy `localAi.*` settings are automatically migrated to `ritai.*`
- **Branding**: `Local_AI.png` gallery icon and Microsoft VS Services icons default activity bar icon

This extension is built as a separate project folder (`vscode-extension/`) and connects to a small Python FastAPI backend that wraps the project's existing engine.

## What it includes

- **Sidebar chat panel** (Activity Bar: "Rit AI") with streaming responses
- **Model management**: list local GGUF models, download curated models, load/switch the active model
- **File attachment**: attach a file or image to include as context for the next message
- **Code assistance commands**:
  - `Rit AI: Explain Selection`
  - `Rit AI: Review Selection`
- **Backend lifecycle commands**: start/stop backend, refresh models
- **Configurable settings** (Python path, backend port/host, project root, generation params)

## Project structure

```text
vscode-extension/
  package.json
  tsconfig.json
  src/
    extension.ts        # Extension entry point / command registration
    backendClient.ts    # Starts backend process + HTTP/SSE client
    chatPanel.ts        # Webview view provider (chat UI)
    types.ts            # Shared types
  media/
    chat.css            # Webview styles
    chat.js             # Webview script
    icon.svg            # Activity bar icon
  backend/
    server.py           # FastAPI bridge to LocalAIEngine
    requirements.txt    # Backend-only deps
```

## Standalone setup (recommended)

1. Install the extension (`.vsix` or from source).
2. Run **`Rit AI: Setup / Repair Environment`** from the Command Palette.
   - Creates a managed Python virtual environment in the extension's storage
   - Installs backend dependencies
   - Installs `llama-cpp-python` (prebuilt wheel when available)
   - Configures `ritai.pythonPath` automatically
3. Open **Rit AI** chat and load/select a model.

### Windows fallback: WSL Ubuntu

If Windows blocks `llama.dll` (WinError 4551 / Smart App Control), run **`Rit AI: Setup WSL Fallback`** (or choose **Use WSL Fallback** when setup warns). It enables `ritai.useWsl = true` and runs the backend with your WSL Python (`ritai.wslPythonPath`, default `~/ai-proj-venv/bin/python`).

Manual settings if needed:
- `ritai.useWsl`: `true`
- `ritai.wslDistro`: `Ubuntu`
- `ritai.wslPythonPath`: `~/ai-proj-venv/bin/python`

This is the same WSL environment used by `start_app.bat` (`~/ai-proj-venv/bin/python`), so models in `G:\...\models` are visible via `/mnt/g/...`.

### Prerequisites

- VS Code 1.85+
- Python 3.10+ available on the system (`python` or `py`)
- Node.js 18+ only needed when building from source

> If you prefer your own Python environment, set `ritai.pythonPath` to that interpreter.

## Build & run (development)

1. Open the `vscode-extension/` folder in VS Code (or open the repo and use the extension launch config from that folder).
2. Install dependencies:

```powershell
cd vscode-extension
npm install
npm run compile
```

```powershell
npm run vscode:prepublish
npm run package
```

3. Press `F5` (Run Extension) to launch an Extension Development Host.

## Configuration

Open VS Code settings and search for `Rit AI`:

- `ritai.pythonPath` - Python executable to run the backend (default: `python`)
- `ritai.backendHost` - backend host (default: `127.0.0.1`)
- `ritai.backendPort` - backend port (default: `8765`)
- `ritai.autoStartBackend` - auto-start backend on activation (default: `true`)
- `ritai.projectRoot` - path to the Rit AI project root (folder containing `src/engine.py`). Leave empty to auto-detect from the workspace.
- `ritai.modelDirectories` - additional folders to scan for `.gguf` models (useful for heavy models stored on another drive). You can also run **`Rit AI: Add Model Folder`** from the Command Palette / sidebar.
- `ritai.downloadModelDirectory` - optional folder where downloaded models are saved (defaults to the first configured models folder).
- `ritai.maxTokens` - max tokens per response
- `ritai.temperature` - sampling temperature

## How it works

1. The extension starts `backend/server.py` as a local process (using your configured Python / the managed setup environment).
2. The backend uses the bundled local AI engine (`backend/ai_core`) and exposes HTTP endpoints:
   - `GET /health`, `GET /status`, `GET /models`
   - `POST /models/load`, `POST /models/refresh`, `POST /models/download` (SSE progress)
   - `POST /chat` (SSE token streaming), `POST /chat/stop`
3. The chat webview sends requests to the extension, which forwards them to the backend and streams tokens back to the UI.

## Notes / current scope

This is a working MVP scaffold aligned with the plan in `vscode-extention.md`:

- Phase 1 (scaffold): implemented
- Phase 2 (Python bridge): implemented (FastAPI + SSE streaming)
- Phase 3 (model management/download): implemented (catalog + local models + download progress + load)
- Phase 4 (chat panel UI): implemented (streaming chat, attachment support)
- Phase 5 (code assistance): initial commands implemented (explain/review selection). Inline completions/diagnostics can be added next.
- Phase 6 (attachments/context): basic file/image attachment and backend extraction hook implemented
- Phase 7/8 (tests/packaging/publish): packaging script included (`npm run package`); tests/docs can be expanded

## Troubleshooting

- **Backend failed to start**: check the "Rit AI" output channel. Confirm `ritai.pythonPath` is correct and dependencies are installed.
- **No models found**: place `.gguf` files in the project's `models/` directory or download one from the panel.
- **Model loads but responses fail**: ensure the model is compatible with your local `llama-cpp-python` build and fits your machine's RAM.
- **File extraction errors for PDF/DOCX/images**: install the optional extraction dependencies from the main project's `requirements.txt`.
