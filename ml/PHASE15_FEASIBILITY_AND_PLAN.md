# VoiceGuard Phase 15 — Dataset Feasibility Audit, Storage Plan & Fine-Tuning Architecture

> **Branch:** `phase15-model-finetuning` (isolated from production `main` at `a62586d`)
> **Baseline Model Preserved:** `backend/app/models/aasist/AASIST.pth` (`297,866` params / `1.222 MB`, SHA-256 `51d2d9cf0738172f61e2a384ec50a54a55363240f67c971ed55a92435bc1a1c0`) backed up to `scratch/backups/phase15_baseline_models_backup/`.

---

## 1. Existing AASIST Audit & Root Causes of Real-World Errors

Audited `backend/app/models/aasist/{architecture.py, loader.py}`, `backend/app/services/deepfake_service.py`, `backend/app/utils/audio.py`, and `backend/.eval_cache/phase12_report.json`:

- **Architecture & Thresholds:** `AASISTModel(AASIST_D_ARGS)` (`297,866` trainable parameters, `1.222 MB`). Accepts `64,600` 16 kHz mono float32 samples (`~4.0375 s`) and outputs `[spoof_logit, bonafide_logit]`. Decision rule is `bonafide_logit - spoof_logit >= 0.0 -> "genuine"`, `< 0.0 -> "spoof"`, with borderline warning `|logit_margin| < 0.75`.
- **Preprocessing (`audio.py`):** Stereo/multichannel is averaged to mono, polyphase-resampled (`scipy.signal.resample_poly`) to `16,000 Hz`, clipped to `[-1.0, 1.0]` float32, and short clips (`< 64,600`) are repeat-tiled (`np.tile`), matching official `clovaai/aasist`.
- **Measured Baseline Limitations (`phase12_report.json`):**
  - `ASVspoof2019_LA` (`n=29` held-out): **96.55%** acc | **0.00%** EER | **0.00%** FPR | `643.63 ms` avg CPU (`first_window`).
  - `ASVspoof2021_DF` (`n=21` held-out): **95.24%** acc | **3.33%** EER | **16.67%** FPR (`first_window`).
  - `InTheWild` (`n=17` real-world clips): **52.94%** acc | **35.42%** EER | **62.50%** FPR (genuine flagged as spoof) | **33.33%** FNR.
  - `IndicTTS_Telugu` (`n=12` genuine, `>4.04s`): `first_window` **91.67%** (`8.33%` FPR) drops to **83.33%** (`16.67%` FPR) under non-overlapping mean and **33.33%** (`66.67%` FPR) under `min_margin`.
  - `LibriSpeech_clean` (`n=10` genuine) & `LibriSpeech_other` (`n=10` genuine): multi-window mean drops accuracy to **40.00%** (`60%` FPR) and **60.00%** (`40%` FPR) respectively.
  - **12 dB Ambient Noise Stress (`n=20`):** Accuracy drops from **95.00%** (`0.0%` FPR) to **70.00%** (`85.71%` FPR — 6/7 genuine clips flagged as synthetic).

**Why it fails in real-world & long clips:** Pretraining only saw clean English ASVspoof2019-LA utterances (`<=4s`) with Weighted CE `[0.1, 0.9]`. Unseen Indian phonetics/prosody, real-world microphone transfer functions, trailing/long-speech windows, and moderate ambient noise shift logits negative, creating high false-positive rates on genuine human speech.

---

## 2. Dataset Availability, Schema & License Audit

All repositories below were inspected via Hugging Face Hub & `datasets-server` APIs:

