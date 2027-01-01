"""
Fast file indexing and caching system for bulk code operations.
Maintains an in-memory index of project files with LRU caching for frequent reads.
"""

import fnmatch
import os
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Set


class FileCache:
    """LRU cache for frequently accessed files."""

    def __init__(self, max_size_mb: int = 100):
        self.cache: "OrderedDict[str, str]" = OrderedDict()
        self.max_bytes = max_size_mb * 1024 * 1024
        self.current_bytes = 0
        self.lock = threading.Lock()

    def get(self, path: str) -> Optional[str]:
        with self.lock:
            if path not in self.cache:
                return None
            self.cache.move_to_end(path)
            return self.cache[path]

    def put(self, path: str, content: str) -> None:
        with self.lock:
            content_bytes = len(content.encode("utf-8", errors="ignore"))
            if path in self.cache:
                self.current_bytes -= len(self.cache[path].encode("utf-8", errors="ignore"))
                del self.cache[path]
            while self.current_bytes + content_bytes > self.max_bytes and self.cache:
                _, old_content = self.cache.popitem(last=False)
                self.current_bytes -= len(old_content.encode("utf-8", errors="ignore"))
            self.cache[path] = content
            self.current_bytes += content_bytes

    def clear(self) -> None:
        with self.lock:
            self.cache.clear()
            self.current_bytes = 0


