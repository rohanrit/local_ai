# Local AI Assistant - Quick Start Guide

## Installation

1. **Download & Install VSIX**
   ```bash
   code --install-extension local-ai-assistant-0.1.0.vsix
   ```

2. **Reload VS Code**
   - Press `Ctrl+Shift+P` → "Developer: Reload Window"
   - Or restart VS Code

## First Run (Automatic Setup)

1. **Opening the Extension**
   - Open VS Code sidebar → Look for "Local AI" panel on the left
   - Or press `Ctrl+Shift+P` → "Local AI: Open Chat"

2. **Setup Prompt**
   - If this is first install: *"Local AI needs setup"* prompt appears
   - Click **"Setup Now"** → virtual environment + dependencies installed (~2-3 min)

3. **Backend Starting**
   - Extension automatically starts backend
   - **Windows users:** If `llama.dll` is blocked (WinError 4551):
     - Prompt: *"Switch to WSL fallback?"*
     - Click **"Use WSL Fallback"** → WSL setup runs (~2 min)
     - Backend restarts using WSL Python ✓

## Usage

### Discover Models
- **Local AI** panel shows available GGUF models
- Existing models in `<projectRoot>/models` auto-discovered
- Downloaded models cached locally

### Add Custom Model Folder
1. Press `Ctrl+Shift+P`
2. Run **"Local AI: Add Model Folder"**
3. Select folder containing `.gguf` files
4. Models appear in sidebar

### Chat
1. Click model name in sidebar to load
2. Type message in chat panel (bottom)
3. Press Enter or click Send
4. AI responds with streaming text

### Code Analysis (Editor Integration)
1. Select code in any editor
2. Press `Ctrl+Shift+P`
3. Run:
   - **"Local AI: Explain Selection"** - Detailed explanation
   - **"Local AI: Review Selection"** - Code review with suggestions

## Troubleshooting

### "Windows blocked llama-cpp-python" / WinError 4551
**Cause:** Windows Smart App Control blocks native DLL  
**Solution:** Click "Use WSL Fallback" in the prompt  
Or manually run: **"Local AI: Setup WSL Fallback"** (Ctrl+Shift+P)

### No Models Found
1. Check folder: `~/.../globalStorage/local-ai.local-ai-assistant/models/`
2. Download model via extension, or manually add folder with `.gguf` files
3. Run **"Local AI: Refresh Models"** (Ctrl+Shift+P)

### Backend Won't Start
1. Open **Local AI** output panel (Ctrl+Shift+P → "Local AI" output)
2. Check error messages
3. Run **"Local AI: Setup / Repair Environment"** (Ctrl+Shift+P)

### WSL Not Found
- Requires Windows Subsystem for Linux (WSL) with Ubuntu
- Install: `wsl --install -d Ubuntu` (admin PowerShell)
- Or set `localAi.useWsl: false` to use Windows Python (may still be blocked)

## Configuration

### Settings (Ctrl+,)
Search `localAi`:

| Setting | Type | Default | Purpose |
|---------|------|---------|---------|
| `useWsl` | bool | false | Run backend in WSL (auto-enabled on DLL block) |
| `wslDistro` | string | "Ubuntu" | WSL distro name |
| `wslPythonPath` | string | "~/ai-proj-venv/bin/python" | Python path in WSL |
| `pythonPath` | string | "python" | Windows Python executable |
| `modelDirectories` | array | [] | Custom folders to scan for GGUF models |
| `downloadModelDirectory` | string | "" | Where to save downloaded models |
| `backendHost` | string | "127.0.0.1" | Backend server host |
| `backendPort` | number | 8765 | Backend server port |
| `maxTokens` | number | 1024 | Max tokens in response |
| `temperature` | number | 0.2 | Model temperature (0=deterministic, 1=creative) |
| `autoStartBackend` | bool | true | Auto-start backend on extension load |

### Environment Variables (Optional)
- `MODELS_DIR` - Override models directory
- `MODELS_DIRS` - Multiple model directories (semicolon-separated)
- `LOCAL_AI_PROJECT_ROOT` - Project root path

## Recommended Models

**For CPU (1.1B-3B parameters):**
- `tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf` ⭐ Fastest, ~1-2GB VRAM
- `qwen2.5-1.5b-instruct-q4_k_m.gguf` - Good balance

**For CPU (7B+ parameters, 32GB+ VRAM):**
- `Llama-3.2-1B-Instruct-Q4_K_M.gguf` - Best quality
- `Qwen3.5-4B-Q4_K_M.gguf` - Very capable

**For Vision Tasks:**
- `moondream2-text-model-q4_k_m.gguf` - Image description

## Performance Tips

1. **Model Size Matters**
   - Larger models = slower inference, need more VRAM
   - Start with tinyllama for testing

2. **Temperature Setting**
   - 0.2 (default) = deterministic, good for analysis
   - 0.5-0.7 = balanced
   - 0.9+ = creative, variable responses

3. **Max Tokens**
   - Lower = faster response
   - 32-128 = typical responses
   - 1024+ = detailed answers (slower)

4. **WSL vs Windows**
   - Both have same performance (use native llama.cpp)
   - WSL preferred if Windows blocks DLL
   - Fallback automatic if needed ✓

## Keyboard Shortcuts

| Command | Shortcut |
|---------|----------|
| Open Chat | Ctrl+Shift+P → "Local AI: Open Chat" |
| Explain Code | Ctrl+Shift+P → "Local AI: Explain Selection" |
| Review Code | Ctrl+Shift+P → "Local AI: Review Selection" |
| Clear Chat | Ctrl+Shift+P → "Local AI: Clear Chat" |
| Refresh Models | Ctrl+Shift+P → "Local AI: Refresh Models" |

## Support

**Found an issue?**
1. Check **Local AI** output panel for details
2. Run **"Local AI: Setup / Repair Environment"** to fix
3. For WSL issues: Verify with `wsl.exe -d Ubuntu -- python3 --version`

**Need help?**
- See `README.md` for full documentation
- Check `IMPLEMENTATION_SUMMARY.md` for technical details
- Review `TEST_REPORT.md` for validation results

---

**Version:** 0.1.0  
**Status:** ✅ Production Ready

🚀 **Ready to chat locally!**
