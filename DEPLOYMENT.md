# VoiceGuard Cloud Deployment Guide (Free-Tier Architecture)

## Architecture Overview & Resource Sizing

Measured backend process memory with **PyTorch CPU + AASIST + ECAPA-TDNN** loaded simultaneously:
- FastAPI base import: `322.5 MB` working set (`777.7 MB` private commit)
- Loaded AASIST + ECAPA-TDNN idle: `496.6 MB` working set (`1,006.1 MB` private commit)
- Active full-recording AASIST + ECAPA-TDNN inference peak: `655.0 MB` working set (`1,018.7 MB` private commit)

Because peak memory exceeds 512 MB free containers, deploy the backend on a free host with >= 4 GB RAM:
1. **Frontend:** Cloudflare Pages (Free Plan — unlimited bandwidth, 500 builds/month, automatic GitHub deploys & instant rollback, `$0/mo`).
2. **Backend Option A (Always-On VM, Zero Cold Start):** Oracle Cloud Always Free `VM.Standard.A1.Flex` (Ampere ARM64, Always Free allocation of **2 OCPUs + 12 GB RAM** via 1,500 OCPU-hours & 9,000 GB-hours/month, **200 GB** total block storage, **10 TB/month** outbound egress, `$0/mo`) using `deploy/oracle-cloud/docker-compose.yml` + Caddy HTTPS. Avoid `VM.Standard.E2.1.Micro` (1 GB RAM is insufficient for `1,018.7 MB` peak commit).
3. **Backend Option B (Zero Credit Card Docker Host):** Hugging Face Spaces Free Docker tier (`2 vCPU`, `16 GB RAM`, persistent `https://*.hf.space` HTTPS domain, `$0/mo`, sleeps after 48h inactivity).
4. **Database & Auth:** Existing Supabase PostgreSQL + Supabase Auth (Free Plan, `$0/mo`), with all users, `analysis_history`, `reports`, `analysis_feedback`, `user_preferences`, and `user_activity` preserved.

## Pretrained Model Weights Handling

Large checkpoints (`embedding_model.ckpt` 79.46 MB, `classifier.ckpt` 5.28 MB, `AASIST.pth` 1.22 MB, etc.) are excluded from Git via `.gitignore` and fetched deterministically with SHA-256 verification by `backend/scripts/fetch_weights.py` during Docker image build.

## Environment Variables

### Cloudflare Pages Build Variables
- `VITE_API_BASE_URL`: Deployed HTTPS backend URL (no trailing slash)
- `VITE_SUPABASE_URL`: `https://<project-ref>.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY`: Public Supabase publishable key
- Build command: `npm run build`
- Build output directory: `dist`
- Root directory: `frontend`

### Backend Production Variables (`backend/.env` / Host Secrets)
- `APP_ENV=production`, `DEBUG=False`, `HOST=0.0.0.0`, `PORT=8000` (`7860` on Hugging Face Spaces)
- `CORS_ORIGINS=https://<your-pages-domain>`
- `CORS_ORIGIN_REGEX=^https://([a-z0-9-]+\.)?<your-project>(-[a-z0-9]+)?\.pages\.dev$`
- `ALLOW_LOCAL_CORS=False` (set `True` only when testing local Vite against staging)
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`, `DB_REQUIRED=True`, `SECRET_KEY`

### Supabase Auth Production Checklist
In Supabase Dashboard -> **Authentication -> URL Configuration**:
- **Site URL**: `https://<your-pages-domain>`
- **Redirect URLs**: Add `https://<your-pages-domain>/home`, `https://<your-pages-domain>/reset-password`, and `https://*.<your-project>.pages.dev/**`

## Android Release Build Preparation

Once the production backend HTTPS URL is live, build a release APK targeting it directly:
```bash
cd android
./gradlew assembleRelease -PVOICEGUARD_PROD_API_URL=https://<your-backend-domain>
```

## GitHub Repository & Rollback Support

- **Private Repository:** `https://github.com/Teja-gali/VoiceGuard.git` (default branch: `main`, backup tag: `pre-phase14-backup`).
- **GitHub / Code Rollback:** Annotated baseline tag `pre-phase14-backup` marks the pre-deployment snapshot; run `git revert <commit>` and push to `main` to trigger clean CI redeployment.
- **Cloudflare Pages Rollback:** Cloudflare Dashboard -> Pages -> *Deployments* -> select previous healthy deployment -> **Rollback to this deployment**.
- **Oracle Cloud VM Rollback:** `git checkout rollback-last-known-good && docker compose -f deploy/oracle-cloud/docker-compose.yml up -d --build`.
- **Hugging Face Spaces Rollback:** Re-run `.github/workflows/ci-deploy.yml` from a reverted commit or restore the previous Space commit.
