# Local AI Extension - Code Editing & File Handling Guide

## Overview

The Local AI extension supports advanced code editing and file handling capabilities beyond basic chat. This guide shows how to implement:

1. **Apply AI suggestions directly to code**
2. **Multi-file editing workflows**
3. **Diff viewing and patch application**
4. **File analysis and batch processing**
5. **Context management for large files**

---

## Current Capabilities

### 1. File Attachment (Already Implemented)

**Load files into chat context:**
```
Message: "Review this code"
Attach: Select file via UI
Backend receives: document_text + document_name
AI analyzes with full file context
```

**Current flow:**
```typescript
// In chatPanel.ts
async pickAttachment(kind: 'file' | 'image'): Promise<void> {
  const files = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    filters: { 'Files': ['*'] }
  });
  
  if (!files || !files[0]) return;
  
  const filePath = files[0].fsPath;
  const fileName = path.basename(filePath);
  const content = await fs.promises.readFile(filePath, 'utf8');
  
  // Send to backend via ChatRequest.document_text
  await this.backend.chat({
    messages: [...],
    document_text: content,
    document_name: fileName
  }, handlers);
}
```

### 2. Code Selection Analysis (Already Implemented)

**Commands:**
- **Local AI: Explain Selection** - Detailed explanation
- **Local AI: Review Selection** - Code review with suggestions

**Current implementation:**
```typescript
// In extension.ts
vscode.commands.registerCommand('localAi.explainSelection', async () => {
  const prompt = buildSelectionPrompt(
    'Explain the following code clearly...'
  );
  if (prompt) {
    await chatProvider.askWithPrompt(prompt);
  }
});
```

---

## Enhancement 1: Apply Code Changes Directly

### Concept

Instead of copy-pasting suggestions, apply AI recommendations directly to the editor:

```
User: "Optimize this function"
AI: "Here's a better version with caching..."
User: Clicks "Apply Changes" button
Result: Editor updated instantly
```

### Implementation

**Step 1: Add message type for code changes**

```typescript
// In types.ts
export type WebviewToExtensionMessage =
  // ... existing types
  | { type: 'applyCodeChange'; filePath: string; oldCode: string; newCode: string; language: string }
  | { type: 'applySuggestion'; operation: 'replace' | 'insert' | 'delete'; range?: [number, number]; content: string };
```

**Step 2: Handle code application in chatPanel**

```typescript
// In chatPanel.ts
async handleMessage(msg: WebviewToExtensionMessage): Promise<void> {
  switch (msg.type) {
    case 'applyCodeChange':
      await this.applyCodeChange(msg.filePath, msg.oldCode, msg.newCode);
      break;
    case 'applySuggestion':
      await this.applySuggestion(msg.operation, msg.range, msg.content);
      break;
    // ... other cases
  }
}

private async applyCodeChange(
  filePath: string,
  oldCode: string,
  newCode: string
): Promise<void> {
  // Open the file
  const doc = await vscode.workspace.openTextDocument(filePath);
  const editor = await vscode.window.showTextDocument(doc);
  
  // Find and replace the code
  const content = doc.getText();
  const start = content.indexOf(oldCode);
  
  if (start === -1) {
    this.post({ type: 'error', text: 'Could not find code snippet to replace' });
    return;
  }
  
  const startPos = doc.positionAt(start);
  const endPos = doc.positionAt(start + oldCode.length);
  const range = new vscode.Range(startPos, endPos);
  
  // Apply the edit
  await editor.edit((editBuilder) => {
    editBuilder.replace(range, newCode);
  });
  
  this.post({ type: 'info', text: 'Code updated. Review changes and save.' });
}

private async applySuggestion(
  operation: 'replace' | 'insert' | 'delete',
  range: [number, number] | undefined,
  content: string
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    this.post({ type: 'error', text: 'No active editor' });
    return;
  }
  
  await editor.edit((editBuilder) => {
    if (operation === 'replace' && range) {
      const start = editor.document.positionAt(range[0]);
      const end = editor.document.positionAt(range[1]);
      editBuilder.replace(new vscode.Range(start, end), content);
    } else if (operation === 'insert') {
      const pos = editor.selection.active;
      editBuilder.insert(pos, content);
    } else if (operation === 'delete' && range) {
      const start = editor.document.positionAt(range[0]);
      const end = editor.document.positionAt(range[1]);
      editBuilder.delete(new vscode.Range(start, end));
    }
  });
  
  this.post({ type: 'info', text: 'Edit applied. Review and save.' });
}
```

