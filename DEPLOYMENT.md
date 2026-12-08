# VoiceGuard Cloud Deployment Guide (Free-Tier Architecture)

## Architecture Overview & Resource Sizing

Measured backend process memory with **PyTorch CPU + AASIST + ECAPA-TDNN** loaded simultaneously:
- FastAPI base import: `322.5 MB` working set (`777.7 MB` private commit)
- Loaded AASIST + ECAPA-TDNN idle: `496.6 MB` working set (`1,006.1 MB` private commit)
- Active full-recording AASIST + ECAPA-TDNN inference peak: `655.0 MB` working set (`1,018.7 MB` private commit)

Because peak memory exceeds 512 MB free containers, deploy the backend on a free host with >= 4 GB RAM:
1. **Frontend:** Vercel Hobby Free (connected to `https://github.com/Teja-gali/VoiceGuard.git`, Root Directory: `frontend`, Framework: Vite, `$0/mo`).
2. **Backend (Primary Deployed Serverless Host):** Vercel Hobby Free (`https://voice-guard-jade.vercel.app`, Root Directory: `backend`, Python `3.12`, `maxDuration: 60s`, **4.5 MB max request body limit**, **10–20s cold start**).
3. **Optional Always-On Backup Backend Hosts:** Oracle Cloud Always Free `VM.Standard.A1.Flex` (`deploy/oracle-cloud/docker-compose.yml` + Caddy HTTPS) or Hugging Face Spaces Free Docker tier (`16 GB RAM`). Avoid `VM.Standard.E2.1.Micro` (1 GB RAM is insufficient for `1,018.7 MB` peak commit).
4. **Database & Auth:** Existing Supabase PostgreSQL + Supabase Auth (Free Plan, `$0/mo`), with all users, `analysis_history`, `reports`, `analysis_feedback`, `user_preferences`, and `user_activity` preserved.

## Pretrained Model Weights Handling

Large checkpoints (`embedding_model.ckpt` 79.46 MB, `classifier.ckpt` 5.28 MB, `AASIST.pth` 1.22 MB, etc.) are excluded from Git via `.gitignore` and fetched deterministically with SHA-256 verification by `backend/scripts/fetch_weights.py` during Vercel / Docker build.

## Environment Variables

### Vercel Frontend Project Variables (`Root Directory: frontend`)
- `VITE_API_BASE_URL`: `https://voice-guard-jade.vercel.app` (no trailing slash)
- `VITE_SUPABASE_URL`: `https://yydjopahwouaxmoppuxh.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY`: Public Supabase publishable key
- Build command: `npm run build`
- Output directory: `dist`

### Vercel Backend Project Variables (`Root Directory: backend`)
- `APP_ENV=production`, `DEBUG=False`
- `CORS_ORIGINS=https://<your-frontend-project>.vercel.app`
- `CORS_ORIGIN_REGEX=^https://<your-frontend-project>(-[a-z0-9-]+)?\.vercel\.app$`
- `ALLOW_LOCAL_CORS=False` (or `True` during local dev testing)
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`, `DB_REQUIRED=True`, `SECRET_KEY`

### Supabase Auth Production Checklist
In Supabase Dashboard -> **Authentication -> URL Configuration**:
- **Site URL**: `https://<your-frontend-project>.vercel.app`
- **Redirect URLs**: Add:
  - `https://<your-frontend-project>.vercel.app/**`
  - `https://<your-frontend-project>.vercel.app/home`
  - `https://<your-frontend-project>.vercel.app/reset-password`
  - `https://<your-frontend-project>-*.vercel.app/**`

## Android Release Build Preparation

Target the deployed Vercel HTTPS backend directly:
```bash
cd android
./gradlew assembleRelease -PVOICEGUARD_PROD_API_URL=https://voice-guard-jade.vercel.app
```

## GitHub Repository & Rollback Support

- **Private Repository:** `https://github.com/Teja-gali/VoiceGuard.git` (default branch: `main`, backup tag: `pre-phase14-backup`).
- **GitHub / Code Rollback:** Annotated baseline tag `pre-phase14-backup` marks the pre-deployment snapshot; run `git revert <commit>` and push to `main` to trigger clean Vercel / CI redeployment.
- **Vercel Rollback:** Vercel Dashboard -> Project -> *Deployments* -> select previous healthy deployment -> **Promote to Production** / **Instant Rollback**.
