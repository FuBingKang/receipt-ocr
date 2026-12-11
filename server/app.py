"""Utiny 可选的本机 OCR 服务：PP-OCRv6 medium + ONNX Runtime。

职责边界：只把图片摊平成前端契约里的 OcrLine[]（text / confidence / box），
box 是原图像素坐标的四点多边形。服务端不做任何语义抽取：不识别商户、金额、
日期，不碰 v2 Schema —— 那些仍然由 src/extract/v2 在浏览器里完成。

隐私：只监听 127.0.0.1，图片只在浏览器与本进程之间的回环 HTTP 里传输，
不会发往公网，也不会写到磁盘。

关键踩坑（官方预转换模型已替我们处理好，不要自己重新导出模型）：
  1. rec 输入高度固定 48px。自己 resize 到 32 会输出整行乱码。
  2. det resize 的边长要对齐 64 的整数倍，否则框坐标回算有偏差。
  3. 字典必须从 rec 模型的 inference.yml 里 character_dict 提取，
     不能用网上随便找的 dict.txt；字典错位会让结果整体错字。
  4. CTC blank 的 index 是 0（不是字典末尾），自定义解码别把 0 当有效字符。
  5. ONNX Runtime 默认图优化会启用 NCHWC，PP-OCRv6 部分算子会崩在
     nchwc_ops.cc:221。必须用 ORT_ENABLE_BASIC，见 _install_ort_workaround()。
  6. PaddleOCR 3.x 已切 PIR，不要手动 paddle2onnx（会报
     ConvertPirAttribute2RuntimeAttribute）。用官方预转换 ONNX 模型名即可，
     首次 predict() 会自动下载到 ~/.paddlex/official_models/（约 130MB）。
"""

from __future__ import annotations

import logging
import os
import threading
import time
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

LOGGER = logging.getLogger("utiny.ocr.server")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

ENGINE_NAME = "server-medium"
MODEL_TIER = "PP-OCRv6_medium"
DET_MODEL_NAME = "PP-OCRv6_medium_det"
REC_MODEL_NAME = "PP-OCRv6_medium_rec"
BACKEND = "onnxruntime"

# 以下四个常量是 PP-OCRv6 medium 官方模型的硬约束，供 /health 自述；
# 实际预处理由 PaddleOCR / PaddleX 按模型配置完成，服务端不做二次 resize。
REC_INPUT_HEIGHT = 48
DET_RESIZE_MULTIPLE = 64
CTC_BLANK_INDEX = 0
ORT_GRAPH_OPT_LEVEL = "ORT_ENABLE_BASIC"

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

# Vite dev/preview 默认端口；可用 OCR_ALLOWED_ORIGINS 覆盖（逗号分隔）。
DEFAULT_ORIGINS = (
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:4173",
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:4173",
)


def _allowed_origins() -> list[str]:
    """允许本机 Vite 页面跨源调用；生产部署请用环境变量收紧白名单。

    兼容两种生产场景：
      - OCR_ALLOWED_ORIGINS=逗号分隔白名单（Railway 生产推荐）
      - OCR_ALLOW_ALL=1（临时调试：允许任意来源，不推荐长期打开）
    """
    if os.getenv("OCR_ALLOW_ALL", "").strip() in {"1", "true", "yes"}:
        return ["*"]
    raw = os.getenv("OCR_ALLOWED_ORIGINS", "")
    configured = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return configured or list(DEFAULT_ORIGINS)