### UI Component (Webview)

```html
<!-- In media/chat.html -->
<div id="codeBlock" class="code-block">
  <pre id="code"><code></code></pre>
  <div class="code-actions">
    <button id="copyCode">Copy</button>
    <button id="applyCode">Apply to Editor</button>
    <button id="diffCode">Show Diff</button>
  </div>
</div>

<script>
document.getElementById('applyCode')?.addEventListener('click', () => {
  const codeBlock = document.getElementById('code').textContent;
  vscode.postMessage({
    type: 'applyCodeChange',
    filePath: currentFile,
    oldCode: originalCode,
    newCode: codeBlock,
    language: 'javascript'
  });
});
</script>
```

---

## Enhancement 2: Multi-File Editing

### Concept

Handle multiple files in a single operation:

```
User: "Refactor these functions across files"
AI: "File A: change X, File B: change Y, File C: change Z"
User: "Apply all" or "Apply A and B only"
Result: Multiple files updated atomically
```

### Implementation

```typescript
// In types.ts
export interface CodeEdit {
  filePath: string;
  oldCode: string;
  newCode: string;
  lineStart: number;
  lineEnd: number;
}

export type WebviewToExtensionMessage =
  | { type: 'applyBatchEdits'; edits: CodeEdit[]; autoSave?: boolean }
  | { type: 'previewEdits'; edits: CodeEdit[] };
```

**Handler in chatPanel:**

