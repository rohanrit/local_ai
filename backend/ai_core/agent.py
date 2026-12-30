"""Rit AI coding agent: prompt building, local model inference, and safe file changes."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

MAX_CODE_CHARS = 24000
MAX_FILE_BYTES = 5 * 1024 * 1024
BLOCKED_PARTS = {".git", ".env", "node_modules", "dist", "build", ".vscode", "__pycache__", ".venv", "venv"}


def _safe_project_path(raw_path: str, project_root: str) -> Path:
    """Resolve a path and ensure it stays strictly inside project_root."""
    root = Path(project_root).resolve()
    candidate = Path(raw_path)
    if not candidate.is_absolute():
        candidate = root / candidate
    resolved = candidate.resolve()
    if resolved != root and root not in resolved.parents:
        raise ValueError(f"Access denied: path is outside the current project ({raw_path})")
    for part in resolved.relative_to(root).parts:
        if part in BLOCKED_PARTS:
            raise ValueError(f"Access denied: protected path component '{part}' in {raw_path}")
    return resolved


def build_agent_prompt(operation: str, payload: Dict[str, Any]) -> str:
    """Build a concise, structured prompt for a local coding model."""
    code = str(payload.get("code") or "")
    if len(code) > MAX_CODE_CHARS:
        code = code[:MAX_CODE_CHARS] + "\n\n[code truncated]"

    language = str(payload.get("language") or "text")
    file_path = str(payload.get("file_path") or "")
    context = payload.get("context") or ""

    instructions: Dict[str, str] = {
        "generate-code": (
            "Generate production-ready code for the following specification. "
            "Return a short explanation followed by a single fenced code block. "
            "Follow the project's conventions, include error handling, and avoid placeholders."
        ),
        "refactor-code": (
            "Refactor the following code to improve readability and maintainability without changing behavior. "
            "Return a short explanation followed by the complete refactored code in a single fenced code block."
        ),
        "analyze-bugs": (
            "Analyze the following code for bugs, logic errors, and runtime risks. "
            "List each issue with severity (CRITICAL/HIGH/MEDIUM/LOW), line reference if possible, "
            "and a concrete fix. If a fix is clear, include the corrected code in a fenced code block."
        ),
        "generate-tests": (
            "Generate unit tests for the following code. "
            "Return the complete test file in a single fenced code block. "
            "Cover normal cases, edge cases, and error conditions."
        ),
        "generate-documentation": (
            "Add clear documentation (docstrings/comments) to the following code without changing logic. "
            "Return the complete documented code in a single fenced code block."
        ),
        "security-analysis": (
            "Perform a security review of the following code. "
            "Identify vulnerabilities (injection, unsafe input, secrets, auth flaws, etc.) with severity "
            "and concrete remediation. Include fixed code in a fenced block when possible."
        ),
        "performance-analysis": (
            "Analyze the following code for performance bottlenecks, unnecessary allocations, "
            "and algorithmic complexity issues. Provide concrete optimizations and include "
            "the optimized code in a fenced code block."
        ),
        "code-review": (
            "Perform a thorough code review covering correctness, style, maintainability, "
            "security, and performance. Provide prioritized actionable findings. "
            "If you propose rewritten code, include it in a single fenced code block."
        ),
        "project-analysis": (
            "Analyze the project structure below and report architecture observations, "
            "potential issues, and concrete recommendations."
        ),
        "apply-changes": (
            "Apply the requested change and return the complete updated file in one fenced code block."
        ),
    }

    header = instructions.get(operation, instructions["code-review"])
    parts = [header]
    if file_path:
        parts.append(f"File: {file_path}")
    if language and language != "text":
        parts.append(f"Language: {language}")
    if context:
        parts.append(f"Project context:\n{str(context)[:6000]}")
    if payload.get("specification"):
        parts.append(f"Specification:\n{str(payload['specification'])[:8000]}")
    if payload.get("constraints"):
        parts.append(f"Constraints: {payload['constraints']}")
    if code:
        parts.append(f"Code:\n```{language}\n{code}\n```")
    return "\n\n".join(parts)


def extract_code_block(text: str, language: str = "") -> Optional[str]:
    """Extract the first fenced code block from an LLM response."""
    matches = re.findall(r"```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```", text or "")
    if not matches:
        return None
    if language:
        for lang, body in matches:
            if lang.lower() == language.lower():
                return body.rstrip() + "\n"
    return matches[0][1].rstrip() + "\n"


def run_agent(
    engine: Any,
    engine_lock: Any,
    operation: str,
    payload: Dict[str, Any],
    max_tokens: int = 2048,
    temperature: float = 0.2,
) -> Dict[str, Any]:
    """Execute an agent operation using the loaded local model."""
    if engine is None or getattr(engine, "model", None) is None:
        raise RuntimeError("No model loaded. Load a local model before running agent tasks.")
    prompt = build_agent_prompt(operation, payload)
    messages = [{"role": "user", "content": prompt}]
    with engine_lock:
        text, usage = engine.generate_response(
            messages=messages,
            max_tokens=max_tokens,
            temperature=temperature,
            stream_callback=None,
            format_prompt=True,
        )
    result: Dict[str, Any] = {
        "ok": True,
        "operation": operation,
        "response": text,
        "code": extract_code_block(text, str(payload.get("language") or "")),
        "usage": usage,
    }
    return result


def validate_changes(changes: List[Dict[str, Any]], project_root: str) -> List[Dict[str, Any]]:
    """Validate every proposed file change is confined to the current project."""
    if not isinstance(changes, list) or not changes:
        raise ValueError("No file changes provided")
    validated: List[Dict[str, Any]] = []
    for ch in changes:
        raw = str(ch.get("path") or "")
        if not raw:
            raise ValueError("File change is missing 'path'")
        resolved = _safe_project_path(raw, project_root)
        new_content = ch.get("content")
        if new_content is None:
            raise ValueError(f"File change for {raw} is missing 'content'")
        if not isinstance(new_content, str):
            raise ValueError(f"Content for {raw} must be a string")
        if len(new_content.encode("utf-8")) > MAX_FILE_BYTES:
            raise ValueError(f"Content for {raw} exceeds {MAX_FILE_BYTES // (1024 * 1024)} MB limit")
        original = resolved.read_text(encoding="utf-8", errors="ignore") if resolved.exists() else ""
        validated.append({
            "path": str(resolved),
            "original": original,
            "content": new_content,
            "changeType": "create" if not resolved.exists() else "modify",
        })
    return validated


def apply_changes(changes: List[Dict[str, Any]], project_root: str) -> Dict[str, Any]:
    """Apply validated changes atomically with rollback on failure."""
    validated = validate_changes(changes, project_root)
    applied: List[str] = []
    try:
        for ch in validated:
            target = Path(ch["path"])
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(ch["content"], encoding="utf-8")
            applied.append(ch["path"])
        return {"ok": True, "applied": applied, "count": len(applied)}
    except Exception as exc:
        for ch in validated:
            if ch["path"] in applied:
                target = Path(ch["path"])
                if ch["original"] == "" and target.exists():
                    try:
                        target.unlink()
                    except OSError:
                        pass
                else:
                    try:
                        target.write_text(ch["original"], encoding="utf-8")
                    except OSError:
                        pass
        raise RuntimeError(f"Failed to apply changes (rolled back): {exc}") from exc
