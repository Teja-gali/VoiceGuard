#!/usr/bin/env bash
set -euo pipefail

# Ensure model checkpoints exist and match pinned SHA-256 checksums before boot
python scripts/fetch_weights.py

PORT_NUM="${PORT:-8000}"
exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT_NUM}" \
  --workers 1 \
  --proxy-headers \
  --forwarded-allow-ips="*"
