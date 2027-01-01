import argparse
import json
import os
import queue
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

# ---------------------------------------------------------------------------
# Bootstrap: make the project root importable (so we can import src.*)
# ---------------------------------------------------------------------------


def _bootstrap_project_root() -> Path:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--project-root", default=os.environ.get("LOCAL_AI_PROJECT_ROOT", ""))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--models-dir", default=os.environ.get("MODELS_DIR", ""))
    parser.add_argument("--model-dirs", default=os.environ.get("MODELS_DIRS", ""))
    args, _ = parser.parse_known_args()

    root = Path(args.project_root).resolve() if args.project_root else Path.cwd().resolve()
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    # Expose parsed model dir config for later initialization.
    global _BOOTSTRAP_MODEL_DIRS
    dirs = []
    for raw in [args.model_dirs, args.models_dir]:
        if not raw:
            continue
        for part in str(raw).replace(";", ",").split(","):
            part = part.strip()
            if part:
                dirs.append(part)
    _BOOTSTRAP_MODEL_DIRS = dirs
    # Also add the extension backend dir's parent context not needed; project root is key.
    return root


_BOOTSTRAP_MODEL_DIRS: List[str] = []
PROJECT_ROOT = _bootstrap_project_root()

try:
    from fastapi import Body, FastAPI, HTTPException
    from fastapi.responses import JSONResponse, StreamingResponse
except Exception as e:
    print(
        "[ritai-backend] FastAPI is required. Install backend deps with:\n"
        "  pip install -r vscode-extension/backend/requirements.txt\n"
        f"Import error: {e}",
        file=sys.stderr,
    )
    sys.exit(1)

# Import project modules after sys.path is set up.
# Prefer bundled copies shipped with the extension (standalone mode), then fall back to project-root src/.
engine_import_error: Optional[str] = None
LocalAIEngine = None  # type: ignore
RECOMMENDED_MODELS = {}
get_local_models = lambda extra_dirs=None: []  # type: ignore
download_model = None  # type: ignore
extract_content = None  # type: ignore
ImageProcessor = None  # type: ignore
ProjectReader = None  # type: ignore
project_reader_error: Optional[str] = None

_backend_dir = Path(__file__).resolve().parent
if str(_backend_dir) not in sys.path:
    sys.path.insert(0, str(_backend_dir))

def _import_core():
    """Import engine/downloader/file_reader/helpers.

    Engine may fail (e.g. llama_cpp blocked) while the downloader, OCR reader,
    image processor and project reader still work.
    """
    _E = None
    _RM = {}
    _glm = lambda extra_dirs=None: []  # type: ignore
    _dm = None
    _ec = None
    _img = None
    _pr = None

    # Downloader + file reader + helpers (no llama_cpp dependency)
    for mod_prefix in ("ai_core", "src"):
        try:
            mod = __import__(f"{mod_prefix}.downloader", fromlist=["RECOMMENDED_MODELS", "get_local_models", "download_model"])
            _RM = getattr(mod, "RECOMMENDED_MODELS", {})
            _glm = getattr(mod, "get_local_models", _glm)
            _dm = getattr(mod, "download_model", None)
            break
        except Exception:
            continue
    for mod_prefix in ("ai_core", "src"):
        try:
            mod = __import__(f"{mod_prefix}.file_reader", fromlist=["extract_content"])
            _ec = getattr(mod, "extract_content", None)
            break
        except Exception:
            continue
    for mod_prefix in ("ai_core", "src"):
        try:
            mod = __import__(f"{mod_prefix}.image_processor", fromlist=["ImageProcessor"])
            _img = getattr(mod, "ImageProcessor", None)
            break
        except Exception:
            continue
    for mod_prefix in ("ai_core", "src"):
        try:
            mod = __import__(f"{mod_prefix}.project_reader", fromlist=["ProjectReader"])
            _pr = getattr(mod, "ProjectReader", None)
            break
        except Exception:
            continue

    # Engine (depends on llama_cpp native DLL)
    engine_errs = []
    for mod_prefix in ("ai_core", "src"):
        try:
            mod = __import__(f"{mod_prefix}.engine", fromlist=["LocalAIEngine"])
            _E = getattr(mod, "LocalAIEngine")
            engine_errs = []
            break
        except Exception as e:
            engine_errs.append(f"{mod_prefix}.engine: {e}")

    if _E is None and engine_errs:
        return None, _RM, _glm, _dm, _ec, _img, _pr, " | ".join(engine_errs)
    return _E, _RM, _glm, _dm, _ec, _img, _pr, None