| Dataset | Role | Configs / Languages | Total Rows / Full Repo Size | Access / Gate | License & Restrictions |
|---|---|---|---|---|---|
| `vdivyasharma/IndicSynth` | Synthetic Indian speech (`freevc24`, `xtts_v2`) | 12 Indic langs (`Telugu`, `Hindi`, `Tamil`, ...) | `1,912,665` rows / **`845.22 GB`**; Te `91.71 GB` (`169,896`), Hi `56.01 GB` (`205,938`), Ta `148.50 GB` (`282,312`) | Open (`gated: false`) | **CC BY-NC 4.0** — **Non-commercial academic/research only**. Fine-tuned checkpoints inheriting IndicSynth cannot be redistributed commercially. |
| `ai4bharat/Kathbath` (`IndicSUPERB`) | Primary Genuine Indian speech (`104 Te`, `121 Hi`, `158 Ta` speakers) | `telugu`, `hindi`, `tamil`, +9 langs (`367` files) | ~490 hrs across Te/Hi/Ta (`1,684 h` total corpus) | **`gated: "auto"`** (Free HF login + 1-click term acceptance; note `ai4bharat/IndicSUPERB` endpoint returned `401`) | **CC BY 4.0** (attribution to AI4Bharat required). Exact bona fide source of `IndicSynth` speaker IDs! |
| `ai4bharat/IndicVoices` | Optional Spontaneous Genuine Indian speech | Multi-language (`1,501` files) | Large spontaneous natural mic dataset | **`gated: "auto"`** (Free HF `HF_TOKEN`) | **CC BY 4.0** (attribution required). Great for real-world mic variation in pilot/evaluation. |
| `SPRINGLab/IndicTTS-Hindi`, `_Telugu`, `_Tamil` | Studio fallback / cross-corpus genuine check only | Hindi (`11,825`), Telugu (`8,576`), Tamil (`9,437`) | `29,838` rows (~23.1 GB total) | Open (`gated: false`) | **IIT Madras Indic TTS License** (mandatory consortium/Bhashini/IITM attribution). **Warning:** only 1–2 studio speakers per language; must NOT replace multi-speaker Kathbath for speaker-disjoint training. |
| `SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA` | English Genuine & Spoof | `default` (`test`: `71,237`) | `4.38 GB` | Open (`gated: false`) | **ODC-By** (requires attribution to ASVspoof consortium). |
| `SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF` | English Compressed/Vocoded Genuine & Spoof | `default` (`test`: `611,829`) | `34.41 GB` | Open (`gated: false`) | **ODbL / ODC-By** (share-alike database terms + attribution). |
| `SpeechAntiSpoofingBenchmarks/InTheWild` | Real-world English Deepfakes & Genuine (`58` speakers) | `default` (`test`: `31,779`) | `2.26 GB` | Open (`gated: false`) | **CC BY-NC 4.0** (Fraunhofer AISEC original source; HF wrapper lists Apache 2.0 — treat conservatively under **CC BY-NC 4.0** non-commercial terms). |
| `openslr/librispeech_asr` | English Genuine (`clean` + `other`) | `clean`, `other` (`584,734` rows) | `123.68 GB` | Open (`gated: false`) | **CC BY 4.0** (attribution required). |

> **Critical Shard Distribution Finding in `IndicSynth`:** Probing 25 offsets per language revealed `IndicSynth` shards are sorted sequentially by generator (`0.00–0.50` = `freevc24` voice conversion; `0.51–1.00` = `xtts_v2` TTS). Taking sequential `.take(N)` rows from offset `0` would yield **100% `freevc24`**. Our selective builder (`ml/scripts/prepare_manifest.py`) samples evenly spaced fractional offsets across `[0.00 .. 0.99]`.

---

## 3. Storage Estimates (Why Selective Streaming Is Mandatory)

At `16 kHz` mono `PCM_16` WAV (`32,000 bytes/sec`, average utterance `~5.5 s` -> `~176 KB/clip`):

| Scope | Clip Count | Genuine / Spoof Split | Language Mix (`Te / Hi / Ta / En`) | Estimated Raw Download (Selective Streamed) | Standardized 16 kHz Mono WAV Disk | Fits Free Targets |
|---|---|---|---|---|---|---|
| **Full 3-Lang IndicSynth Parquets** (avoid!) | `658,146` (+genuine) | Unbalanced spoof-only | `170k / 206k / 282k` | **`296.22 GB`** (`407` shards @ `523–868 MB` each) | `> 300 GB` | Fails laptop (8 GB RAM), Colab, Kaggle, Drive |
| **Micro Smoke** (pipeline check) | `16` clips | `8 / 8` | `4 / 4 / 4 / 4` | `< 3 MB` | `< 3 MB` | Runs anywhere in ~15s |
| **Pilot Subset** (Stage 1) | **`1,200` clips** | `600 / 600` | `350 / 350 / 350 / 150` | `~90–150 MB` | **`~210 MB`** (`150–300 MB`) | Local 8 GB laptop / Free Colab / Kaggle |
| **Balanced Training Target** (Stage 2) | **`30,000` clips** | `15,000 / 15,000` | `8,000 / 8,000 / 8,000 / 6,000` | `~2.5–4.5 GB` | **`~5.3 GB`** (`4.0–7.5 GB`) | **Colab Free** (~80 GB free ephemeral) & **Kaggle Free** (`20 GB` working / `60 GB` tmp) |