app = FastAPI(title="Utiny 本机 OCR 服务", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

# 模型懒加载相关状态。启动进程不会加载模型，首次 /ocr 才加载，避免启动卡住。
_OCR: Any = None
_LOAD_ERROR: str | None = None
_LOAD_LOCK = threading.Lock()
_PREDICT_LOCK = threading.Lock()

_ORIGINAL_INFERENCE_SESSION: Any = None
_ORT_PATCHED = False


def _install_ort_workaround() -> None:
    """把 ORT 的图优化级别压到 BASIC，绕开 NCHWC 内核崩溃。

    必须在 import paddleocr 之前执行：PaddleX 可能在导入时就把
    InferenceSession 绑到本地名字。这里替换 onnxruntime 模块级符号，
    同时兼容 `ort.InferenceSession(...)` 与 `from onnxruntime import ...`
    两种写法。只改图优化级别，不动 providers / 线程数等其它选项。
    """
    global _ORIGINAL_INFERENCE_SESSION, _ORT_PATCHED
    if _ORT_PATCHED:
        return
    try:
        import onnxruntime as ort
    except ImportError as exc:  # pragma: no cover - 依赖缺失时给出可读错误
        raise RuntimeError(
            "缺少 onnxruntime 依赖，请先执行 pip install -r server/requirements.txt"
        ) from exc

    original = ort.InferenceSession
    if getattr(original, "_utiny_basic_opt", False):
        _ORIGINAL_INFERENCE_SESSION = original
        _ORT_PATCHED = True
        return

    def _session_with_basic_opt(
        path_or_bytes: Any,
        sess_options: Any = None,
        providers: Any = None,
        *args: Any,
        **kwargs: Any,
    ) -> Any:
        options = sess_options if sess_options is not None else ort.SessionOptions()
        # NCHWC 会把 PP-OCRv6 的部分算子折叠成不支持的 NCHWc 实现，
        # 进程直接崩在 nchwc_ops.cc:221（不是 Python 异常，无法 try/except）。
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        if providers is None:
            return original(path_or_bytes, sess_options=options, *args, **kwargs)
        return original(
            path_or_bytes, sess_options=options, providers=providers, *args, **kwargs
        )

    setattr(_session_with_basic_opt, "_utiny_basic_opt", True)
    ort.InferenceSession = _session_with_basic_opt  # type: ignore[assignment]
    _ORIGINAL_INFERENCE_SESSION = original
    _ORT_PATCHED = True
    LOGGER.info("ONNX Runtime 图优化级别已固定为 %s（关闭 NCHWC）", ORT_GRAPH_OPT_LEVEL)


def _load_model() -> Any:
    """首次识别时加载 PP-OCRv6 medium；并发请求用锁合并为一次加载。"""
    global _OCR, _LOAD_ERROR
    if _OCR is not None:
        return _OCR
    with _LOAD_LOCK:
        if _OCR is not None:
            return _OCR
        try:
            _install_ort_workaround()
            from paddleocr import PaddleOCR

            LOGGER.info(
                "首次加载 %s（ONNX 模型约 130MB，自动下载到 ~/.paddlex/official_models/）",
                MODEL_TIER,
            )
            # 官方预转换 ONNX 模型：不要调用 paddle2onnx，PaddleOCR 3.x 已切 PIR。
            _OCR = PaddleOCR(
                text_detection_model_name=DET_MODEL_NAME,
                text_recognition_model_name=REC_MODEL_NAME,
                use_doc_orientation_classify=False,
                use_doc_unwarping=False,
                use_textline_orientation=False,
                engine=BACKEND,
            )
            _LOAD_ERROR = None
        except Exception as exc:
            message = (
                f"OCR 模型加载失败：{exc}。"
                "请确认使用 Python 3.10/3.11 并执行 pip install -r server/requirements.txt；"
                "PaddleOCR 3.7 对 Python 3.13 支持不完整。"
            )
            _LOAD_ERROR = message
            LOGGER.exception(message)
            raise RuntimeError(message) from exc
    return _OCR


def _decode_image(data: bytes) -> np.ndarray:
    """解码原始上传字节；不做 resize，保证返回框是原图像素坐标。"""
    buffer = np.frombuffer(data, dtype=np.uint8)
    image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(status_code=400, detail="图片解码失败：请上传有效的 PNG/JPEG/WebP 图片")
    return image


def _points_from(raw: Any) -> list[list[float]] | None:
    """把 rec_polys / rec_boxes / dt_polys 的一种表示统一成四点坐标。"""
    if raw is None:
        return None
    try:
        array = np.asarray(raw, dtype=np.float64)
    except (TypeError, ValueError):
        return None
    if array.ndim == 2 and array.shape[1] == 2 and array.shape[0] >= 3:
        return [[float(p[0]), float(p[1])] for p in array]
    # 有些版本只给 xyxy 矩形框，补成顺时针四点多边形。
    if array.ndim == 1 and array.size == 4:
        x1, y1, x2, y2 = (float(v) for v in array)
        return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]
    return None


