# Quick Model Setup Guide
**Local AI Assistant - 2 Minute Setup**

---

## ✅ YES - Auto-Discovery Works!

**The short answer to your question:**

> **Adding .gguf model files to the `/models` folder (or any configured directory) will automatically make them available in the extension for use.**

No configuration needed. Just add files, refresh, and they appear! ✨

---

## 🚀 Quick Start (3 Steps)

### Step 1: Get a Model

Download a `.gguf` model from:
- [Hugging Face](https://huggingface.co/) (search "GGUF")
- [TheBloke models](https://huggingface.co/TheBloke) (1.5B-7B models)
- [Qwen GGUF](https://huggingface.co/Qwen) (Small Qwen models)

### Step 2: Place in Models Folder

```
Put your .gguf file here:
vscode-extension/models/my-model.gguf
```

### Step 3: Refresh in VS Code

1. Open **Local AI** chat panel
2. Click **↻ Refresh** button
3. Your model appears in dropdown!
4. Click **Load** to use it

---

## 📁 Where Models Go

### Option A: Default Folder (Easiest)
```
your-project/
└── vscode-extension/
    └── models/
        ├── llama-7b.gguf  ← Put files here
        ├── qwen-14b.gguf
        └── mistral-7b.gguf
```

Then just click Refresh!

### Option B: Custom Folder (More Flexible)
```
C:\MyLargeModels\
├── llama-7b.gguf
├── qwen-14b.gguf
└── mistral-7b.gguf
```

Then:
1. In VS Code sidebar: **Add Model Folder**
2. Select `C:\MyLargeModels\`
3. Models auto-appear!

---

## 🎯 Real Example

### Your Setup
```
vscode-extension/
├── models/
│   ├── llama-2-7b-chat.gguf     ← 3.8 GB
│   ├── mistral-7b-instruct.gguf ← 4.2 GB
│   └── qwen-coder-7b.gguf       ← 3.6 GB
├── backend/
├── src/
└── ...
```

### In VS Code Extension
1. Open **Local AI** panel
2. Click **↻ Refresh**
3. See dropdown:
   ```
   📦 Model
   ✓ llama-2-7b-chat.gguf
   ✓ mistral-7b-instruct.gguf  
   ✓ qwen-coder-7b.gguf
   ```
4. Select one and click **Load**
5. Ready to chat!

---

## ⚙️ Configuration (Optional)

### Add Multiple Folders

**Via Command Palette:**
```
Ctrl+Shift+P > Local AI: Add Model Folder
```

**Via Settings:**
```json
{
  "localAi.modelDirectories": [
    "C:\\Models\\Small",
    "D:\\Models\\Large",
    "E:\\Models\\Vision"
  ],
  "localAi.downloadModelDirectory": "C:\\Models\\Small"
}
```

---

## 📊 How It Works

```
You add: my-model.gguf
           ↓
Backend scans folders for .gguf files
           ↓
Finds: ["my-model.gguf", "other-model.gguf"]
           ↓
Sends to UI
           ↓
You see dropdown with models
           ↓
Click Load
           ↓
Backend loads it
           ↓
You chat with it!
```

---

## 📋 Requirements

### Model Format:
- ✅ File extension: `.gguf`
- ✅ llama.cpp compatible
- ✅ Reasonable size: 500 MB - 15 GB

### Examples of Valid Models:
```
✓ qwen2.5-1.5b-instruct-q4_k_m.gguf
✓ llama-2-7b-chat-q4_K_M.gguf
✓ mistral-7b-instruct-v0.2-q4.gguf
✓ phi-2.5-Q4_K_M.gguf
```

---

## 🔄 Auto-Discovery Magic

The extension **automatically**:

| What | Happens | When |
|------|---------|------|
| Scans folders | Finds all .gguf files | On chat open |
| Excludes auxiliary files | Removes `*-mmproj-*.gguf` | Auto |
| Updates dropdown | Shows available models | Real-time |
| Sorts alphabetically | llama first, then mistral | Auto |
| Detects new files | No config needed | Auto |

---

## ⚡ Common Tasks

### Add a Model From Download Folder
```
1. Download model to Downloads/
2. Move to: vscode-extension/models/
3. In VS Code: Click Refresh
4. Done!
```

### Use Models From External Drive
```
1. Put models on: D:/LLMs/
2. In VS Code sidebar: Add Model Folder
3. Select: D:/LLMs/
4. Auto-detected!
```

### Download Model Via Extension
```
1. In VS Code: See "Download" dropdown
2. Select model from catalog
3. Click "Get"
4. Watch progress
5. Auto-appears when done!
```

---

## 🆘 If Models Don't Appear

**Checklist:**
- [ ] File ends with `.gguf` (not .gguf.zip or .ggufmapping)
- [ ] File is in a configured model directory
- [ ] Directory path is correct (no typos)
- [ ] Clicked "Refresh" button
- [ ] Backend is running (check status)
- [ ] File is not being downloaded (wait for completion)

**Fix:**
```
1. Click: ↻ Refresh button
2. Wait 1-2 seconds
3. Check "Local AI" output for errors
4. Run: Local AI: Refresh Model List (from command palette)
```

---

## 📝 Model Naming Tips

**Good names:**
```
llama-7b-q4.gguf            ← Simple, clear
qwen-14b-chat-v2.gguf       ← Version included
mistral-7b-instruct.gguf    ← Purpose clear
```

**Avoid:**
```
model (1).gguf              ← Confusing
test_model_final_v3.gguf    ← Too long
my model.gguf               ← Space in name
```

---

## 🎓 Key Points

1. **Just add .gguf files** to models folder
2. **Click Refresh** to scan
3. **Models appear immediately** in dropdown
4. **No coding required** - all automatic
5. **Multiple folders** supported
6. **New models** detected instantly
7. **Easy model switching** in UI

---

## 📚 More Info

For detailed information, see:
- `MODELS_AUTO_DISCOVERY.md` - Complete guide
- `README.md` - Full setup instructions
- `QUICKSTART.md` - Getting started

---

## 💡 Pro Tips

✨ **Keep models on fast drive (SSD)**
- 7B model loads in ~2-5 seconds
- Next time ~100ms from cache

✨ **Use model folders by size**
```
C:\Models\Small\      ← 1.5B-3B models (500MB-2GB)
C:\Models\Medium\     ← 7B models (3-5GB)
C:\Models\Large\      ← 13B+ models (7GB+)
```
Add all via "Add Model Folder"

✨ **Monitor storage**
- Each model uses full disk space
- 3 models × 5GB = 15GB needed
- Plan accordingly!

---

**That's it! You're ready to use local AI models in VS Code! 🚀**
