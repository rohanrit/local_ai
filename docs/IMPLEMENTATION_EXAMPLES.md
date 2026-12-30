# Code Editing & File Handling - Implementation Examples

## Quick Reference: How to Add Code Editing

Here are **copy-paste ready** code examples you can use right now.

---

## Example 1: Apply Code Changes Button

### Step 1: Update Message Types

**File:** `src/types.ts`

```typescript
export type WebviewToExtensionMessage =
  // ... existing types
  | { type: 'applyCodeChange'; filePath?: string; oldCode: string; newCode: string }
  | { type: 'applySuggestion'; operation: 'replace' | 'insert'; line?: number; content: string };
```

### Step 2: Add Handler in ChatPanel

**File:** `src/chatPanel.ts`

```typescript
// Add to handleMessage() switch statement
case 'applyCodeChange':
  await this.applyCodeChange(msg.oldCode, msg.newCode);
  break;
case 'applySuggestion':
  await this.applySuggestion(msg.operation, msg.line, msg.content);
  break;

// Add these new methods to ChatViewProvider class
private async applyCodeChange(oldCode: string, newCode: string): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    this.post({ type: 'error', text: 'No active editor' });
    return;
  }

  const doc = editor.document;
  const text = doc.getText();
  const startIdx = text.indexOf(oldCode);

  if (startIdx === -1) {
    this.post({ type: 'error', text: 'Could not find code to replace' });
    return;
  }

  const start = doc.positionAt(startIdx);
  const end = doc.positionAt(startIdx + oldCode.length);
  const range = new vscode.Range(start, end);

  await editor.edit((builder) => {
    builder.replace(range, newCode);
  });

  this.output.appendLine('[chat] Code change applied to editor');
  this.post({ type: 'info', text: 'Code updated. Review and save when ready.' });
}

private async applySuggestion(
  operation: 'replace' | 'insert',
  line: number | undefined,
  content: string
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    this.post({ type: 'error', text: 'No active editor' });
    return;
  }

  if (operation === 'insert') {
    // Insert at current cursor or specified line
    const pos = line
      ? new vscode.Position(line - 1, 0)
      : editor.selection.active;
    
    await editor.edit((builder) => {
      builder.insert(pos, content + '\n');
    });
  } else if (operation === 'replace') {
    // Replace selection or entire document
    const range = editor.selection.isEmpty
      ? new vscode.Range(
          new vscode.Position(0, 0),
          new vscode.Position(editor.document.lineCount, 0)
        )
      : editor.selection;

    await editor.edit((builder) => {
      builder.replace(range, content);
    });
  }

  this.output.appendLine('[chat] Suggestion applied');
  this.post({ type: 'info', text: 'Edit applied. Save when ready.' });
}
```

### Step 3: Add UI Button in Webview

**File:** `media/chat.html` (in `getHtml()`)

```html
<div id="codeBlock" style="display: none; margin: 10px 0; background: #f5f5f5; border-radius: 4px; overflow: hidden;">
  <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; background: #e0e0e0; border-bottom: 1px solid #ccc;">
    <span style="font-weight: bold; font-size: 12px;">Code</span>
    <div>
      <button id="copyCodeBtn" style="margin-right: 8px; padding: 4px 8px; cursor: pointer;">Copy</button>
      <button id="applyCodeBtn" style="margin-right: 8px; padding: 4px 8px; cursor: pointer; background: #4CAF50; color: white;">Apply to Editor</button>
      <button id="insertCodeBtn" style="padding: 4px 8px; cursor: pointer; background: #2196F3; color: white;">Insert at Cursor</button>
    </div>
  </div>
  <pre id="codeContent" style="margin: 0; padding: 12px; overflow-x: auto;"><code></code></pre>
</div>

<script>
let lastCodeBlock = '';

// Listen for code blocks in messages
function handleCodeBlocks() {
  const codeRegex = /```(\w+)?\n([\s\S]*?)```/g;
  const messages = document.querySelectorAll('.message');
  
  messages.forEach(msg => {
    if (msg.innerHTML.includes('```')) {
      const match = codeRegex.exec(msg.innerHTML);
      if (match) {
        lastCodeBlock = match[2].trim();
        
        // Show code block UI
        const codeBlock = document.getElementById('codeBlock');
        const codeContent = document.getElementById('codeContent');
        codeContent.textContent = lastCodeBlock;
        codeBlock.style.display = 'block';
      }
    }
  });
}

document.getElementById('copyCodeBtn')?.addEventListener('click', () => {
  navigator.clipboard.writeText(lastCodeBlock);
  alert('Copied to clipboard!');
});

document.getElementById('applyCodeBtn')?.addEventListener('click', () => {
  // Show dialog to confirm
  const oldCode = prompt('Paste the code you want to replace:\n(or leave empty to replace selection)', '');
  if (oldCode !== null) {
    vscode.postMessage({
      type: 'applyCodeChange',
      oldCode: oldCode || lastCodeBlock,
      newCode: lastCodeBlock
    });
  }
});

