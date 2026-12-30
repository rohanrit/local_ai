"""Local project tree scanner and file reader with smart filtering.

Provides workspace browsing and multi-file context for the VS Code extension.
Never executes project code; only reads files.
"""

import fnmatch
import os
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

DEFAULT_IGNORE_PATTERNS: List[str] = [
    # VCS / tooling
    ".git", ".svn", ".hg", ".gitignore", ".gitattributes", ".github",
    ".vscode", ".idea", ".vs", ".DS_Store", "Thumbs.db",
    # Dependencies / environments
    "node_modules", "bower_components", "vendor", "venv", ".venv", "env", ".env",
    ".env.*", "site-packages", ".tox", ".nox", ".pytest_cache", ".mypy_cache",
    ".ruff_cache", "__pycache__", "*.pyc", "*.pyo", "*.egg-info", ".eggs",
    # Build / generated output
    "build", "dist", "out", "target", "bin", "obj", ".next", ".nuxt", ".output",
    ".cache", ".parcel-cache", ".turbo", "coverage", ".coverage", ".nyc_output",
    "*.min.js", "*.map", "*.lock", "package-lock.json", "pnpm-lock.yaml",
    "yarn.lock", "Cargo.lock", "poetry.lock", "uv.lock",
    # Models / heavy binaries / media
    "*.gguf", "*.bin", "*.pt", "*.pth", "*.onnx", "*.zip", "*.tar", "*.gz",
    "*.7z", "*.rar", "*.exe", "*.dll", "*.so", "*.dylib", "*.iso",
    "*.png", "*.jpg", "*.jpeg", "*.gif", "*.webp", "*.ico", "*.svg",
    "*.mp3", "*.mp4", "*.wav", "*.pdf", "*.docx",
]

LANGUAGE_MAP: Dict[str, str] = {
    ".py": "python", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".json": "json", ".jsonc": "jsonc",
    ".html": "html", ".css": "css", ".scss": "scss", ".less": "less",
    ".md": "markdown", ".yml": "yaml", ".yaml": "yaml", ".toml": "toml",
    ".ini": "ini", ".cfg": "ini", ".xml": "xml", ".sh": "shell", ".ps1": "powershell",
    ".bat": "batch", ".sql": "sql", ".c": "c", ".h": "c", ".cpp": "cpp",
    ".hpp": "cpp", ".cs": "csharp", ".java": "java", ".go": "go", ".rs": "rust",
    ".rb": "ruby", ".php": "php", ".swift": "swift", ".kt": "kotlin", ".r": "r",
    ".vue": "vue", ".svelte": "svelte", ".dockerfile": "dockerfile",
}

PROJECT_SIGNATURES: List[Tuple[str, str]] = [
    ("package.json", "node"),
    ("pyproject.toml", "python"),
    ("requirements.txt", "python"),
    ("setup.py", "python"),
    ("go.mod", "go"),
    ("Cargo.toml", "rust"),
    ("pom.xml", "java"),
    ("build.gradle", "java"),
    ("CMakeLists.txt", "cpp"),
    ("composer.json", "php"),
    ("Gemfile", "ruby"),
]

MAX_FILES = 500
MAX_FILE_READ_BYTES = 2 * 1024 * 1024  # 2 MB per source file


class ProjectReaderError(Exception):
    """Raised for invalid project paths or unreadable files."""


def detect_language(path: str) -> str:
    name = Path(path).name.lower()
    if name in {"dockerfile", "makefile", "cmakelists.txt"}:
        return name
    return LANGUAGE_MAP.get(Path(path).suffix.lower(), "text")


def _match_simple_pattern(rel_path: str, name: str, pattern: str) -> bool:
    """Fallback gitignore-like matcher when pathspec is unavailable."""
    p = pattern.strip()
    if not p or p.startswith("#") or p.startswith("!"):
        return False
    neg_dir = p.endswith("/")
    p = p.strip("/")
    if "/" in p:
        return fnmatch.fnmatch(rel_path, p) or fnmatch.fnmatch(rel_path, p + "/**")
    return fnmatch.fnmatch(name, p) or (neg_dir and fnmatch.fnmatch(rel_path, "*/" + p + "/*"))