```typescript
private async applyBatchEdits(
  edits: CodeEdit[],
  autoSave: boolean = false
): Promise<void> {
  const results: { file: string; success: boolean; error?: string }[] = [];
  
  for (const edit of edits) {
    try {
      const doc = await vscode.workspace.openTextDocument(edit.filePath);
      const editor = await vscode.window.showTextDocument(doc, {
        preview: false,
        preserveFocus: true
      });
      
      const start = doc.positionAt(edit.oldCode.length * edit.lineStart);
      const end = doc.positionAt(edit.oldCode.length * edit.lineEnd);
      
      await editor.edit((builder) => {
        builder.replace(new vscode.Range(start, end), edit.newCode);
      });
      
      if (autoSave) {
        await doc.save();
      }
      
      results.push({ file: edit.filePath, success: true });
    } catch (err) {
      results.push({
        file: edit.filePath,
        success: false,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
  
  const summary = results
    .map(r => `${r.file}: ${r.success ? '✓' : '✗ ' + r.error}`)
    .join('\n');
    
  this.post({ type: 'info', text: `Edits applied:\n${summary}` });
}

private async previewEdits(edits: CodeEdit[]): Promise<void> {
  // Open a "diff" editor showing all changes
  for (const edit of edits) {
    const doc = await vscode.workspace.openTextDocument(edit.filePath);
    const original = doc.getText();
    
    const tempUri = vscode.Uri.parse(`temp-diff://${edit.filePath}.diff`);
    const preview = `${edit.filePath}\n\n- ${edit.oldCode}\n+ ${edit.newCode}`;
    
    // Show comparison
    await vscode.commands.executeCommand(
      'vscode.diff',
      doc.uri,
      vscode.Uri.parse(`file://${edit.filePath}.new`)
    );
  }
}
```

---

## Enhancement 3: Diff Viewer Integration

### Concept

Show before/after comparison before applying changes:

```
User: "Optimize this"
AI: Proposes changes
UI: Shows side-by-side diff
User: Reviews, approves, applies
```

### Implementation

```typescript
// In chatPanel.ts
private async showDiff(fileName: string, oldCode: string, newCode: string): Promise<void> {
  // Create temporary files for comparison
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) return;
  
  const tempDir = vscode.Uri.joinPath(workspaceFolder.uri, '.local-ai-diffs');
  
  // Create diff files
  const originalUri = vscode.Uri.joinPath(tempDir, `${fileName}.original`);
  const newUri = vscode.Uri.joinPath(tempDir, `${fileName}.new`);
  
  // Write content
  const fs = require('fs').promises;
  await fs.mkdir(originalUri.fsPath, { recursive: true });
  await fs.writeFile(originalUri.fsPath, oldCode);
  await fs.writeFile(newUri.fsPath, newCode);
  
  // Show diff editor
  await vscode.commands.executeCommand(
    'vscode.diff',
    originalUri,
    newUri,
    `${fileName} (Original ← → New)`
  );
}
```

---

## Enhancement 4: File Batch Processing

### Concept

Process multiple files at once (refactoring, linting, documentation):

```
User: "Add JSDoc to all functions in src/"
AI: Analyzes all files, provides updates
User: Reviews, applies batch edits
```

### Implementation

**Step 1: Add batch file selection**

```typescript
// In extension.ts
vscode.commands.registerCommand('localAi.analyzeMultipleFiles', async () => {
  const files = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    filters: { 'JavaScript/TypeScript': ['js', 'ts', 'jsx', 'tsx'] }
  });
  
  if (!files || files.length === 0) return;
  
  // Gather file contents
  const fileContexts: Array<{ path: string; content: string }> = [];
  
  for (const file of files) {
    const doc = await vscode.workspace.openTextDocument(file);
    fileContexts.push({
      path: file.fsPath,
      content: doc.getText()
    });
  }
  
  // Send to backend with all files
  const prompt = `Analyze these ${files.length} files and suggest improvements:\n` +
    fileContexts.map(f => `\n## ${f.path}\n\`\`\`\n${f.content}\n\`\`\``).join('\n');
  
  await chatProvider.askWithPrompt(prompt);
});
```

**Step 2: Backend response handling**

```typescript
// Backend (server.py) can process multiple files:
@app.post("/analyze-files")
async def analyze_files(payload: dict):
    files = payload.get("files", [])  # List of {path, content}
    
    # Analyze with context
    response = await engine.analyze_multiple_files(files)
    
    # Return structured edits
    return {
        "edits": [
            {
                "file": "path/to/file.js",
                "oldCode": "...",
                "newCode": "...",
                "suggestion": "Added JSDoc comments"
            }
        ]
    }
```

---

## Enhancement 5: Context Window Management

### Concept

Handle large files by working with specific sections:

```
User: "Optimize function getUser in line 100-150"
AI: Receives only that section with context
Result: Faster processing, accurate suggestions
```

### Implementation

```typescript
// In chatPanel.ts
async askForLineRange(
  startLine: number,
  endLine: number,
  prompt: string
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  
  const doc = editor.document;
  const range = new vscode.Range(
    new vscode.Position(startLine - 1, 0),
    new vscode.Position(endLine, 0)
  );
  
  const selectedCode = doc.getText(range);
  const fileName = path.basename(doc.fileName);
  
  // Send with context
  const contextPrompt = `File: ${fileName}\nLines ${startLine}-${endLine}\n\n${selectedCode}\n\n${prompt}`;
  
  await this.sendChat(contextPrompt);
}
```

**Usage in editor:**

```typescript
// In extension.ts
vscode.commands.registerCommand('localAi.analyzeLineRange', async () => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  
  const selection = editor.selection;
  const startLine = selection.start.line + 1;
  const endLine = selection.end.line + 1;
  
  const prompt = await vscode.window.showInputBox({
    prompt: 'What would you like to do with this code?',
    placeHolder: 'e.g., Optimize, refactor, add error handling'
  });
  
  if (prompt) {
    await chatProvider.askForLineRange(startLine, endLine, prompt);
  }
});
```

---

## Enhancement 6: Automatic File Operations

### Concept

Create new files, generate boilerplate, refactor across project:

```
User: "Create a unit test file for UserService"
AI: Generates complete test file
User: Accepts, file created at tests/UserService.test.ts
```

### Implementation

```typescript
// In types.ts
export interface FileOperation {
  action: 'create' | 'update' | 'delete';
  filePath: string;
  content?: string;
  language?: string;
  overwrite?: boolean;
}

