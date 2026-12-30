"""Local image metadata, preview and manipulation helpers (no online APIs).

Used by the VS Code extension to let users attach images to chat, see their
metadata/OCR text, and optimize them before sending to a local LLM.
"""

import base64
import io
import os
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}
OUTPUT_DIR = Path(tempfile.gettempdir()) / "local-ai-image-outputs"
MAX_INPUT_SIZE_MB = int(os.getenv("MAX_FILE_SIZE_MB", "25"))
MAX_INPUT_SIZE_BYTES = MAX_INPUT_SIZE_MB * 1024 * 1024


class ImageProcessingError(Exception):
    """Raised when an image cannot be processed."""


def _ensure_output_dir() -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    return OUTPUT_DIR


def _to_data_url(data: bytes, image_format: str) -> str:
    mime = {
        "JPEG": "image/jpeg",
        "JPG": "image/jpeg",
        "PNG": "image/png",
        "WEBP": "image/webp",
        "BMP": "image/bmp",
        "TIFF": "image/tiff",
    }.get(image_format.upper(), "image/png")
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def _save_with_quality(img, path: Path, image_format: str, quality: int) -> None:
    fmt = image_format.upper()
    save_kwargs: Dict[str, Any] = {}
    if fmt in {"JPEG", "JPG", "WEBP"}:
        save_kwargs["quality"] = max(1, min(100, int(quality)))
        if img.mode not in {"RGB", "L"}:
            img = img.convert("RGB")
    elif fmt == "PNG":
        save_kwargs["optimize"] = True
    target = path if hasattr(path, "write") else str(path)
    img.save(target, format=image_format, **save_kwargs)