---

## 4. Zero-Leakage Splitting & Preprocessing Architecture

1. **Audio Standardization (`ml/scripts/audio_preprocess.py`):** Exact parity with `backend/app/utils/audio.py` (`16,000 Hz`, mono, float32 `[-1.0, 1.0]`, repeat-tiling to `64,600` samples when shorter). During training, utterances longer than `4.04 s` receive **random window crops** (`crop_mode="random"`) so AASIST learns late/middle speech frames and reduces `full_recording` false positives.
2. **Noise, Compression & Mic Augmentation (`augment_waveform`):** Stochastic pink+white ambient noise (`8–24 dB SNR`), laptop/phone microphone EQ filtering (`80–260 Hz` HP, `3.4–7.4 kHz` LP), telephony 8 kHz mu-law band-limiting, and real PyAV Opus (`16–48 kbps`) / MP3 (`32–96 kbps`) transcoding.
3. **Union-Find Leakage Guard (`ml/scripts/prepare_manifest.py`):** Connects every sample sharing `(language, Source Speaker_ID)`, `(language, Target Speaker ID)`, or `(language, Source/Target Reference Audio stem)` between `IndicSynth` and `Kathbath`, removes exact `audio_md5` duplicates, and assigns whole connected components across **Train (75%) / Val (10%) / Test (15%)** with hard assertions for zero cross-split overlap (`leakage_audit.json`).
4. **Evaluation (`ml/scripts/evaluate_aasist.py`):** Evaluates baseline vs fine-tuned weights on both `first_window` and `full_recording`, measuring Accuracy, Precision, Recall, F1, EER, FPR, FNR, and Inference Speed (`avg_ms`, `p95_ms`, `clips_per_sec`) plus stress conditions.

---

## 5. Exact Manual Steps Before Large-Scale Downloads or GPU Training

Complete these manual setup steps first (zero paid credits required):

1. **Create / Sign Into Free Hugging Face Account (`huggingface.co`):**
   - Open `https://huggingface.co/datasets/ai4bharat/Kathbath`, click **"Agree and access repository"** (`gated: "auto"` approves immediately).
   - *(Optional)* Open `https://huggingface.co/datasets/ai4bharat/IndicVoices` and click **"Agree and access repository"** if you want spontaneous Indian conversational genuine clips.
   - Generate a **Read-only** access token at `https://huggingface.co/settings/tokens` (`HF_TOKEN`). Never commit this token to Git.
2. **Choose Free Cloud GPU Platform (Recommended: Google Colab Free T4 or Kaggle Free T4/P100):**
   - **Kaggle (recommended for persistent storage):** Create a Notebook -> **Settings -> Accelerator -> GPU T4 x2 / P100** -> **Internet: ON** -> Add Secrets `HF_TOKEN` and `GITHUB_TOKEN` (read-only fine-grained PAT for `Teja-gali/VoiceGuard`). Gives `20 GB` persistent `/kaggle/working` (`~5.3 GB` 30K dataset + checkpoints fit cleanly) and `30 GPU hrs/week`.
   - **Google Colab Free:** Open `ml/notebooks/VoiceGuard_Phase15_AASIST_Finetuning.ipynb` -> **Runtime -> Change runtime type -> T4 GPU** -> Add `HF_TOKEN` and `GITHUB_TOKEN` under **Secrets (key icon)**. Keep audio inside `/content/voiceguard_p15` (`~80 GB` ephemeral) and copy only `manifest.jsonl`, JSON eval reports, and `1.22 MB` `.pth` checkpoints to Google Drive so your 15 GB Drive stays clean.
3. **Run Pilot Subset First (`1,200` clips, `~210 MB`) Before Scaling to `30,000`:**
   - Leave `PRESET = "pilot"` in Cell 4, verify `leakage_audit.json` confirms zero leakage across all splits and `ai4bharat/Kathbath` speakers populated properly, check baseline metrics (`Cell 5`), run an 8-epoch GPU pilot fine-tune (`Cell 6` — `< 3 min` on T4), and verify baseline vs pilot delta (`Cell 7`).
4. **Scale to `balanced_30k` Only After Pilot Passes:**
   - Switch `PRESET = "balanced_30k"` (~25–45 min selective streaming, `~5.3 GB` disk, ~15–25 min GPU training) -> review `post_finetune_balanced_30k.json` and license restrictions (**CC BY-NC 4.0**) before deciding any next steps.
