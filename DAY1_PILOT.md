# VoiceGuard Day 1 pilot

15 unique recordings, 7 labelled human and 8 labelled spoof. Telugu, Hindi and Tamil each contribute two of each class. English has one human and two spoof clips. This convenience sample is too small to estimate production accuracy. The three mathematical probes are excluded. Perturbations reuse the same speech and do not add independent speakers.

Both AASIST policies use the same verified model weights, 16 kHz waveform and margin band. Quick uses 64,600 samples. Full uses the existing mean of end-aligned windows. Candidate splits overlap by sample support, omits poor windows when possible, and abstains on conflicting strong evidence or insufficient usable coverage. Abstention remains in the denominator. No training or threshold fitting was performed.

| Input | Method | Correct / 15 | Human flagged / 7 | Spoof missed / 8 | Inconclusive | Opposite to Quick / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 12 | 0 | 1 | 2 | — |
| clean | full | 11 | 0 | 1 | 3 | 0/11 |
| clean | candidate | 9 | 0 | 1 | 5 | 0/9 |
| clean | wav2vec | 12 | 3 | 0 | 0 | — |
| silence | quick | 12 | 0 | 1 | 2 | — |
| silence | full | 11 | 0 | 2 | 2 | 0/12 |
| silence | candidate | 6 | 0 | 2 | 7 | 0/7 |
| noise | quick | 11 | 4 | 0 | 0 | — |
| noise | full | 10 | 5 | 0 | 0 | 1/15 |
| noise | candidate | 10 | 3 | 0 | 2 | 0/13 |

Wav2Vec2 uses the uploaded full-clip reference logits matched by waveform hash, with no abstention band. It was not rerun on modified clips. Silence adds two trailing seconds. Noise adds deterministic white noise at 15 dB SNR. Neither simulates a real phone call.

## Original recordings

| Language | Label | Seconds | Quick | Full | Candidate | Wav2Vec2 |
|---|---|---:|---|---|---|---|
| te | spoof | 4.14 | spoof | spoof | spoof | spoof |
| te | spoof | 6.773375 | spoof | spoof | spoof | spoof |
| te | genuine | 2.162 | genuine | genuine | genuine | spoof |
| te | genuine | 37.2009375 | genuine | genuine | inconclusive | genuine |
| hi | spoof | 5.42 | inconclusive | genuine | genuine | spoof |
| hi | spoof | 5.8886875 | spoof | spoof | spoof | spoof |
| hi | genuine | 7.1525 | genuine | genuine | genuine | spoof |
| hi | genuine | 11.2000625 | genuine | inconclusive | inconclusive | spoof |
| ta | spoof | 5.98 | genuine | inconclusive | inconclusive | spoof |
| ta | spoof | 6.0266875 | spoof | spoof | spoof | spoof |
| ta | genuine | 6.88275 | genuine | genuine | genuine | genuine |
| ta | genuine | 6.3125 | genuine | genuine | genuine | genuine |
| en | spoof | 3.6523125 | spoof | spoof | spoof | spoof |
| en | spoof | 3.84 | inconclusive | inconclusive | inconclusive | spoof |
| en | genuine | 11.24 | genuine | genuine | inconclusive | genuine |

## Reproduction

From backend with the normal backend dependencies and verified AASIST.pth installed, run the following for each of clean, noise, silence, changing both the variant and output name. The ZIP and per-clip output should remain local.

```sh
python scripts/day1_benchmark.py /path/to/phase15_3_parity_inputs.zip --variant clean --out clean.json
python -m pytest tests/test_audio_quality.py tests/test_day1_evidence.py
```

For a larger held-out test, pass the Phase 15 manifest.jsonl as input with --split test. Keep speakers, original sources and synthetic derivatives separate across development and test sets. Check human false positives, missed spoofs, decision coverage, and per-language errors before enabling anything in production.

## Decision

Keep production unchanged. None of the tested alternatives improves the original full-scan correct count. In particular, the experimental rule lowers noisy human false alarms from five to three by deferring two decisions. It also raises abstentions on clips with trailing silence from two to seven. An exploratory replay of overlap weighting alone on stored window margins left the aggregate counts unchanged for all three conditions. Overlap alone does not explain the errors observed here.

The noisy samples all passed the current signal quality check. Both Telugu human clips were flagged by Quick and Full after adding noise. Assess natural microphone noise and compressed phone recordings with held-out speakers before deciding on a noise gate or retraining. Treat this pilot as development data after examining these outcomes. Do not use these rates as accuracy claims for the live product.
