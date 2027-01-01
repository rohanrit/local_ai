import * as vscode from 'vscode';
import { BackendClient } from './backendClient';

/**
 * Native VS Code editor integration:
 * - Inline completions (Copilot-style ghost text; aggressive or on-demand mode)
 * - CodeLens quick actions (Explain / Review / Fix)
 * - Code Actions (lightbulb) for selection/line
 */
export class EditorIntegration implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private lastCompletionText = '';
  private lastCompletionTime = 0;

  constructor(
    private readonly backend: BackendClient,
    private readonly output: vscode.OutputChannel
  ) {}

  public activate(): void {
    const cfg = vscode.workspace.getConfiguration('ritai');
    if (!cfg.get<boolean>('enableEditorIntegration', true)) {
      return;
    }

    const inlineSelector: vscode.DocumentSelector = [
      { scheme: 'file' },
      { scheme: 'untitled' },
    ];

    // Aggressive: auto suggestions; Conservative: only on explicit trigger command
    this.disposables.push(
      vscode.languages.registerInlineCompletionItemProvider(inlineSelector, {
        provideInlineCompletionItems: async (document, position, _context, token) => {
          const mode = vscode.workspace.getConfiguration('ritai').get<string>('inlineSuggestionMode', 'aggressive');
          if (mode === 'conservative' && !this.conservativeTriggered) {
            return undefined;
          }
          if (mode === 'off') {
            return undefined;
          }
          if (!this.isCodeDocument(document)) {
            return undefined;
          }
          const now = Date.now();
          // Debounce repeated requests to avoid hammering local model
          if (now - this.lastCompletionTime < 1200) {
            return undefined;
          }
          this.lastCompletionTime = now;
          try {
            const prefix = this.buildPrefix(document, position);
            if (!prefix.trim()) {
              return undefined;
            }
            const completion = await this.complete(prefix, token);
            if (!completion || token.isCancellationRequested) {
              return undefined;
            }
            const trimmed = this.cleanCompletion(completion, document, position);
            if (!trimmed) {
              return undefined;
            }
            this.lastCompletionText = trimmed;
            return {
              items: [
                new vscode.InlineCompletionItem(
                  trimmed,
                  new vscode.Range(position, position),
                  {
                    title: 'Accept Rit AI Suggestion',
                    command: 'ritai.inlineAccepted',
                  }
                ),
              ],
            };
          } catch (err) {
            this.output.appendLine(`[inline] ${err instanceof Error ? err.message : String(err)}`);
            return undefined;
          }
        },
      })
    );

    // CodeLens: Explain / Review / Fix on functions/classes
    this.disposables.push(
      vscode.languages.registerCodeLensProvider(inlineSelector, {
        provideCodeLenses: (document) => {
          const lenses: vscode.CodeLens[] = [];
          if (!this.isCodeDocument(document) || document.lineCount > 4000) {
            return lenses;
          }
          const pattern = /^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|struct|public|private)\b/;
          for (let i = 0; i < document.lineCount; i++) {
            const line = document.getText(document.lineAt(i).range).trim();
            if (pattern.test(line)) {
              const range = new vscode.Range(i, 0, i, 0);
              lenses.push(new vscode.CodeLens(range, {
                title: 'Rit AI: Explain',
                command: 'ritai.explainAtLine',
                arguments: [document.uri, i],
              }));
              lenses.push(new vscode.CodeLens(range, {
                title: 'Rit AI: Fix / Improve',
                command: 'ritai.fixAtLine',
                arguments: [document.uri, i],
              }));
            }
            if (lenses.length >= 60) {
              break;
            }
          }
          return lenses;
        },
      })
    );

    // CodeAction (lightbulb)
    this.disposables.push(
      vscode.languages.registerCodeActionsProvider(inlineSelector, {
        provideCodeActions: (document, range) => {
          if (!this.isCodeDocument(document)) {
            return [];
          }
          const actions: vscode.CodeAction[] = [];
          const titleBase = range.isEmpty ? 'Line' : 'Selection';
          const add = (title: string, command: string) => {
            const action = new vscode.CodeAction(`Rit AI: ${title}`, vscode.CodeActionKind.QuickFix);
            action.command = { title, command, arguments: [document.uri, range] };
            actions.push(action);
          };
          add(`Explain ${titleBase}`, 'ritai.explainRange');
          add(`Fix ${titleBase}`, 'ritai.fixRange');
          add(`Add Tests for ${titleBase}`, 'ritai.testsForRange');
          return actions;
        },
      })
    );

    // Commands used by providers
    this.disposables.push(
      vscode.commands.registerCommand('ritai.inlineAccepted', () => { /* no-op; completion already inserted */ }),
      vscode.commands.registerCommand('ritai.triggerInlineSuggestion', async () => {
        this.conservativeTriggered = true;
        await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
        setTimeout(() => { this.conservativeTriggered = false; }, 1500);
      })
    );
  }

  private conservativeTriggered = false;

  private isCodeDocument(document: vscode.TextDocument): boolean {
    const lang = document.languageId;
    return !['plaintext', 'markdown', 'jsonc', 'log'].includes(lang);
  }

  private buildPrefix(document: vscode.TextDocument, position: vscode.Position): string {
    const startLine = Math.max(0, position.line - 60);
    const lines: string[] = [];
    for (let i = startLine; i <= position.line; i++) {
      const text = document.lineAt(i).text;
      lines.push(i === position.line ? text.slice(0, position.character) : text);
    }
    return lines.join('\n');
  }

  private cleanCompletion(text: string, document: vscode.TextDocument, position: vscode.Position): string {
    let result = String(text || '').trim();
    // Strip markdown fences and explanations
    result = result.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
    const lines = result.split('\n');
    // Keep at most 4 lines for inline completion
    const firstNonEmpty = lines.find((l) => l.trim().length > 0) || '';
    // If first line repeats current partial line, drop it
    const currentLine = document.lineAt(position.line).text.slice(0, position.character).trim();
    if (currentLine && firstNonEmpty.trim() === currentLine) {
      lines.shift();
    }
    return lines.slice(0, 4).join('\n');
  }

  private async complete(prefix: string, token: vscode.CancellationToken): Promise<string> {
    const existing = await this.backend.isHealthy().catch(() => false);
    if (!existing) {
      return '';
    }
    const prompt = `You are an expert ${vscode.window.activeTextEditor?.document.languageId || 'code'} developer. Continue the code at the cursor with ONLY the next 1-4 lines of code. No markdown, no explanation, no repeated context.\n\n${prefix}`;
    let out = '';
    await this.backend.chat(
      { messages: [{ role: 'user', content: prompt }], max_tokens: 96, temperature: 0.1, stream: true },
      {
        onChunk: (chunk) => {
          if (!token.isCancellationRequested) {
            out += chunk;
          }
        },
        onDone: () => {},
        onError: () => {},
      },
      { cancelled: token.isCancellationRequested }
    );
    return out;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