(LocalAIEngine, RECOMMENDED_MODELS, get_local_models, download_model,
 extract_content, ImageProcessor, ProjectReader, _core_err) = _import_core()
if LocalAIEngine is None:
    engine_import_error = (
        f"Failed to import LocalAIEngine (llama.cpp backend). {_core_err}\n"
        "This is usually caused by a missing/broken llama-cpp-python install or a Windows policy blocking its DLL. "
        "Run 'Rit AI: Setup Environment' to install dependencies, or reinstall/allow llama-cpp-python."
    )
    print(f"[ritai-backend] {engine_import_error}", file=sys.stderr)

try:
    from ai_core import agent as ritai_agent
except Exception as _agent_err:
    ritai_agent = None  # type: ignore
    print(f"[ritai-backend] Agent module unavailable: {_agent_err}", file=sys.stderr)

app = FastAPI(title="Rit AI Backend", version="0.2.0")

engine = LocalAIEngine() if LocalAIEngine is not None else None
if engine is not None and _BOOTSTRAP_MODEL_DIRS:
    try:
        engine.set_model_dirs(_BOOTSTRAP_MODEL_DIRS)
    except Exception as e:
        print(f"[ritai-backend] Failed to apply model dirs: {e}", file=sys.stderr)
engine_lock = threading.Lock()
current_model_name: Optional[str] = None
active_stop_event: Optional[threading.Event] = None
active_stop_lock = threading.Lock()
active_extractions: Dict[str, threading.Event] = {}
active_extractions_lock = threading.Lock()
project_readers: Dict[str, Any] = {}
project_readers_lock = threading.Lock()

# File index (fast search/read for agent)
file_index = None
try:
    from ai_core.file_index import FileIndex as _FileIndex
    file_index = _FileIndex(str(PROJECT_ROOT), max_cache_mb=100)
    file_index.scan(force=True)
    print(f"[ritai-backend] File index ready: {file_index.get_stats().get('total_files', 0)} files")
except Exception as _fi_err:
    print(f"[ritai-backend] File index unavailable: {_fi_err}")
    file_index = None



def _sse(event: str, data: Dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _configured_model_dirs() -> List[str]:
    dirs: List[str] = []
    if engine is not None and hasattr(engine, "get_model_dirs"):
        try:
            dirs = list(engine.get_model_dirs())
        except Exception:
            dirs = []
    if not dirs:
        dirs = list(_BOOTSTRAP_MODEL_DIRS)
    return dirs


def _model_catalog() -> List[Dict[str, Any]]:
    local = set(get_local_models(_configured_model_dirs()))
    items: List[Dict[str, Any]] = []
    for key, info in RECOMMENDED_MODELS.items():
        filename = info.get("filename")
        downloaded = filename in local
        # Derive a friendly size/category label from the key when possible
        size_label = ""
        if "(" in key and ")" in key:
            # e.g. "Qwen2.5-1.5B-Instruct (986 MB - RECOMMENDED...)"
            inner = key.split("(", 1)[1].rsplit(")", 1)[0]
            size_label = inner
        items.append(
            {
                "key": key,
                "filename": filename,
                "url": info.get("url"),
                "sizeLabel": size_label,
                "category": "",
                "downloaded": downloaded,
                "mmproj": bool(info.get("mmproj_filename")),
            }
        )

    # Include any local models not in the curated catalog
    known_files = {v.get("filename") for v in RECOMMENDED_MODELS.values()}
    for filename in sorted(local):
        if filename in known_files:
            continue
        items.append(
            {
                "key": filename,
                "filename": filename,
                "url": None,
                "sizeLabel": "local file",
                "category": "local",
                "downloaded": True,
                "mmproj": False,
            }
        )
    return items


def _status_payload() -> Dict[str, Any]:
    fi_stats = {}
    try:
        if file_index is not None:
            fi_stats = file_index.get_stats()
    except Exception:
        fi_stats = {}
    return {
        "ok": engine_import_error is None,
        "modelLoaded": bool(engine is not None and getattr(engine, "model", None) is not None),
        "currentModel": current_model_name,
        "modelsDir": os.getenv("MODELS_DIR", "models"),
        "modelDirs": _configured_model_dirs(),
        "models": get_local_models(_configured_model_dirs()),
        "hasMmproj": bool(getattr(engine, "has_mmproj", False)),
        "projectRoot": str(PROJECT_ROOT),
        "engineError": engine_import_error,
        "fileIndexReady": file_index is not None,
        "fileIndexFiles": int(fi_stats.get("total_files", 0) or 0),
        "performance": (getattr(engine, "last_optimization", {}) if engine is not None else {}),
    }


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"ok": True}