def _polygon_at(page: dict[str, Any], index: int) -> list[list[float]] | None:
    """按优先级取某个文本框的四点；优先 rec 结果，其次检测框。"""
    for key in ("rec_polys", "rec_boxes", "dt_polys"):
        value = page.get(key)
        if value is None:
            continue
        try:
            if index >= len(value):
                continue
            points = _points_from(value[index])
        except (TypeError, ValueError):
            continue
        if points is not None:
            return points
    return None


def _as_page(result_item: Any) -> dict[str, Any] | None:
    """PaddleOCR 返回 dict 或支持 __getitem__ 的 OCRResult，统一取需要的键。"""
    if isinstance(result_item, dict):
        return result_item
    if hasattr(result_item, "get"):
        keys = ("rec_texts", "rec_scores", "rec_polys", "rec_boxes", "dt_polys")
        try:
            return {key: result_item.get(key) for key in keys}
        except Exception:  # pragma: no cover - 异常结果直接丢弃
            return None
    return None


def _flatten_lines(result: Any) -> list[dict[str, Any]]:
    """把 PaddleOCR 结果摊平成前端契约；过滤空文本与没有有效框的行。"""
    lines: list[dict[str, Any]] = []
    if result is None:
        return lines
    pages = result if isinstance(result, (list, tuple)) else [result]
    for item in pages:
        page = _as_page(item)
        if page is None:
            continue
        texts = page.get("rec_texts") or []
        scores = page.get("rec_scores") or []
        try:
            text_count = len(texts)
        except TypeError:  # pragma: no cover - 非序列结果直接跳过
            continue
        for index in range(text_count):
            text = str(texts[index]).strip()
            if not text:
                continue
            box = _polygon_at(page, index)
            if box is None:
                continue
            confidence = 0.0
            if index < len(scores):
                try:
                    confidence = float(scores[index])
                except (TypeError, ValueError):
                    confidence = 0.0
            confidence = min(1.0, max(0.0, confidence))
            lines.append({"text": text, "confidence": confidence, "box": box})
    return lines


@app.get("/health")
def health() -> dict[str, Any]:
    """报告模型是否加载完成、档位与后端类型；本接口不会触发模型加载。"""
    return {
        "loaded": _OCR is not None,
        "ready": _OCR is not None,
        "engine": ENGINE_NAME,
        "model": MODEL_TIER,
        "detection_model": DET_MODEL_NAME,
        "recognition_model": REC_MODEL_NAME,
        "backend": BACKEND,
        "error": _LOAD_ERROR,
        "config": {
            "rec_input_height": REC_INPUT_HEIGHT,
            "det_resize_multiple": DET_RESIZE_MULTIPLE,
            "ctc_blank_index": CTC_BLANK_INDEX,
            "ort_graph_optimization_level": ORT_GRAPH_OPT_LEVEL,
        },
    }


@app.post("/ocr")
def recognize(file: UploadFile = File(...)) -> dict[str, Any]:
    """上传一张图片，返回与前端 OcrLine[] 严格一致的 JSON。"""
    started = time.perf_counter()
    data = file.file.read()
    if not data:
        raise HTTPException(status_code=400, detail="上传的文件为空")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="图片过大（上限 25MB）")

    image = _decode_image(data)
    try:
        engine = _load_model()
        # 单个 ORT session 串行推理，避免并发请求互相抢占线程池。
        with _PREDICT_LOCK:
            result = engine.predict(image)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        LOGGER.exception("OCR 推理失败")
        raise HTTPException(status_code=500, detail=f"OCR 推理失败：{exc}") from exc

    lines = _flatten_lines(result)
    elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
    return {"lines": lines, "engine": ENGINE_NAME, "elapsed_ms": elapsed_ms}


# 生产镜像把前端构建产物放在 ./web；本地开发没有该目录，则只提供 API。
# 前端用 hash 路由，不需要 history fallback；onnxruntime-web 多线程需要 COOP/COEP。
_WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
if os.path.isdir(_WEB_DIR):
    from fastapi.staticfiles import StaticFiles

    @app.middleware("http")
    async def _isolation_headers(request, call_next):
        response = await call_next(request)
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
        return response

    app.mount("/", StaticFiles(directory=_WEB_DIR, html=True), name="web")
