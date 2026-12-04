# VoiceGuard Backend

FastAPI backend for **VoiceGuard — AI-Based Voice Deepfake Detection and Speaker Verification System**.

## Features Implemented (Phases 1–9)
- **Audio Preprocessing** (`app/utils/audio.py`): WAV, browser WebM/Opus, MP3, OGG, M4A/AAC, FLAC, and raw Android 16-bit PCM decoding normalized to 16 kHz mono float32.
- **Deepfake Detection** (`POST /api/detection/analyze`): Official pretrained `AASIST` (`ASVspoof2019-LA`, CPU inference).
- **Speaker Verification** (`POST /api/speaker/verify`): Official pretrained `ECAPA-TDNN` (`speechbrain/spkrec-ecapa-voxceleb`, cosine threshold `0.25`, CPU inference).
- **Combined Analysis** (`POST /api/analysis/combined`): Single-pass preprocessing + sequential CPU AASIST on both inputs + ECAPA speaker verification + rule-based risk & untrusted-reference assessment.
- **Supabase PostgreSQL Foundation** (`app/database/`, `migrations/`): SQLAlchemy + Psycopg 3 Session Pooler connection management, Alembic migrations, `profiles` and `analysis_history` tables with PostgreSQL JSONB, strict RLS policies, and `/api/health/db` health checks.

## Environment Setup
1. Copy `backend/.env.example` to `backend/.env` (`.env` is excluded from Git).
2. Configure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and your Supabase **Session Pooler** `DATABASE_URL` (`sslmode=require`; percent-encode special characters like `@` as `%40`).
3. Install dependencies:
   ```powershell
   backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
   ```

## Database Migrations (Alembic)
Run from `backend/`:
```powershell
.venv\Scripts\alembic.exe upgrade head
```

### Security & RLS Note
- Direct Supabase Data API access is protected by strict Row Level Security (`authenticated` users can access only their own rows; `anon` has zero table access).
- FastAPI connects through the PostgreSQL Session Pooler (`postgres.<project-ref>`), which holds `BYPASSRLS`. Every repository query in `app/database/repositories/` enforces explicit `user_id` ownership filtering server-side.
- No public history endpoints exist in Phase 9, anonymous analyses are never auto-saved, and raw audio files or speaker embeddings are never persisted.

## Testing & Verification
```powershell
backend\.venv\Scripts\pytest.exe -v backend/tests
backend\.venv\Scripts\python.exe backend\scripts\verify_supabase_live.py
```