class ProjectReader:
    """Scan a workspace and read selected files as chat context."""

    def __init__(self, root_path: str):
        self.root_path = Path(root_path).expanduser().resolve()
        if not self.root_path.exists() or not self.root_path.is_dir():
            raise ProjectReaderError(f"Project root not found: {self.root_path}")
        self.ignore_patterns = self._load_gitignore()
        self._spec = None
        try:
            import pathspec

            self._spec = pathspec.PathSpec.from_lines("gitwildmatch", self.ignore_patterns)
        except Exception:
            self._spec = None
        self._files: Optional[List[Dict[str, Any]]] = None

    def _load_gitignore(self) -> List[str]:
        patterns = list(DEFAULT_IGNORE_PATTERNS)
        for gitignore in (self.root_path / ".gitignore", self.root_path / ".ignore"):
            if gitignore.is_file():
                try:
                    for line in gitignore.read_text(encoding="utf-8", errors="ignore").splitlines():
                        line = line.strip()
                        if line and not line.startswith("#"):
                            patterns.append(line)
                except OSError:
                    pass
        return patterns

    def should_ignore(self, path: Path) -> bool:
        try:
            rel = path.resolve().relative_to(self.root_path).as_posix()
        except ValueError:
            return True
        parts = rel.split("/")
        # Always skip hidden top-level directories except .github/.vscode handled by patterns
        if any(part.startswith(".") for part in parts if part not in {".", ".."}):
            return True
        if self._spec is not None:
            try:
                if self._spec.match_file(rel) or self._spec.match_file(rel + "/"):
                    return True
            except Exception:
                pass
        name = path.name
        for pattern in self.ignore_patterns:
            if pattern.startswith("!"):
                continue
            if _match_simple_pattern(rel, name, pattern):
                return True
        return False

    def _safe_resolve(self, relative_path: str) -> Path:
        """Resolve a relative path and ensure it stays inside the project root."""
        candidate = Path(relative_path)
        if candidate.is_absolute():
            candidate = candidate.resolve()
            try:
                candidate.relative_to(self.root_path)
            except ValueError as exc:
                raise ProjectReaderError(f"Path is outside the project: {relative_path}") from exc
            return candidate
        resolved = (self.root_path / candidate).resolve()
        try:
            resolved.relative_to(self.root_path)
        except ValueError as exc:
            raise ProjectReaderError(f"Path is outside the project: {relative_path}") from exc
        return resolved

    def detect_project_type(self) -> Dict[str, Any]:
        for sig, kind in PROJECT_SIGNATURES:
            if (self.root_path / sig).is_file():
                return {"project_type": kind, "signature": sig}
        return {"project_type": "unknown", "signature": None}

    def get_project_info(self) -> Dict[str, Any]:
        info = self.detect_project_type()
        result: Dict[str, Any] = {
            "root": str(self.root_path),
            "name": self.root_path.name,
            "project_type": info["project_type"],
            "signature": info["signature"],
            "has_tests": False,
            "package_manager": None,
            "test_framework": None,
        }
        if (self.root_path / "package.json").is_file():
            try:
                import json

                data = json.loads((self.root_path / "package.json").read_text(encoding="utf-8", errors="ignore"))
                scripts = data.get("scripts") or {}
                result["has_tests"] = "test" in scripts
                result["test_framework"] = "jest" if "jest" in str(data.get("devDependencies", "")) else (
                    "vitest" if "vitest" in str(data.get("devDependencies", "")) else (
                        "npm test" if result["has_tests"] else None
                    )
                )
                result["package_manager"] = (
                    "pnpm" if (self.root_path / "pnpm-lock.yaml").exists()
                    else "yarn" if (self.root_path / "yarn.lock").exists()
                    else "npm"
                )
            except Exception:
                pass
        elif (self.root_path / "pyproject.toml").is_file() or (self.root_path / "pytest.ini").is_file():
            result["test_framework"] = "pytest"
            result["has_tests"] = (self.root_path / "tests").is_dir() or (self.root_path / "pytest.ini").is_file()
        return result

    def _collect_files(self, max_files: int = MAX_FILES) -> List[Dict[str, Any]]:
        if self._files is not None:
            return self._files
        files: List[Dict[str, Any]] = []
        try:
            for dirpath, dirnames, filenames in os.walk(str(self.root_path), followlinks=False):
                current = Path(dirpath)
                # Prune ignored directories in-place
                dirnames[:] = [
                    d for d in dirnames
                    if not self.should_ignore(current / d)
                ]
                for filename in sorted(filenames):
                    full = current / filename
                    if self.should_ignore(full):
                        continue
                    try:
                        st = full.stat()
                    except OSError:
                        continue
                    rel = full.relative_to(self.root_path).as_posix()
                    files.append({
                        "name": filename,
                        "path": rel,
                        "size_bytes": st.st_size,
                        "size_kb": round(st.st_size / 1024, 1),
                        "language": detect_language(rel),
                    })
                    if len(files) >= max_files:
                        break
                if len(files) >= max_files:
                    break
        except OSError:
            pass
        files.sort(key=lambda x: x["path"])
        self._files = files
        return files

    def get_files(self, file_type: Optional[str] = None, max_files: int = MAX_FILES) -> List[Dict[str, Any]]:
        files = self._collect_files(max_files)
        if file_type:
            ext = "." + file_type.strip().lower().lstrip(".")
            files = [f for f in files if f["path"].lower().endswith(ext)]
        return files

    def scan_tree(self, max_files: int = MAX_FILES) -> Dict[str, Any]:
        files = self._collect_files(max_files)
        root_node: Dict[str, Any] = {
            "name": self.root_path.name,
            "path": "",
            "type": "directory",
            "children": [],
        }
        dir_nodes: Dict[str, Dict[str, Any]] = {"": root_node}
        file_types: Dict[str, int] = {}
        total_size = 0

        for f in files:
            total_size += f["size_bytes"]
            ext = Path(f["path"]).suffix.lower().lstrip(".") or "none"
            file_types[ext] = file_types.get(ext, 0) + 1
            parts = f["path"].split("/")
            parent_path = ""
            for folder in parts[:-1]:
                node_path = f"{parent_path}/{folder}" if parent_path else folder
                if node_path not in dir_nodes:
                    node = {
                        "name": folder,
                        "path": node_path,
                        "type": "directory",
                        "children": [],
                    }
                    dir_nodes[parent_path]["children"].append(node)
                    dir_nodes[node_path] = node
                parent_path = node_path
            dir_nodes[parent_path]["children"].append({
                "name": f["name"],
                "path": f["path"],
                "type": "file",
                "size_kb": f["size_kb"],
                "language": f["language"],
            })

        info = self.get_project_info()
        return {
            "root": str(self.root_path),
            "name": self.root_path.name,
            "project_type": info["project_type"],
            "info": info,
            "statistics": {
                "total_files": len(files),
                "total_directories": max(0, len(dir_nodes) - 1),
                "total_size_kb": round(total_size / 1024, 1),
                "file_types": dict(sorted(file_types.items(), key=lambda kv: -kv[1])),
                "truncated": len(files) >= max_files,
            },
            "tree": root_node["children"],
        }

    def read_file(self, relative_path: str) -> Dict[str, Any]:
        path = self._safe_resolve(relative_path)
        if not path.is_file():
            raise ProjectReaderError(f"File not found: {relative_path}")
        if path.stat().st_size > MAX_FILE_READ_BYTES:
            raise ProjectReaderError(f"File too large to read as context (> {MAX_FILE_READ_BYTES // (1024*1024)} MB): {relative_path}")
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            text = path.read_text(encoding="latin-1", errors="ignore")
        rel = path.relative_to(self.root_path).as_posix()
        return {
            "path": rel,
            "content": text,
            "language": detect_language(rel),
            "lines": text.count("\n") + 1,
            "size_kb": round(path.stat().st_size / 1024, 1),
        }

    def read_files(self, relative_paths: Iterable[str], max_chars_per_file: int = 30000) -> Dict[str, Any]:
        files: List[Dict[str, Any]] = []
        errors: List[Dict[str, str]] = []
        total_chars = 0
        for raw in relative_paths:
            try:
                item = self.read_file(raw)
                if len(item["content"]) > max_chars_per_file:
                    item["content"] = (
                        item["content"][:max_chars_per_file]
                        + f"\n\n[Truncated to {max_chars_per_file} characters]"
                    )
                total_chars += len(item["content"])
                files.append(item)
            except Exception as exc:
                errors.append({"path": str(raw), "error": str(exc)})
        return {
            "files": files,
            "errors": errors,
            "total_tokens_estimate": max(1, total_chars // 4),
        }