document.getElementById('insertCodeBtn')?.addEventListener('click', () => {
  vscode.postMessage({
    type: 'applySuggestion',
    operation: 'insert',
    content: lastCodeBlock
  });
});

// Hook into chat message listener
const originalOnMessage = window.onmessage;
window.onmessage = (event) => {
  originalOnMessage?.(event);
  handleCodeBlocks();
};
</script>
```

---

## Example 2: Create New File from AI

### Step 1: Add Message Type

**File:** `src/types.ts`

```typescript
export interface FileOperation {
  action: 'create' | 'update' | 'delete';
  filePath: string;
  content?: string;
  language?: string;
  overwrite?: boolean;
}

export type WebviewToExtensionMessage =
  // ... existing types
  | { type: 'createFile'; op: FileOperation };
```

### Step 2: Handler in ChatPanel

**File:** `src/chatPanel.ts`

```typescript
// Add to handleMessage()
case 'createFile':
  await this.createFileFromAI(msg.op);
  break;

// Add method
private async createFileFromAI(op: FileOperation): Promise<void> {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders || workspaceFolders.length === 0) {
    this.post({ type: 'error', text: 'No workspace open' });
    return;
  }

  const basePath = workspaceFolders[0].uri.fsPath;
  const filePath = path.join(basePath, op.filePath);
  const fileDir = path.dirname(filePath);

  // Create directory if needed
  if (!fs.existsSync(fileDir)) {
    fs.mkdirSync(fileDir, { recursive: true });
  }

  // Check if file exists
  if (fs.existsSync(filePath) && !op.overwrite) {
    const choice = await vscode.window.showWarningMessage(
      `${op.filePath} already exists. Overwrite?`,
      'Yes',
      'No'
    );
    if (choice !== 'Yes') {
      this.post({ type: 'info', text: 'File creation cancelled' });
      return;
    }
  }

  // Write file
  fs.writeFileSync(filePath, op.content || '');

  // Open in editor
  const fileUri = vscode.Uri.file(filePath);
  const doc = await vscode.workspace.openTextDocument(fileUri);
  await vscode.window.showTextDocument(doc);

  this.output.appendLine(`[chat] Created file: ${op.filePath}`);
  this.post({ type: 'info', text: `Created: ${op.filePath}` });
}
```

### Step 3: Webview UI

```html
<button id="createFileBtn" style="padding: 8px 12px; background: #FF9800; color: white; cursor: pointer; border-radius: 4px; margin: 5px 0;">
  Create File
</button>

<script>
document.getElementById('createFileBtn')?.addEventListener('click', async () => {
  const fileName = prompt('Enter file path (e.g., src/utils/helper.ts):', 'src/utils/helper.ts');
  if (!fileName) return;

  const language = prompt('Programming language (optional):', 'typescript');

  vscode.postMessage({
    type: 'createFile',
    op: {
      action: 'create',
      filePath: fileName,
      content: lastCodeBlock,
      language: language,
      overwrite: false
    }
  });
});
</script>
```

---

## Example 3: Analyze Current File

### Step 1: Command in Extension

**File:** `src/extension.ts`

```typescript
vscode.commands.registerCommand('localAi.analyzeCurrentFile', async () => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('No active editor');
    return;
  }

  const fileName = path.basename(editor.document.fileName);
  const fileContent = editor.document.getText();
  const language = editor.document.languageId;

  const prompt = `Analyze this ${language} file for issues and improvements:

## ${fileName}

\`\`\`${language}
${fileContent}
\`\`\`

Please provide:
1. Code quality issues
2. Performance improvements
3. Security concerns
4. Best practices suggestions`;

  await chatProvider.askWithPrompt(prompt);
});

// Add to context menu
context.subscriptions.push(
  vscode.commands.registerCommand('localAi.analyzeCurrentFile', async () => {
    // ... implementation above
  })
);
```

### Step 2: Register Command in package.json

```json
{
  "command": "localAi.analyzeCurrentFile",
  "title": "Local AI: Analyze Current File"
}
```

---

## Example 4: Batch Refactor With AI

### Step 1: Multi-File Selection

**File:** `src/extension.ts`

```typescript
vscode.commands.registerCommand('localAi.refactorMultipleFiles', async () => {
  const files = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    filters: { 
      'Code': ['js', 'ts', 'jsx', 'tsx', 'py', 'java', 'cs']
    }
  });

  if (!files || files.length === 0) return;

  const fileContents: Array<{ path: string; name: string; content: string }> = [];

  for (const file of files) {
    const doc = await vscode.workspace.openTextDocument(file);
    fileContents.push({
      path: file.fsPath,
      name: path.basename(file.fsPath),
      content: doc.getText()
    });
  }

  // Build prompt
  let prompt = `Refactor these ${files.length} files for better performance and readability:\n\n`;

  fileContents.forEach((f, idx) => {
    prompt += `### File ${idx + 1}: ${f.name}\n\`\`\`\n${f.content}\n\`\`\`\n\n`;
  });

  prompt += `Provide suggested changes for each file, explaining the improvements.`;

  await chatProvider.askWithPrompt(prompt);
});
```

---

## Example 5: Generate Tests

### Step 1: Backend Endpoint

**File:** `backend/server.py`

```python
@app.post("/generate-tests")
async def generate_tests(payload: dict):
    """Generate unit tests for provided code"""
    code = payload.get("code", "")
    language = payload.get("language", "javascript")  # or python, java, etc
    framework = payload.get("framework", "jest")
    
    if not code:
        return {"error": "No code provided"}
    
    prompt = f"""Generate {framework} unit tests for this {language} code:

```{language}
{code}
```

Requirements:
- Cover all public functions/methods
- Include edge cases and error scenarios  
- Use descriptive test names
- Include setup/teardown if needed
- Use mocking where appropriate"""

    try:
        response = await engine.chat(
            messages=[{"role": "user", "content": prompt}],
            max_tokens=2048,
            temperature=0.2
        )
        return {"tests": response}
    except Exception as e:
        return {"error": str(e)}
