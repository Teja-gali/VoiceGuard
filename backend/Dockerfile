# Production CPU container for VoiceGuard FastAPI + AASIST + ECAPA-TDNN
# Compatible with Oracle Cloud Always Free (Ampere/VM), Hugging Face Spaces Docker (16 GB RAM), and standard Docker hosts.
FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HOST=0.0.0.0 \
    PORT=8000 \
    APP_ENV=production \
    DEBUG=False \
    AASIST_DEVICE=cpu \
    ECAPA_DEVICE=cpu \
    INFERENCE_MAX_CONCURRENCY=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
WORKDIR /app

COPY requirements.txt ./requirements.txt
RUN pip install --upgrade pip && pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user app ./app
COPY --chown=user:user migrations ./migrations
COPY --chown=user:user scripts ./scripts
COPY --chown=user:user alembic.ini ./alembic.ini
COPY --chown=user:user start.sh ./start.sh
RUN chmod +x ./start.sh

# Pre-download and SHA-256 verify AASIST & ECAPA-TDNN weights at image build time
RUN python scripts/fetch_weights.py && chown -R user:user /app/app/models

USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    OMP_NUM_THREADS=2 \
    MKL_NUM_THREADS=2 \
    TORCH_NUM_THREADS=2

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD python -c "import os, urllib.request; p=os.environ.get('PORT','8000'); r=urllib.request.urlopen(f'http://127.0.0.1:{p}/api/health', timeout=5); exit(0 if r.status == 200 else 1)"

CMD ["./start.sh"]