@app.get("/status")
def status() -> Dict[str, Any]:
    return _status_payload()


@app.get("/models")
def models() -> Dict[str, Any]:
    return {"models": _model_catalog(), "currentModel": current_model_name, "modelDirs": _configured_model_dirs()}


@app.post("/models/refresh")
def models_refresh() -> Dict[str, Any]:
    return {"models": get_local_models(_configured_model_dirs())}


@app.get("/models/dirs")
def models_dirs() -> Dict[str, Any]:
    return {"modelDirs": _configured_model_dirs()}


@app.post("/models/dirs")
def models_dirs_set(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    dirs = (payload or {}).get("dirs")
    if dirs is None:
        dirs = (payload or {}).get("modelDirs")
    if isinstance(dirs, str):
        dirs = [p for p in dirs.replace(";", ",").split(",") if p.strip()]
    if not isinstance(dirs, list):
        raise HTTPException(status_code=400, detail="Missing 'dirs' (list of directory paths)")

    cleaned = [str(d).strip() for d in dirs if str(d).strip()]
    if engine is not None and hasattr(engine, "set_model_dirs"):
        engine.set_model_dirs(cleaned)
    else:
        global _BOOTSTRAP_MODEL_DIRS
        _BOOTSTRAP_MODEL_DIRS = cleaned
    return {"ok": True, "modelDirs": _configured_model_dirs()}


@app.post("/models/load")
def models_load(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    global current_model_name
    if engine is None:
        raise HTTPException(status_code=500, detail=engine_import_error or "Engine is not available.")
    filename = (payload or {}).get("filename")
    if not filename or not isinstance(filename, str):
        raise HTTPException(status_code=400, detail="Missing 'filename'")

    gpu_layers = (payload or {}).get("gpuLayers")
    if gpu_layers is None:
        gpu_layers = (payload or {}).get("gpu_layers")
    n_ctx = (payload or {}).get("nCtx") or (payload or {}).get("n_ctx")
    load_kwargs = {}
    if gpu_layers is not None:
        try:
            load_kwargs["gpu_layers"] = int(gpu_layers)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid 'gpuLayers'")
    if n_ctx is not None:
        try:
            load_kwargs["n_ctx"] = int(n_ctx)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid 'nCtx'")

    with engine_lock:
        try:
            engine.load_model(filename, **load_kwargs)
            current_model_name = filename
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))

    return {
        "ok": True,
        "currentModel": current_model_name,
        "gpuActive": bool(getattr(engine, "active_gpu_layers", 0) != 0),
        "activeGpuLayers": int(getattr(engine, "active_gpu_layers", 0) or 0),
        "optimization": getattr(engine, "last_optimization", {}),
    }


@app.post("/models/download")
def models_download(payload: Dict[str, Any] = Body(...)):
    if download_model is None:
        raise HTTPException(status_code=500, detail="Downloader is not available (backend import error).")
    key = (payload or {}).get("key")
    if not key or not isinstance(key, str):
        raise HTTPException(status_code=400, detail="Missing 'key'")

    if key not in RECOMMENDED_MODELS:
        raise HTTPException(status_code=404, detail=f"Unknown model key: {key}")

    target_dir = (payload or {}).get("target_dir")
    if not target_dir:
        dirs = _configured_model_dirs()
        target_dir = dirs[0] if dirs else os.getenv("MODELS_DIR", "models")

    q: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
    stop_event = threading.Event()

    def progress_cb(percent: float, downloaded: int = 0, total: int = 0, speed: float = 0, eta: float = 0, status: str = ""):
        q.put(
            {
                "event": "progress",
                "percent": float(percent),
                "downloaded": downloaded,
                "total": total,
                "speed": _format_speed(speed),
                "eta": _format_eta(eta),
                "status": status or "downloading",
            }
        )

    def worker():
        try:
            download_model(key, progress_callback=progress_cb, stop_event=stop_event, target_dir=target_dir)
            if stop_event.is_set():
                q.put({"event": "error", "message": "Download cancelled"})
            else:
                q.put({"event": "done", "ok": True})
        except Exception as e:
            q.put({"event": "error", "message": str(e)})
        finally:
            q.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def stream():
        while True:
            item = q.get()
            if item is None:
                break
            event = item.pop("event")
            yield _sse(event, item)

    return StreamingResponse(stream(), media_type="text/event-stream")


