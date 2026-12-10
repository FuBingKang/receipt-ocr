#!/bin/sh
set -e

# Railway 会把分配的端口注入到 $PORT；本地默认 8000。
PORT="${PORT:-8000}"

echo "[entrypoint] starting uvicorn on 0.0.0.0:${PORT}"
exec uvicorn app:app --host 0.0.0.0 --port "${PORT}" --workers 1 --timeout-keep-alive 30