export type WebviewToExtensionMessage =
  | { type: 'executeFileOperation'; op: FileOperation }
  | { type: 'executeFileOperations'; ops: FileOperation[]; review?: boolean };
```

**Handler:**

```typescript
// In chatPanel.ts
private async executeFileOperation(op: FileOperation): Promise<void> {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) {
    this.post({ type: 'error', text: 'No workspace open' });
    return;
  }
  
  const filePath = path.join(workspaceFolder.uri.fsPath, op.filePath);
  const fileUri = vscode.Uri.file(filePath);
  
  if (op.action === 'create') {
    // Check if exists
    const exists = fs.existsSync(filePath);
    if (exists && !op.overwrite) {
      const confirm = await vscode.window.showWarningMessage(
        `${op.filePath} already exists. Overwrite?`,
        'Yes',
        'No'
      );
      if (confirm !== 'Yes') return;
    }
    
    // Create parent directories
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    
    // Write file
    fs.writeFileSync(filePath, op.content || '');
    
    // Open in editor
    const doc = await vscode.workspace.openTextDocument(fileUri);
    await vscode.window.showTextDocument(doc);
    
    this.post({ type: 'info', text: `Created: ${op.filePath}` });
    
  } else if (op.action === 'update') {
    const doc = await vscode.workspace.openTextDocument(fileUri);
    const editor = await vscode.window.showTextDocument(doc);
    
    await editor.edit((builder) => {
      const fullRange = new vscode.Range(
        doc.positionAt(0),
        doc.positionAt(doc.getText().length)
      );
      builder.replace(fullRange, op.content || '');
    });
    
    this.post({ type: 'info', text: `Updated: ${op.filePath}` });
    
  } else if (op.action === 'delete') {
    fs.rmSync(filePath);
    this.post({ type: 'info', text: `Deleted: ${op.filePath}` });
  }
}
```

---

## Enhancement 7: Smart Code Comments & Documentation

### Concept

AI-generated comments, JSDoc, and documentation:

```
User: "Add JSDoc to this function"
AI: Generates comprehensive JSDoc
User: Applies with one click
```

### Implementation

```typescript
async addDocumentation(
  type: 'jsdoc' | 'comment' | 'docstring'
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  
  const selection = editor.selection;
  const code = editor.document.getText(selection);
  const language = editor.document.languageId;
  
  // Send to AI
  const response = await this.backend.chat({
    messages: [{
      role: 'user',
      content: `Generate ${type} for this ${language} code:\n\`\`\`\n${code}\n\`\`\``
    }],
    max_tokens: 256
  }, {
    onChunk: (text) => { /* handle streaming */ },
    onDone: (usage) => { /* done */ },
    onError: (err) => this.post({ type: 'error', text: err })
  });
  
  // Insert above selection
  const position = selection.start;
  editor.edit((builder) => {
    builder.insert(position, response + '\n');
  });
}
```

---

## Usage Examples

### Example 1: Optimize Function with Changes Applied

```typescript
const prompt = `Optimize this function for performance:
\`\`\`javascript
function findUser(userId) {
  for (let i = 0; i < users.length; i++) {
    if (users[i].id === userId) {
      return users[i];
    }
  }
  return null;
}
\`\`\``;

await chatProvider.askWithPrompt(prompt);

// User clicks "Apply Changes"
// Handler receives: applyCodeChange message
// Editor updated with optimized version:
// const findUser = (userId) => users.find(u => u.id === userId) ?? null;
```

### Example 2: Batch Refactor Multiple Files

```typescript
// User runs: Local AI: Refactor Selected Files
const files = [
  'src/api/users.ts',
  'src/api/posts.ts',
  'src/api/comments.ts'
];

