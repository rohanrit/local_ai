"""Adaptive hardware detection and full-GPU llama.cpp optimization."""

import os
import platform
import shutil
import subprocess
from typing import Any, Dict


def _run_probe(cmd):
    try:
        out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, text=True, timeout=3)
        return out.strip()
    except Exception:
        return ""


def detect_gpu() -> Dict[str, Any]:
    """Detect NVIDIA/AMD/Metal GPU availability and VRAM."""
    info: Dict[str, Any] = {
        "available": False,
        "type": None,
        "device_count": 0,
        "total_vram_gb": 0.0,
        "name": None,
    }

    # NVIDIA
    if shutil.which("nvidia-smi"):
        raw = _run_probe(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
        if raw:
            vram = 0.0
            lines = [l.strip() for l in raw.splitlines() if l.strip()]
            for line in lines:
                parts = [p.strip() for p in line.split(",")]
                if len(parts) >= 2:
                    try:
                        vram += float(parts[1]) / 1024.0
                    except ValueError:
                        pass
            info.update({
                "available": True,
                "type": "cuda",
                "device_count": len(lines),
                "total_vram_gb": round(vram, 2),
                "name": lines[0].split(",")[0].strip() if lines else None,
            })
            return info

    # AMD ROCm
    if shutil.which("rocm-smi"):
        raw = _run_probe(["rocm-smi", "--showmeminfo", "vram", "--json"])
        if raw:
            info.update({"available": True, "type": "rocm", "device_count": 1, "name": "AMD ROCm"})
            return info

    # Apple Metal
    if platform.system() == "Darwin":
        info.update({"available": True, "type": "metal", "device_count": 1, "name": "Apple Metal"})
        return info

    return info


def detect_llama_gpu_support() -> Dict[str, Any]:
    """Check whether the installed llama-cpp-python actually has a GPU backend."""
    result: Dict[str, Any] = {
        "importable": False,
        "supports_gpu_offload": False,
        "cuda_build": False,
        "lib_dir": None,
        "error": None,
    }
    try:
        import llama_cpp  # noqa: F401
        lib_dir = os.path.join(os.path.dirname(llama_cpp.__file__), "lib")
        result["lib_dir"] = lib_dir
        result["importable"] = True
        if os.path.isdir(lib_dir):
            libs = os.listdir(lib_dir)
            result["cuda_build"] = any("cuda" in l.lower() for l in libs)
            result["libs"] = [l for l in libs if l.lower().endswith((".dll", ".so", ".dylib"))]
        try:
            result["supports_gpu_offload"] = bool(llama_cpp.llama_supports_gpu_offload())
        except Exception:
            result["supports_gpu_offload"] = result["cuda_build"]
    except Exception as e:
        result["error"] = str(e)
    return result


def get_recommended_settings(model_size_gb: float = 0.0) -> Dict[str, Any]:
    """Compute llama.cpp settings for full GPU offload on the current machine."""
    cfg_env = os.getenv("RITAI_ENABLE_GPU", "1").strip().lower() not in ("0", "false", "no")
    gpu = detect_gpu() if cfg_env else {"available": False, "type": None, "device_count": 0, "total_vram_gb": 0.0, "name": None}
    llama_gpu = detect_llama_gpu_support() if gpu["available"] else {"importable": False, "supports_gpu_offload": False, "cuda_build": False}

    vram = float(gpu.get("total_vram_gb") or 0)
    batch = 256 if (vram and vram <= 6.0) else 512
    override = os.getenv("RITAI_GPU_LAYERS")

    layers = 0
    reason = "CPU-only mode (GPU disabled in settings)."
    if cfg_env and gpu["available"]:
        # Always request ALL layers (-1) first; engine falls back progressively on OOM.
        layers = -1
        reason = f"Full GPU offload requested on {gpu.get('name') or gpu['type']} ({vram} GB VRAM)."
        if not llama_gpu.get("supports_gpu_offload") and not llama_gpu.get("cuda_build"):
            reason = (
                f"{gpu.get('name') or gpu['type']} detected, but the installed llama-cpp-python is CPU-only. "
                "Run 'Rit AI: Setup Full GPU' to install the CUDA-enabled build."
            )
        elif llama_gpu.get("error"):
            reason = f"GPU detected ({gpu.get('name')}), but llama.dll cannot load: {llama_gpu['error']}"

    if override is not None:
        try:
            ov = int(override)
            layers = -1 if ov < 0 else ov
            reason = f"GPU layers overridden by setting: {layers}"
        except ValueError:
            pass

    return {
        "n_gpu_layers": layers,
        "n_batch": int(os.getenv("RITAI_BATCH_SIZE", str(batch))),
        "gpu": gpu,
        "llamaGpuSupport": llama_gpu,
        "fullGpuOffload": layers == -1 and bool(llama_gpu.get("supports_gpu_offload") or llama_gpu.get("cuda_build")),
        "reason": reason,
        "quantization_hint": suggest_quantization(os.getenv("RITAI_MODEL_NAME", "")),
    }


def suggest_quantization(model_name: str) -> str:
    """Return a speed suggestion based on model quantization in filename."""
    lower = str(model_name or "").lower()
    if not lower:
        return ""
    if any(q in lower for q in ("q4_k_m", "q5_k_m", "q4_0", "q5_0", "q8_0")):
        return ""
    if any(q in lower for q in ("f16", "f32", "q8", "float")):
        return "Use a Q4_K_M or Q5_K_M GGUF for 2-3x faster local inference with minimal quality loss."
    return ""


def get_performance_report() -> Dict[str, Any]:
    gpu = detect_gpu()
    return {
        "gpu": gpu,
        "settings": get_recommended_settings(),
        "llamaGpuSupport": detect_llama_gpu_support(),
        "platform": platform.platform(),
        "cpu_count": os.cpu_count() or 1,
    }
