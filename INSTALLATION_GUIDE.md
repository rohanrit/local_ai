# Rit AI v0.2.0 - Installation & Quick Start

## 📦 Installation Steps

### Step 1: Install the Extension
1. **Open VS Code**
2. Go to **Extensions** (Ctrl+Shift+X on Windows/Linux, Cmd+Shift+X on Mac)
3. Click **Views and More Actions** (the ⋯ icon in the top-right of Extensions)
4. Select **Install from VSIX...**
5. Browse to `rit-ai-assistant-0.2.0.vsix` and select it
6. **Reload VS Code** when prompted

### Step 2: First-Time Setup
1. After reload, a welcome dialog appears: *"Rit AI is enabled"*
2. Choose:
   - **Start Using Agent** → Begin right away
   - **Configure** → Adjust Python path, backend port, model directories first
3. The extension auto-creates a managed Python environment (may take 1-2 minutes)

### Step 3: Load a Local Model
1. Open a **project folder** in VS Code (File → Open Folder)
2. Click the **Rit AI** icon in the Activity Bar (left sidebar)
3. Click the **Chat** tab
4. In the **Model** section, click the **dropdown** to see available GGUF models
   - If empty: place `.gguf` files in `<project>/models/` or add a folder via **Add Model Folder**
5. Select a model and click **Load**
   - Wait for the status to show "Model loaded: [model name]"

### Step 4: Enable the Agent
1. Click the **Agent** tab in the Rit AI sidebar
2. Verify the status shows "Ready" (green indicator)
3. The agent is **auto-enabled** but you can toggle with the button on the status bar

---

## 🎯 Your First Agent Action

### Generate Code
1. Click **Generate** button in the Agent panel
2. Enter a request: *"TypeScript function to shuffle an array"*
3. AI generates code
4. Click **Review & Apply** in the prompt
5. Code is applied to the active editor
6. Done! ✅

### Refactor Existing Code
1. Open a TypeScript/Python/JavaScript file
2. Select some code
3. Right-click → **Rit AI: Refactor Code**
4. Review suggestions
5. Click **Review & Apply**
6. Changes applied automatically

### Find Bugs
1. Select code or open a file
2. Right-click → **Rit AI: Find & Fix Bugs**
3. AI analyzes the code for issues
4. Review findings in the markdown output
5. Apply fixes if suggested

---

## ⚙️ Initial Configuration

### Python Setup
If you see errors about missing Python:
1. Install Python 3.8+ from [python.org](https://www.python.org)
2. Run **Rit AI: Setup / Repair Environment** in VS Code
3. Wait 2-3 minutes for dependencies to install

### Model Setup
To use local GGUF models:
1. Place `.gguf` files in one of these locations:
   - `<project>/models/` (auto-discovered)
   - Custom folder → Add via **Model > Add Model Folder**
2. Models should be in **llama.cpp GGUF format**
   - E.g., `mistral-7b.gguf`, `neural-chat-7b.gguf`
3. Recommended models:
   - **Mistral 7B** (~5 GB) — fast, good quality
   - **Neural Chat 7B** (~5 GB) — optimized for chat
   - **Llama 2 7B** (~4 GB) — solid general-purpose

### Backend Configuration (Optional)
Most settings are **auto-configured**, but you can customize:

**To adjust settings:**
1. Run **Rit AI: Configure Agent Mode** to pick `interactive`, `auto`, or `manual`
2. Or open **Settings** (Ctrl+,) and search `ritai` to edit any config

**Common adjustments:**
- `ritai.maxTokens` → More tokens = longer responses (default 2048)
- `ritai.temperature` → Lower = more focused (default 0.2)
- `ritai.autoFormatCode` → Auto-format after agent changes (default true)

---

## 📋 Checklist Before Using Agent

- [ ] VS Code installed (1.85.0 or newer)
- [ ] Extension installed from VSIX
- [ ] Python 3.8+ installed
- [ ] Project folder opened in VS Code
- [ ] At least one GGUF model available
- [ ] Model loaded (Agent panel shows "Ready")
- [ ] Agent enabled (status bar shows "Rit AI: On")

---

## 🚀 Recommended First Tasks

### Task 1: Generate Unit Tests
1. Open a function in any language
2. Run **Agent → Generate Tests**
3. AI creates comprehensive test cases
4. Review and apply

### Task 2: Security Analysis
1. Select a function handling user input (login, API, form parsing)
2. Right-click → **Rit AI: Security Analysis**
3. AI flags vulnerabilities
4. Review fixes

### Task 3: Code Review
1. Select a complex function or class
2. Run **Agent → Code Review**
3. AI suggests style, maintainability, and performance improvements
4. Apply changes

### Task 4: Project Analysis
1. Click **Project Analysis** in Agent panel
2. AI scans your entire project structure
3. Reports architecture insights and recommendations

---

## 🔐 Understand Permissions

When you first run an agent action:
1. **Approval Modal** appears asking *"Allow Rit AI to modify N files?"*
2. Click **"Allow for This Session"**
3. For the next **1 hour**, all changes are auto-approved in that project
4. After 1 hour, you're asked again (new session)
5. For large changes (>5 files or deletes), you're always asked even if already approved

**Why?** Keeps your code safe while reducing repetitive dialogs.

---

## 🐛 If Something Goes Wrong

### Error: "Backend not running"
- Click **Start Backend** in the warning
- Or run **Rit AI: Start Backend** from Command Palette

### Error: "No model loaded"
- Load a model: **Model section → Dropdown → Load**
- If no models listed, add your `.gguf` files via **Add Model Folder**

### Error: "Python not found"
1. Run **Rit AI: Setup / Repair Environment**
2. Wait for the setup to complete
3. If still fails, ensure Python is in your PATH

### Agent produces empty responses
1. Try a different model (larger or different architecture)
2. Increase `ritai.maxTokens` to 3000 or higher
3. Check **Rit AI** output channel for backend errors

### UI doesn't update after model loads
- Reload VS Code (Ctrl+Shift+P → Developer: Reload Window)

---

## 💡 Tips & Best Practices

1. **Start with small code snippets** (100–500 lines) for faster, better results
2. **Be specific in requests:** "Add error handling for network failures" vs "Fix this"
3. **Use security analysis** on user input handling (logins, API endpoints, file uploads)
4. **Review changes** before approving — AI is powerful but not perfect
5. **Undo is your friend:** History view lets you undo any applied change
6. **Use smaller models first** to test, then upgrade to larger for better quality

---

## 🎓 Example Prompts

### Generate Code
```
"Write a Python async function that fetches data from an API with retry logic and error handling"
```

### Refactor
```
Right-click on messy function → Refactor Code
```

### Security
```
Right-click on login handler → Security Analysis
```

### Documentation
```
Right-click on complex class → Generate Documentation
```

---

## 📞 Support Channels

- **Output Channel:** View → Output → Rit AI (detailed logs)
- **Settings:** Ctrl+, then search `ritai` for configuration options
- **Commands:** Ctrl+Shift+P and type `Rit AI` to see all available commands

---

## 🎉 You're All Set!

Your local AI coding agent is ready to work. Start with the simple examples above and gradually use more advanced features.

**Happy coding! 🚀**
