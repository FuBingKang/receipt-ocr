# ---- 前端构建阶段：产出 dist/，由 FastAPI 在 / 托管 ----
FROM node:22-slim AS web
RUN corepack enable
WORKDIR /web
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm setup:models && pnpm exec vite build

# PaddleOCR 3.7 在 Python 3.13 上 wheel 不全，固定 3.11-slim-bookworm。
FROM python:3.11-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    # PaddleX 模型缓存到容器内的稳定路径（Railway 文件系统是临时的，
    # 每次构建重启都会丢；预下载进镜像最省事，代价是镜像体积变大）。
    PADDLE_PDX_CACHE_HOME=/opt/models \
    # 让 FastAPI 进程始终监听 Railway 分配的 $PORT
    OCR_HOST=0.0.0.0

# OpenCV / onnxruntime 需要的最小系统库。
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libgl1 \
        libglib2.0-0 \
        libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Railway 的构建上下文是 repo 根目录；这里按 server/ 子目录显式取文件。
COPY server/requirements.txt ./
RUN pip install -r requirements.txt

# 预下载 PP-OCRv6 medium ONNX 权重（约 130MB），避免冷启动首次请求超时。
COPY server/warmup.py ./
RUN python warmup.py || echo "warmup failed at build time; will retry on first request"

COPY server/app.py ./
COPY --from=web /web/dist ./web
COPY server/entrypoint.sh ./
RUN chmod +x entrypoint.sh

EXPOSE 8000

ENTRYPOINT ["./entrypoint.sh"]