const prompt = `Review these API files and suggest error handling improvements:
${files.map(f => `${f}: ${readFile(f)}`).join('\n---\n')}`;

await chatProvider.askWithPrompt(prompt);

// AI suggests edits for each file
// User clicks "Apply All"
// All files updated with improved error handling
```

### Example 3: Generate Test File

```typescript
// User: "Create test for UserService"
const prompt = `Generate a comprehensive Jest test file for this service:
\`\`\`typescript
${fs.readFileSync('src/UserService.ts', 'utf8')}
\`\`\`

Requirements:
- Test all public methods
- Include edge cases
- Use descriptive test names
- Mock dependencies`;

await chatProvider.askWithPrompt(prompt);

// AI returns: { action: 'create', filePath: 'tests/UserService.test.ts', content: '...' }
// User clicks "Create File"
// New test file created and opened
```

---

## Current Limitations & Workarounds

| Feature | Current Status | Workaround |
|---------|---|---|
| **Apply code directly** | Manual copy-paste | Upcoming enhancement |
| **Multi-file editing** | One file at a time | Use Explain/Review commands separately |
| **Diff viewer** | Not integrated | Use VS Code compare manually |
| **Batch processing** | Via AI prompts | Load files one by one |
| **Auto-save** | Manual save only | User saves after AI changes |

---

## Backend Enhancement: Code Analysis Endpoint

Add to `server.py` for better code handling:

```python
@app.post("/analyze-code")
async def analyze_code(payload: dict):
    """Analyze code and return structured suggestions"""
    code = payload.get("code", "")
    language = payload.get("language", "")
    analysis_type = payload.get("type", "general")  # refactor, test, docs, etc
    
    prompt = f"""Analyze this {language} code for {analysis_type}:
{code}

Return structured JSON with:
- issues: [{ description, line, severity }]
- suggestions: [{ title, oldCode, newCode, explanation }]
- score: 0-100"""
    
    response = await engine.chat([
        {"role": "user", "content": prompt}
    ])
    
    return json.loads(response)

@app.post("/generate-tests")
async def generate_tests(payload: dict):
    """Generate unit tests for provided code"""
    code = payload.get("code", "")
    framework = payload.get("framework", "jest")  # jest, pytest, unittest
    
    prompt = f"""Generate {framework} tests for:
{code}"""
    
    tests = await engine.chat([
        {"role": "user", "content": prompt}
    ])
    
    return { "tests": tests }

@app.post("/refactor")
async def refactor(payload: dict):
    """Refactor code with specific goals"""
    code = payload.get("code", "")
    goals = payload.get("goals", [])  # ["performance", "readability", "maintainability"]
    
    prompt = f"""Refactor this code focusing on: {', '.join(goals)}
{code}

Provide both old and new versions."""
    
    return await engine.chat([{"role": "user", "content": prompt}])
```

---

## Summary: Current vs. Enhanced Capabilities

**Current (Already Working):**
- ✅ Attach files to chat
- ✅ Select code and analyze (Explain, Review)
- ✅ Chat with model context
- ✅ File content in prompts

**Can Add (Enhancements):**
- 🔄 Apply AI changes directly to editor
- 🔄 Multi-file batch editing
- 🔄 Diff viewer integration
- 🔄 Auto-generate test files
- 🔄 Smart documentation generation
- 🔄 Refactoring workflows

**To Implement Next:**
1. Add code change messages to `types.ts`
2. Implement `applyCodeChange()` in `chatPanel.ts`
3. Add "Apply" button to code blocks in webview
4. Test with real code modifications
5. Add backend analysis endpoints

---

## Quick Implementation Checklist

- [ ] Update `types.ts` with code change messages
- [ ] Add `applyCodeChange()` handler in `chatPanel.ts`
- [ ] Add UI button for "Apply Changes" in webview
- [ ] Test with simple refactoring example
- [ ] Add batch editing support
- [ ] Implement diff viewer
- [ ] Add test generation endpoint
- [ ] Create documentation generator
- [ ] Test multi-file workflows

Ready to implement any of these? Let me know which feature you'd like to tackle first!
