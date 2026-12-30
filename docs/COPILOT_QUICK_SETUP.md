# Free Local AI as Copilot - Quick Setup (5 Minutes)

## Install

```bash
code --install-extension local-ai-assistant-0.1.0.vsix
```

## Configure

Add to VS Code settings (Ctrl+,):

```json
{
  "localAi.autoStartBackend": true,
  "localAi.enableInlineCompletion": true,
  "localAi.maxTokens": 128,
  "localAi.temperature": 0.1,
  "github.copilot.enable": { "*": false }
}
```

## Disable Copilot (if installed)

```bash
code --uninstall-extension GitHub.Copilot
```

## Start Using

### Inline Completions (Auto)
- Just start typing code
- Suggestions appear automatically
- Press `Tab` to accept

### Code Explanation
- Select code
- Right-click → "Local AI: Explain Selection"
- Or Ctrl+Shift+P → "Local AI: Explain Selection"

### Code Review
- Select code
- Right-click → "Local AI: Review Selection"
- Or Ctrl+Shift+P → "Local AI: Review Selection"

### Chat Interface
- Click "Local AI" in sidebar
- Type questions about your code
- Attach files with "Attach File" button

## Cost

| Feature | Copilot | Local AI |
|---------|---------|----------|
| Inline completions | $10/mo | FREE |
| Chat | $10/mo | FREE |
| Annual | **$120** | **$0** |

## Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| Accept inline completion | `Tab` |
| Explain selection | `Ctrl+Shift+E` (custom) |
| Review selection | `Ctrl+Shift+R` (custom) |
| Open chat | Sidebar click |

## Model Selection

**Best for coding:**
1. Phi 3.5 (3.8B) - Best quality/speed
2. Qwen 2.5 (1.5B) - Good quality, fast
3. TinyLlama (1.1B) - Ultra fast
4. Mistral (7B) - Best quality (slow)

**Setup:** Download via "Local AI: Download Model" in chat panel

## If It's Slow

```json
{
  "localAi.maxTokens": 50,
  "localAi.inlineCompletionDelay": 500
}
```

## If No Suggestions

1. Click "Local AI" sidebar
2. Wait for backend to start (green status)
3. Start typing code
4. Suggestions should appear

## Next Steps

✅ Read `COPILOT_INTEGRATION.md` for advanced setup
✅ Read `CODE_EDITING_GUIDE.md` for file editing features
✅ Read `IMPLEMENTATION_EXAMPLES.md` for code examples

---

**Questions?** Check the main extension README.md

**Save $120-240/year with free local AI!** 🚀