class FileIndex:
    """Maintains a searchable index of project files."""

    def __init__(self, project_root: str, max_cache_mb: int = 100):
        self.project_root = Path(project_root).resolve()
        self.cache = FileCache(max_cache_mb)
        self.file_index: Dict[str, Dict] = {}
        self.last_scan = 0.0
        self.scan_interval = 30.0
        self.lock = threading.Lock()
        self.ignore_patterns = self._load_gitignore()
        self.exclude_dirs = {
            ".git", ".vscode", "node_modules", "__pycache__", ".env", "dist", "build", "out",
            ".idea", ".venv", "venv", ".next", ".turbo", ".cache", "coverage"
        }

    def _load_gitignore(self) -> Set[str]:
        patterns: Set[str] = set()
        gitignore_path = self.project_root / ".gitignore"
        if not gitignore_path.exists():
            return patterns
        try:
            with open(gitignore_path, "r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#"):
                        patterns.add(line.replace("\\", "/"))
        except Exception:
            pass
        return patterns

    def _should_ignore(self, rel_path: str) -> bool:
        parts = Path(rel_path).parts
        if any(p in self.exclude_dirs or p.startswith(".git") for p in parts):
            return True
        name = Path(rel_path).name
        for pattern in self.ignore_patterns:
            p = pattern.rstrip("/")
            if fnmatch.fnmatch(rel_path, p) or fnmatch.fnmatch(name, p) or fnmatch.fnmatch(rel_path, f"*/{p}") or fnmatch.fnmatch(rel_path, f"{p}/*"):
                return True
        return False

    def _get_language(self, path: Path) -> str:
        ext_to_lang = {
            ".py": "python", ".js": "javascript", ".ts": "typescript", ".jsx": "jsx", ".tsx": "tsx",
            ".java": "java", ".cpp": "cpp", ".c": "c", ".h": "c", ".hpp": "cpp", ".cs": "csharp",
            ".go": "go", ".rs": "rust", ".rb": "ruby", ".php": "php", ".sh": "bash", ".ps1": "powershell",
            ".sql": "sql", ".html": "html", ".css": "css", ".json": "json", ".yaml": "yaml", ".yml": "yaml",
            ".xml": "xml", ".md": "markdown", ".txt": "text", ".toml": "toml", ".ini": "ini", ".bat": "batch",
        }
        return ext_to_lang.get(path.suffix.lower(), "text")

    def scan(self, force: bool = False) -> int:
        with self.lock:
            now = time.time()
            if not force and (now - self.last_scan) < self.scan_interval and self.file_index:
                return len(self.file_index)
            self.file_index.clear()
            count = 0
            try:
                for file_path in self.project_root.rglob("*"):
                    if not file_path.is_file():
                        continue
                    try:
                        rel_path = file_path.relative_to(self.project_root)
                    except Exception:
                        continue
                    rel_str = str(rel_path).replace("\\", "/")
                    if self._should_ignore(rel_str):
                        continue
                    try:
                        stat = file_path.stat()
                        # Skip very large files (>2MB) from index content reads by default
                        self.file_index[rel_str] = {
                            "size": stat.st_size,
                            "mtime": stat.st_mtime,
                            "language": self._get_language(file_path),
                            "abs_path": str(file_path),
                        }
                        count += 1
                    except Exception:
                        continue
                self.last_scan = now
            except Exception:
                pass
            return count

    def find_files(self, pattern: Optional[str] = None, language: Optional[str] = None, max_results: int = 500) -> List[Dict]:
        results: List[Dict] = []
        pat = (pattern or "").lower().strip()
        with self.lock:
            for rel_path, info in self.file_index.items():
                if language and info.get("language") != language:
                    continue
                if pat:
                    rp = rel_path.lower()
                    name = Path(rel_path).name.lower()
                    if pat not in rp and not fnmatch.fnmatch(name, f"*{pat}*") and not fnmatch.fnmatch(rp, f"*{pat}*"):
                        continue
                results.append({
                    "path": rel_path,
                    "size": info["size"],
                    "language": info["language"],
                    "abs_path": info["abs_path"],
                })
                if len(results) >= max_results:
                    break
        return results

    def read_file(self, rel_path: str) -> Optional[Tuple[str, str]]:
        rel_path = rel_path.replace("\\", "/").lstrip("/")
        cached = self.cache.get(rel_path)
        if cached is not None:
            with self.lock:
                language = self.file_index.get(rel_path, {}).get("language", "text")
            return (cached, language)
        with self.lock:
            info = self.file_index.get(rel_path)
            if not info:
                # allow direct read if file exists under root
                abs_candidate = (self.project_root / rel_path).resolve()
                try:
                    abs_candidate.relative_to(self.project_root)
                except Exception:
                    return None
                if not abs_candidate.is_file():
                    return None
                abs_path = str(abs_candidate)
                language = self._get_language(abs_candidate)
            else:
                abs_path = info["abs_path"]
                language = info["language"]
        try:
            with open(abs_path, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
            self.cache.put(rel_path, content)
            # ensure it's in index
            with self.lock:
                if rel_path not in self.file_index:
                    try:
                        p = Path(abs_path)
                        st = p.stat()
                        self.file_index[rel_path] = {"size": st.st_size, "mtime": st.st_mtime, "language": language, "abs_path": abs_path}
                    except Exception:
                        pass
            return (content, language)
        except Exception:
            return None

    def read_files_bulk(self, rel_paths: List[str], max_total_chars: int = 1_000_000) -> Dict[str, Tuple[str, str]]:
        results: Dict[str, Tuple[str, str]] = {}
        total_chars = 0
        for rel_path in rel_paths:
            if total_chars >= max_total_chars:
                break
            file_data = self.read_file(rel_path)
            if file_data:
                content, language = file_data
                remaining = max_total_chars - total_chars
                if len(content) > remaining:
                    content = content[:remaining] + "\n...[truncated]..."
                results[rel_path] = (content, language)
                total_chars += len(content)
        return results

    def get_stats(self) -> Dict:
        with self.lock:
            total_size = sum(f.get("size", 0) for f in self.file_index.values())
            languages: Dict[str, int] = {}
            for f in self.file_index.values():
                lang = f.get("language", "text")
                languages[lang] = languages.get(lang, 0) + 1
            return {
                "total_files": len(self.file_index),
                "total_size_kb": total_size // 1024,
                "languages": languages,
                "cache_size_mb": round(self.cache.current_bytes / (1024 * 1024), 2),
                "cache_items": len(self.cache.cache),
                "root": str(self.project_root),
            }