def _get_project_reader(root: Optional[str] = None):
    if ProjectReader is None:
        raise HTTPException(status_code=500, detail="Project reader is not available.")
    root_path = str(Path(root or PROJECT_ROOT).expanduser().resolve())
    with project_readers_lock:
        reader = project_readers.get(root_path)
        if reader is None or str(reader.root_path) != root_path:
            try:
                reader = ProjectReader(root_path)
            except Exception as e:
                raise HTTPException(status_code=400, detail=str(e))
            project_readers[root_path] = reader
        return reader


def _normalize_image_result(result: Dict[str, Any]) -> Dict[str, Any]:
    """Return the image operation result.

    ``output_path`` is kept so the extension can send the optimized image to
    ``/chat``; the webview only displays ``thumbnail_data_url``.
    """
    return result


@app.post("/files/cancel")
def files_cancel(payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    job_id = (payload or {}).get("job_id")
    with active_extractions_lock:
        if job_id:
            ev = active_extractions.get(str(job_id))
            if ev is not None:
                ev.set()
        else:
            for ev in active_extractions.values():
                ev.set()
    return {"ok": True}



@app.get("/performance")
def performance_info() -> Dict[str, Any]:
    try:
        from ai_core.model_optimizer import get_performance_report
        return {"ok": True, **get_performance_report(), "modelOptimization": getattr(engine, "last_optimization", {})}
    except Exception as e:
        return {"ok": False, "error": str(e)}


@app.post("/file-index/scan")
def file_index_scan(payload: Dict[str, Any] = Body(default={})):
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    force = bool((payload or {}).get("force", False))
    count = file_index.scan(force=force)
    return {"ok": True, "filesIndexed": count, "stats": file_index.get_stats()}


@app.post("/file-index/find")
def file_index_find(payload: Dict[str, Any] = Body(default={})):
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    pattern = (payload or {}).get("pattern")
    language = (payload or {}).get("language")
    max_results = int((payload or {}).get("maxResults") or (payload or {}).get("max_results") or 500)
    max_results = max(1, min(max_results, 5000))
    files = file_index.find_files(pattern=pattern, language=language, max_results=max_results)
    # Return lightweight payload (no abs_path)
    out = [{"path": f["path"], "size": f["size"], "language": f["language"]} for f in files]
    return {"ok": True, "files": out, "count": len(out)}


@app.post("/file-index/read")
def file_index_read(payload: Dict[str, Any] = Body(...)):
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    rel_path = (payload or {}).get("path")
    if not rel_path or not isinstance(rel_path, str):
        raise HTTPException(status_code=400, detail="Missing 'path'")
    result = file_index.read_file(rel_path)
    if result is None:
        raise HTTPException(status_code=404, detail=f"File not found: {rel_path}")
    content, language = result
    return {"ok": True, "path": rel_path.replace("\\", "/"), "content": content, "language": language, "lines": content.count("\n") + 1}


@app.post("/file-index/read-bulk")
def file_index_read_bulk(payload: Dict[str, Any] = Body(...)):
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    paths = (payload or {}).get("paths") or []
    if not isinstance(paths, list):
        raise HTTPException(status_code=400, detail="'paths' must be a list")
    max_total_chars = int((payload or {}).get("maxTotalChars") or (payload or {}).get("max_total_chars") or 1000000)
    max_total_chars = max(1000, min(max_total_chars, 4000000))
    cleaned = [str(p) for p in paths if isinstance(p, str) and p.strip()]
    data = file_index.read_files_bulk(cleaned, max_total_chars=max_total_chars)
    files = []
    total_chars = 0
    for p, (content, language) in data.items():
        files.append({"path": p, "content": content, "language": language, "lines": content.count("\n") + 1, "size": len(content)})
        total_chars += len(content)
    missing = [p for p in cleaned if p.replace("\\", "/").lstrip("/") not in data]
    return {"ok": True, "files": files, "totalChars": total_chars, "missing": missing}


@app.post("/file-index/stats")
def file_index_stats(payload: Dict[str, Any] = Body(default={})):
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    return {"ok": True, "stats": file_index.get_stats()}


@app.post("/file-index/resolve")
def file_index_resolve(payload: Dict[str, Any] = Body(default={})):
    """Resolve relevant files for a natural-language task without manual selection."""
    if file_index is None:
        raise HTTPException(status_code=503, detail="File index is not available.")
    task = str((payload or {}).get("task") or "").strip()
    entry_files = (payload or {}).get("entryFiles") or (payload or {}).get("entry_files") or []
    max_files = int((payload or {}).get("maxFiles") or (payload or {}).get("max_files") or 20)
    max_files = max(1, min(max_files, 200))
    language = (payload or {}).get("language")
    # Tokenize task into simple keywords
    import re as _re
    words = [w.lower() for w in _re.findall(r"[A-Za-z0-9_./-]{3,}", task)]
    # prioritize common code-relevant words
    stop = {"the","and","for","with","this","that","from","into","fix","bug","code","file","files","update","change","make","please","add","implement","issue","error"}
    keywords = [w for w in words if w not in stop][:8]
    scored = {}
    # Seed from entry files
    for p in entry_files if isinstance(entry_files, list) else []:
        if isinstance(p, str) and p.strip():
            scored[p.replace("\\", "/").lstrip("/")] = 100
    # Keyword search
    for kw in keywords:
        for f in file_index.find_files(pattern=kw, language=language, max_results=200):
            p = f["path"]
            score = scored.get(p, 0)
            name = Path(p).name.lower()
            if kw.lower() in name:
                score += 10
            else:
                score += 3
            scored[p] = score
    # If no keywords, return recent-ish top files by language
    if not scored:
        for f in file_index.find_files(pattern=None, language=language, max_results=max_files):
            scored[f["path"]] = 1
    ranked = sorted(scored.items(), key=lambda kv: (-kv[1], kv[0]))[:max_files]
    files = []
    for p, score in ranked:
        info = file_index.read_file(p)
        lang = info[1] if info else "text"
        files.append({"path": p, "score": score, "language": lang})
    return {"ok": True, "files": files, "keywords": keywords, "count": len(files)}

@app.post("/files/extract")
def files_extract(payload: Dict[str, Any] = Body(...)):
    """Extract text from a document/image with real-time SSE progress."""
    if extract_content is None:
        raise HTTPException(status_code=500, detail="File reader is not available.")

    file_path = (payload or {}).get("file_path")
    if not isinstance(file_path, str) or not file_path.strip():
        raise HTTPException(status_code=400, detail="Missing 'file_path'")
    p = Path(file_path).expanduser()
    if not p.exists() or not p.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {p}")

    job_id = str((payload or {}).get("job_id") or f"extract_{int(time.time() * 1000)}")
    stop_event = threading.Event()
    with active_extractions_lock:
        active_extractions[job_id] = stop_event

    q: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()

    def progress_cb(percent: float, stage: str = ""):
        q.put({"event": "progress", "percent": float(percent), "stage": str(stage or "")})

    def worker():
        started = time.time()
        try:
            result = extract_content(p, progress_callback=progress_cb, stop_event=stop_event)
            if stop_event.is_set():
                q.put({"event": "cancelled", "message": "Extraction cancelled."})
                return
            if isinstance(result, dict):
                text = result.get("text", "")
                kind = result.get("kind", "text")
                meta = result.get("meta", {})
            elif isinstance(result, tuple):
                text = result[0] if result else ""
                kind = "text"
                meta = result[1] if len(result) > 1 else {}
            else:
                text = str(result or "")
                kind = "text"
                meta = {}
            try:
                import ai_core.file_reader as _fr
                ocr_error = getattr(_fr, "_LAST_OCR_ERROR", None)
            except Exception:
                ocr_error = None
            q.put({
                "event": "complete",
                "kind": str(kind),
                "text": str(text),
                "meta": meta if isinstance(meta, dict) else {},
                "file_name": p.name,
                "file_size_bytes": p.stat().st_size,
                "extraction_time_ms": int((time.time() - started) * 1000),
                "ocr_error": ocr_error,
            })
        except Exception as e:
            if stop_event.is_set():
                q.put({"event": "cancelled", "message": "Extraction cancelled."})
            else:
                name = type(e).__name__
                if name == "FileTooLargeError":
                    q.put({"event": "error", "message": str(e)})
                elif name == "ScanCancelled":
                    q.put({"event": "cancelled", "message": "Extraction cancelled."})
                else:
                    q.put({"event": "error", "message": f"Extraction failed: {e}"})
        finally:
            with active_extractions_lock:
                active_extractions.pop(job_id, None)
            q.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def stream():
        while True:
            item = q.get()
            if item is None:
                break
            event = item.pop("event")
            yield _sse(event, item)

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.post("/images/metadata")
def images_metadata(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    if ImageProcessor is None:
        raise HTTPException(status_code=500, detail="Image processor is not available.")
    image_path = (payload or {}).get("image_path") or (payload or {}).get("file_path")
    if not isinstance(image_path, str) or not image_path.strip():
        raise HTTPException(status_code=400, detail="Missing 'image_path'")
    try:
        return ImageProcessor.get_metadata(
            image_path,
            include_ocr=bool((payload or {}).get("include_ocr", True)),
            include_thumbnail=bool((payload or {}).get("include_thumbnail", True)),
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/images/compress")
def images_compress(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    if ImageProcessor is None:
        raise HTTPException(status_code=500, detail="Image processor is not available.")
    image_path = (payload or {}).get("image_path") or (payload or {}).get("file_path")
    if not isinstance(image_path, str) or not image_path.strip():
        raise HTTPException(status_code=400, detail="Missing 'image_path'")
    try:
        result = ImageProcessor.compress_for_llm(
            image_path,
            target_tokens=int((payload or {}).get("target_tokens", 500)),
            quality=int((payload or {}).get("quality", 75)),
            max_dimension=(payload or {}).get("max_dimension"),
        )
        return _normalize_image_result(result)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/images/resize")
def images_resize(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    if ImageProcessor is None:
        raise HTTPException(status_code=500, detail="Image processor is not available.")
    image_path = (payload or {}).get("image_path") or (payload or {}).get("file_path")
    if not isinstance(image_path, str) or not image_path.strip():
        raise HTTPException(status_code=400, detail="Missing 'image_path'")
    try:
        result = ImageProcessor.resize(
            image_path,
            width=(payload or {}).get("width"),
            height=(payload or {}).get("height"),
            quality=int((payload or {}).get("quality", 85)),
        )
        return _normalize_image_result(result)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/images/convert")
def images_convert(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    if ImageProcessor is None:
        raise HTTPException(status_code=500, detail="Image processor is not available.")
    image_path = (payload or {}).get("image_path") or (payload or {}).get("file_path")
    if not isinstance(image_path, str) or not image_path.strip():
        raise HTTPException(status_code=400, detail="Missing 'image_path'")
    try:
        result = ImageProcessor.convert_format(
            image_path,
            target_format=str((payload or {}).get("target_format", "webp")),
            quality=int((payload or {}).get("quality", 85)),
        )
        return _normalize_image_result(result)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/project/scan")
def project_scan(payload: Dict[str, Any] = Body(default={})) -> Dict[str, Any]:
    root = (payload or {}).get("root") or (payload or {}).get("root_path")
    max_files = int((payload or {}).get("max_files", 500))
    try:
        return _get_project_reader(root).scan_tree(max_files=max(1, min(2000, max_files)))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/project/files")
def project_files(file_type: Optional[str] = None, root: Optional[str] = None, max_files: int = 500) -> Dict[str, Any]:
    try:
        files = _get_project_reader(root).get_files(file_type=file_type, max_files=max(1, min(2000, max_files)))
        return {"files": files, "count": len(files)}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/project/read")
def project_read(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    root = (payload or {}).get("root") or (payload or {}).get("root_path")
    files = (payload or {}).get("files") or []
    if not isinstance(files, list):
        raise HTTPException(status_code=400, detail="Missing 'files' (list of relative paths)")
    try:
        return _get_project_reader(root).read_files(files)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/project/info")
def project_info(root: Optional[str] = None) -> Dict[str, Any]:
    try:
        return _get_project_reader(root).get_project_info()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/chat/stop")
def chat_stop() -> Dict[str, Any]:
    global active_stop_event
    with active_stop_lock:
        if active_stop_event is not None:
            active_stop_event.set()
    return {"ok": True}


@app.post("/chat")
def chat(payload: Dict[str, Any] = Body(...)):
    global active_stop_event

    if engine is None:
        raise HTTPException(status_code=500, detail=engine_import_error or "Engine is not available.")
    if engine.model is None:
        raise HTTPException(status_code=400, detail="No model loaded. Load a model first.")

    messages = payload.get("messages") or []
    if isinstance(messages, str):
        messages = [{"role": "user", "content": messages}]
    if not isinstance(messages, list) or not messages:
        raise HTTPException(status_code=400, detail="Missing 'messages'")

    max_tokens = int(payload.get("max_tokens", 1024))
    temperature = float(payload.get("temperature", 0.2))
    stream = bool(payload.get("stream", True))
    document_text = payload.get("document_text")
    document_name = payload.get("document_name")
    image_path = payload.get("image_path")

    # Resolve document context
    document_chunks: Optional[List[str]] = None
    resolved_image_path: Optional[str] = None

    if image_path and isinstance(image_path, str) and Path(image_path).exists():
        resolved_image_path = image_path

    if isinstance(document_text, str) and document_text.startswith("__FILE_PATH__:"):
        file_path = document_text[len("__FILE_PATH__:"):]
        extracted = _extract_file_text(file_path)
        if extracted:
            document_chunks = engine.chunk_document(extracted)
            if not document_name:
                document_name = Path(file_path).name
            # If it's an image and we don't have image_path, set it for vision models
            ext = Path(file_path).suffix.lower()
            if resolved_image_path is None and ext in {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}:
                resolved_image_path = file_path
    elif isinstance(document_text, str) and document_text.strip():
        document_chunks = engine.chunk_document(document_text)

    # If an image is attached and we can extract text, provide it as doc chunks too (helps non-vision models)
    if resolved_image_path and not document_chunks:
        extracted = _extract_file_text(resolved_image_path)
        if extracted:
            document_chunks = engine.chunk_document(extracted)

    stop_event = threading.Event()
    with active_stop_lock:
        active_stop_event = stop_event

    if not stream:
        try:
            with engine_lock:
                full_text, usage = engine.generate_response(
                    messages=messages,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    stream_callback=None,
                    stop_event=stop_event,
                    format_prompt=True,
                    image_path=resolved_image_path,
                    document_chunks=document_chunks,
                    document_name=document_name,
                )
            return {"text": full_text, "usage": usage}
        except Exception as e:
            raise HTTPException(status_code=500, detail=str(e))

    q: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()

    def on_chunk(text: str):
        q.put({"event": "chunk", "text": text})

    def on_status(msg: str):
        q.put({"event": "status", "message": msg})

    def worker():
        try:
            with engine_lock:
                full_text, usage = engine.generate_response(
                    messages=messages,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    stream_callback=on_chunk,
                    stop_event=stop_event,
                    format_prompt=True,
                    image_path=resolved_image_path,
                    document_chunks=document_chunks,
                    document_name=document_name,
                    status_callback=on_status,
                )
            q.put({"event": "done", "usage": usage, "text_len": len(full_text or "")})
        except Exception as e:
            q.put({"event": "error", "message": str(e)})
        finally:
            q.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def stream_gen():
        while True:
            item = q.get()
            if item is None:
                break
            event = item.pop("event")
            yield _sse(event, item)

    return StreamingResponse(stream_gen(), media_type="text/event-stream")


# ---------------------------------------------------------------------------
# Rit AI Coding Agent endpoints
# ---------------------------------------------------------------------------

def _agent_guard():
    if ritai_agent is None:
        raise HTTPException(status_code=500, detail="Rit AI agent module is unavailable.")
    if engine is None or getattr(engine, "model", None) is None:
        raise HTTPException(status_code=400, detail="No model loaded. Load a local model first.")


@app.post("/agent/run")
def agent_run(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    """Run a coding-agent operation against the loaded local model."""
    _agent_guard()
    operation = str(payload.get("operation") or "code-review")
    allowed = {
        "generate-code", "refactor-code", "analyze-bugs", "generate-tests",
        "generate-documentation", "security-analysis", "performance-analysis",
        "code-review", "project-analysis", "apply-changes",
    }
    if operation not in allowed:
        raise HTTPException(status_code=400, detail=f"Unknown agent operation: {operation}")
    try:
        max_tokens = int(payload.get("max_tokens", 2048))
        temperature = float(payload.get("temperature", 0.2))
        return ritai_agent.run_agent(engine, engine_lock, operation, payload, max_tokens, temperature)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/agent/apply-changes")
def agent_apply_changes(payload: Dict[str, Any] = Body(...)) -> Dict[str, Any]:
    """Validate and atomically apply file changes inside the current project."""
    if ritai_agent is None:
        raise HTTPException(status_code=500, detail="Rit AI agent module is unavailable.")
    changes = payload.get("changes") or []
    project_root = str(payload.get("project_root") or PROJECT_ROOT)
    try:
        return ritai_agent.apply_changes(changes, project_root)
    except ValueError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/shutdown")
def shutdown() -> Dict[str, Any]:
    # Best-effort: allow the process to exit cleanly.
    def _exit():
        time.sleep(0.2)
        os._exit(0)

    threading.Thread(target=_exit, daemon=True).start()
    return {"ok": True}


def _extract_file_text(file_path: str) -> str:
    p = Path(file_path)
    if not p.exists() or not p.is_file():
        return ""
    # Prefer the bundled rich extractor (PDF/DOCX/OCR) when available
    if extract_content is not None:
        try:
            result = extract_content(p, stop_event=None, progress_callback=None)
            if isinstance(result, dict):
                content = result.get("text", "")
            elif isinstance(result, tuple):
                # Alternate extractor signature: (content, metadata)
                content = result[0] if result else ""
            else:
                content = result
            if isinstance(content, str) and content.strip():
                return content
        except Exception as e:
            print(f"[ritai-backend] File extraction failed for '{p.name}': {e}", file=sys.stderr)
    # Fallback: plain text read
    try:
        return p.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return ""


def _format_speed(speed_bytes_per_sec: float) -> str:
    if not speed_bytes_per_sec or speed_bytes_per_sec <= 0:
        return ""
    units = ["B/s", "KB/s", "MB/s", "GB/s"]
    v = float(speed_bytes_per_sec)
    i = 0
    while v >= 1024 and i < len(units) - 1:
        v /= 1024
        i += 1
    return f"{v:.1f} {units[i]}"


def _format_eta(seconds: float) -> str:
    if not seconds or seconds <= 0 or seconds == float("inf"):
        return ""
    s = int(seconds)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{h}h {m}m"
    if m > 0:
        return f"{m}m {s}s"
    return f"{s}s"


def main() -> None:
    parser = argparse.ArgumentParser(description="Rit AI backend server for the VS Code extension")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--project-root", default=str(PROJECT_ROOT))
    parser.add_argument("--models-dir", default=os.environ.get("MODELS_DIR", ""))
    parser.add_argument("--model-dirs", default=os.environ.get("MODELS_DIRS", ""))
    args = parser.parse_args()

    # Ensure project root on sys.path (in case main() is called differently)
    root = Path(args.project_root).resolve()
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

    # Apply model dirs if provided (also covers direct main() invocation).
    dirs: List[str] = []
    for raw in [args.model_dirs, args.models_dir]:
        if not raw:
            continue
        for part in str(raw).replace(";", ",").split(","):
            part = part.strip()
            if part:
                dirs.append(part)
    if dirs and engine is not None and hasattr(engine, "set_model_dirs"):
        try:
            engine.set_model_dirs(dirs)
        except Exception as e:
            print(f"[ritai-backend] Failed to apply model dirs: {e}", file=sys.stderr)

    import uvicorn

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