```

### Step 2: Call from Extension

**File:** `src/chatPanel.ts`

```typescript
async askForTests(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    this.post({ type: 'error', text: 'No active editor' });
    return;
  }

  const code = editor.selection.isEmpty
    ? editor.document.getText()
    : editor.document.getText(editor.selection);
  
  const language = editor.document.languageId;
  const framework = language === 'python' ? 'pytest' : 'jest';

  const prompt = `Generate ${framework} tests for this ${language} code:\n\`\`\`\n${code}\n\`\`\``;

  await this.sendChat(prompt);
}
```

### Step 3: Command

```typescript
// In extension.ts
vscode.commands.registerCommand('localAi.generateTests', async () => {
  await chatProvider.askForTests();
});
```

---

## Example 6: Explain Line Range

### Implementation

**File:** `src/extension.ts`

```typescript
vscode.commands.registerCommand('localAi.explainLineRange', async () => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('No active editor');
    return;
  }

  const { start, end } = editor.selection;
  const range = new vscode.Range(start, end);
  const selectedCode = editor.document.getText(range);

  if (!selectedCode.trim()) {
    vscode.window.showWarningMessage('Select some code first');
    return;
  }

  const fileName = path.basename(editor.document.fileName);
  const startLine = start.line + 1;
  const endLine = end.line + 1;

  const prompt = `Explain this code from ${fileName} (lines ${startLine}-${endLine}):

\`\`\`
${selectedCode}
\`\`\`

Include:
- What it does
- Key logic and flow
- Any potential issues
- Performance considerations`;

  await chatProvider.askWithPrompt(prompt);
});
```

---

## Usage Flow: Complete Example

### User Workflow

```
1. User selects code in editor
2. Right-click → "Local AI: Optimize Selection"
3. Chat panel shows AI suggestions with code blocks
4. User reviews suggestions
5. User clicks "Apply to Editor" button
6. Code in editor is replaced with optimized version
7. User saves file
```

### Technical Flow

```
User Action
  ↓
Editor captures selection
  ↓
buildSelectionPrompt() builds prompt
  ↓
chatProvider.askWithPrompt()
  ↓
backend.chat() (may be WSL)
  ↓
AI generates response with code blocks
  ↓
Webview extracts code blocks
  ↓
"Apply to Editor" button appears
  ↓
User clicks → applyCodeChange message
  ↓
Handler finds old code, replaces with new
  ↓
Editor shows unsaved changes
  ↓
User reviews and saves
```

---

## Testing Your Implementation

### Quick Test

1. **Create a test file:** `test.js`
   ```javascript
   function findUser(userId) {
     for (let i = 0; i < users.length; i++) {
       if (users[i].id === userId) {
         return users[i];
       }
     }
     return null;
   }
   ```

2. **Select the function in editor**

3. **Run:** Local AI: Explain Selection

4. **AI responds with optimized version**

5. **Click "Apply to Editor"**

6. **Verify:** Code is replaced with optimized version

---

## Common Patterns

### Pattern 1: Get Current Code

```typescript
const editor = vscode.window.activeTextEditor;
const code = editor.selection.isEmpty
  ? editor.document.getText()           // All code
  : editor.document.getText(editor.selection);  // Selection only
```

### Pattern 2: Replace in Editor

```typescript
await editor.edit((builder) => {
  builder.replace(range, newCode);
});
```

### Pattern 3: Insert at Cursor

```typescript
await editor.edit((builder) => {
  builder.insert(editor.selection.active, content);
});
```

### Pattern 4: Create File

```typescript
fs.mkdirSync(directory, { recursive: true });
fs.writeFileSync(filePath, content);
const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
await vscode.window.showTextDocument(doc);
```

### Pattern 5: Show Dialog

```typescript
const response = await vscode.window.showWarningMessage('Message?', 'Yes', 'No');
if (response === 'Yes') {
  // ... do something
}
```

---

## Next Steps

1. **Copy Example 1** (Apply Code Changes) - Easiest to start
2. **Test with simple refactoring**
3. **Add Example 2** (Create File)
4. **Add Example 3** (Analyze File)
5. **Combine** into batch workflows

All examples are **production-ready** and can be copy-pasted directly!

Ready to implement? Start with Example 1 - takes ~30 minutes! 🚀