def _estimate_tokens(width: int, height: int) -> int:
    """Rough estimate of vision tokens for an image at the given size."""
    # Approximate common vision-encoder tiling (~1 token per 28x28 patch, capped).
    patches = max(1, ((width + 27) // 28) * ((height + 27) // 28))
    return max(64, min(4096, int(patches * 0.85)))


def _ocr_text(path: Path) -> Tuple[str, Optional[str]]:
    """Best-effort local OCR; never fails the image operation."""
    try:
        from . import file_reader
        from PIL import Image

        file_reader._LAST_OCR_ERROR = None
        with Image.open(path) as img:
            text = file_reader._ocr_image(img)
        return text, getattr(file_reader, "_LAST_OCR_ERROR", None)
    except Exception as exc:
        return "", f"OCR unavailable: {exc}"


def _validate_image(path) -> Path:
    p = Path(path)
    if not p.exists() or not p.is_file():
        raise ImageProcessingError(f"Image not found: {p}")
    size = p.stat().st_size
    if size > MAX_INPUT_SIZE_BYTES:
        raise ImageProcessingError(
            f"'{p.name}' is {size / (1024 * 1024):.1f} MB, exceeding the {MAX_INPUT_SIZE_MB} MB limit."
        )
    if p.suffix.lower() not in IMAGE_EXTENSIONS:
        raise ImageProcessingError(f"Unsupported image format: {p.suffix or '(none)'}")
    return p


def _dominant_colors(img, count: int = 5):
    try:
        small = img.convert("RGB").resize((64, 64))
        colors = small.getcolors(64 * 64) or []
        colors.sort(reverse=True)
        return ["#%02X%02X%02X" % rgb for _, rgb in colors[:count]]
    except Exception:
        return []


def make_thumbnail(path, max_dim: int = 360, ocr: bool = False) -> Dict[str, Any]:
    """Return a small data URL preview plus metadata for the webview."""
    p = _validate_image(path)
    from PIL import Image

    with Image.open(p) as img:
        width, height = img.size
        fmt = (img.format or p.suffix.upper().lstrip(".")).upper()
        scale = min(1.0, float(max_dim) / max(width, height))
        thumb = img.copy()
        if scale < 1.0:
            thumb = thumb.resize(
                (max(1, int(width * scale)), max(1, int(height * scale))),
                Image.Resampling.LANCZOS if hasattr(Image, "Resampling") else Image.LANCZOS,
            )
        if fmt not in {"PNG", "JPEG", "WEBP"} or thumb.mode not in {"RGB", "L"}:
            thumb = thumb.convert("RGB")
            fmt = "JPEG"
        buf = io.BytesIO()
        _save_with_quality(thumb, buf, fmt, 80)
        data_url = _to_data_url(buf.getvalue(), fmt)

        result: Dict[str, Any] = {
            "filename": p.name,
            "format": fmt,
            "dimensions": {"width": width, "height": height},
            "file_size_kb": round(p.stat().st_size / 1024, 1),
            "thumbnail_data_url": data_url,
        }
        if ocr:
            text, ocr_error = _ocr_text(p)
            result["ocr_text"] = text
            result["ocr_error"] = ocr_error

        thumb.close()
    return result


def get_metadata(path, include_ocr: bool = True, include_thumbnail: bool = True) -> Dict[str, Any]:
    """Extract image metadata, optional OCR text and a webview thumbnail."""
    p = _validate_image(path)
    from PIL import Image

    with Image.open(p) as img:
        width, height = img.size
        fmt = (img.format or p.suffix.upper().lstrip(".")).upper()
        dpi = img.info.get("dpi")
        result: Dict[str, Any] = {
            "filename": p.name,
            "format": fmt,
            "dimensions": {"width": width, "height": height},
            "file_size_kb": round(p.stat().st_size / 1024, 1),
            "dpi": {"x": round(dpi[0], 1), "y": round(dpi[1], 1)} if dpi else None,
            "has_alpha": "A" in img.getbands() or "transparency" in img.info,
            "detected_colors": _dominant_colors(img),
            "estimated_tokens": _estimate_tokens(width, height),
        }
        if include_ocr:
            text, ocr_error = _ocr_text(p)
            result["ocr_text"] = text
            result["ocr_error"] = ocr_error
        if include_thumbnail:
            thumb = img.copy()
            thumb.thumbnail((360, 360))
            t_fmt = fmt if fmt in {"PNG", "JPEG", "WEBP"} else "JPEG"
            if t_fmt != "PNG" and thumb.mode not in {"RGB", "L"}:
                thumb = thumb.convert("RGB")
            buf = io.BytesIO()
            _save_with_quality(thumb, buf, t_fmt, 80)
            result["thumbnail_data_url"] = _to_data_url(buf.getvalue(), t_fmt)
            thumb.close()
    return result


def _output_path(prefix: str, ext: str) -> Path:
    return _ensure_output_dir() / f"{prefix}_{int(time.time() * 1000)}_{os.getpid()}.{ext.lstrip('.')}"


def resize(path, width: Optional[int] = None, height: Optional[int] = None,
           quality: int = 85, include_thumbnail: bool = True) -> Dict[str, Any]:
    """Resize an image, maintaining aspect ratio when only one dimension is given."""
    from PIL import Image

    p = _validate_image(path)
    width = int(width) if width else None
    height = int(height) if height else None
    if not width and not height:
        raise ImageProcessingError("Provide at least one of 'width' or 'height'.")
    width = max(1, min(width or 10000, 10000))
    height = max(1, min(height or 10000, 10000))

    with Image.open(p) as img:
        orig_w, orig_h = img.size
        fmt = (img.format or p.suffix.upper().lstrip(".")).upper()
        if width and height:
            scale = min(width / orig_w, height / orig_h)
            new_w, new_h = max(1, int(orig_w * scale)), max(1, int(orig_h * scale))
        elif width:
            new_w = width
            new_h = max(1, int(orig_h * (width / orig_w)))
        else:
            new_h = height
            new_w = max(1, int(orig_w * (height / orig_h)))

        out_fmt = fmt if fmt in {"JPEG", "PNG", "WEBP"} else "PNG"
        out_ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[out_fmt]
        out_path = _output_path("resized", out_ext)
        resized = img.resize((new_w, new_h), Image.Resampling.LANCZOS if hasattr(Image, "Resampling") else Image.LANCZOS)
        _save_with_quality(resized, out_path, out_fmt, quality)
        resized.close()

        result: Dict[str, Any] = {
            "output_path": str(out_path),
            "format": out_fmt,
            "original_size": {"width": orig_w, "height": orig_h},
            "new_size": {"width": new_w, "height": new_h},
            "file_size_original_kb": round(p.stat().st_size / 1024, 1),
            "file_size_new_kb": round(out_path.stat().st_size / 1024, 1),
            "estimated_tokens": _estimate_tokens(new_w, new_h),
        }
        if include_thumbnail:
            result["thumbnail_data_url"] = make_thumbnail(out_path, ocr=False)["thumbnail_data_url"]
    return result


def compress_for_llm(path, target_tokens: int = 500, quality: int = 75,
                     max_dimension: Optional[int] = None, include_thumbnail: bool = True) -> Dict[str, Any]:
    """Compress and resize an image so it fits efficiently in LLM context."""
    from PIL import Image

    p = _validate_image(path)
    target_tokens = max(64, min(4096, int(target_tokens)))
    # Derive a target side length from the token budget (roughly 28px per patch).
    if max_dimension is None:
        max_dimension = max(256, min(1536, int((target_tokens ** 0.5) * 22)))

    with Image.open(p) as img:
        orig_w, orig_h = img.size
        scale = min(1.0, float(max_dimension) / max(orig_w, orig_h))
        new_w, new_h = max(1, int(orig_w * scale)), max(1, int(orig_h * scale))
        out_path = _output_path("llm", "jpg")
        out = img.convert("RGB") if img.mode not in {"RGB", "L"} else img.copy()
        if scale < 1.0:
            out = out.resize((new_w, new_h), Image.Resampling.LANCZOS if hasattr(Image, "Resampling") else Image.LANCZOS)
        _save_with_quality(out, out_path, "JPEG", quality)
        out.close()

        result: Dict[str, Any] = {
            "output_path": str(out_path),
            "format": "JPEG",
            "original_size": {"width": orig_w, "height": orig_h},
            "new_size": {"width": new_w, "height": new_h},
            "file_size_original_kb": round(p.stat().st_size / 1024, 1),
            "file_size_new_kb": round(out_path.stat().st_size / 1024, 1),
            "target_tokens": target_tokens,
            "estimated_tokens": _estimate_tokens(new_w, new_h),
        }
        if include_thumbnail:
            result["thumbnail_data_url"] = make_thumbnail(out_path, ocr=False)["thumbnail_data_url"]
    return result


def convert_format(path, target_format: str = "webp", quality: int = 85,
                   include_thumbnail: bool = True) -> Dict[str, Any]:
    """Convert an image to PNG, JPEG, WEBP or BMP."""
    from PIL import Image

    p = _validate_image(path)
    target = str(target_format or "").strip().upper().replace(".", "")
    aliases = {"JPG": "JPEG"}
    target = aliases.get(target, target)
    if target not in {"JPEG", "PNG", "WEBP", "BMP"}:
        raise ImageProcessingError(f"Unsupported target format: {target_format}")

    ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "BMP": "bmp"}[target]
    out_path = _output_path("converted", ext)
    with Image.open(p) as img:
        orig_w, orig_h = img.size
        out = img.copy()
        _save_with_quality(out, out_path, target, quality)
        out.close()

        result: Dict[str, Any] = {
            "output_path": str(out_path),
            "format": target,
            "dimensions": {"width": orig_w, "height": orig_h},
            "file_size_original_kb": round(p.stat().st_size / 1024, 1),
            "file_size_new_kb": round(out_path.stat().st_size / 1024, 1),
        }
        if include_thumbnail:
            try:
                result["thumbnail_data_url"] = make_thumbnail(out_path, ocr=False)["thumbnail_data_url"]
            except Exception:
                pass
    return result


class ImageProcessor:
    """Convenience namespace matching the other ai_core helpers."""

    get_metadata = staticmethod(get_metadata)
    make_thumbnail = staticmethod(make_thumbnail)
    compress_for_llm = staticmethod(compress_for_llm)
    resize = staticmethod(resize)
    convert_format = staticmethod(convert_format)
