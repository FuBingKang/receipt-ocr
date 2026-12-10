"""构建期预热：把 PP-OCRv6 medium ONNX 权重下载到 PADDLE_PDX_CACHE_HOME。

为什么单独跑：
  Docker build 里跑一次 predict()，让 PaddleX 把官方预转换模型落到
  /opt/models/official_models/，避免容器首次收到 /ocr 请求才下载
  130MB，导致 Railway 健康检查超时杀掉进程。
  这里只加载模型，不做实际推理（推理需要真图片）。
"""

from __future__ import annotations

import os


def main() -> None:
    print(
        f"[warmup] PADDLE_PDX_CACHE_HOME = {os.getenv('PADDLE_PDX_CACHE_HOME', '~/.paddlex')}"
    )
    # 复用 app.py 里的加载路径，保证 ORT 图优化级别补丁一并生效。
    from app import _install_ort_workaround, _load_model  # noqa: WPS433

    _install_ort_workaround()
    _load_model()
    print("[warmup] PP-OCRv6 medium loaded into cache.")


if __name__ == "__main__":
    main()
