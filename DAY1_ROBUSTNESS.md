# Day 1 • AASIST robustness study

## Decision

Keep the experimental preprocessing offline. With added noise, adjusted Quick still flagged 59 of 100 human clips and missed five spoofs, up from three. Adjusted Full still flagged 67 human clips. Original Full flagged 24 of 25 Telugu and all 25 Hindi human clips under noise. Even perfect agreement between modes can accompany a wrong prediction.

For the demonstration, retain the beta warning and present both error types. Test a re-record prompt on a separate set of noisy human and spoof speech before considering a rollout. When both modes disagree, surface the disagreement. Avoid using this panel to select a new threshold.

## Multilingual panel

200 distinct waveforms, 25 human-labelled and 25 spoof-labelled per language. The same clips appear twice, once as supplied after standardization and once with deterministic white noise at 15 dB SNR. These are 200 recordings, not 400 independent trials. Correct counts include all clips in the denominator. A missed spoof here means a definite human prediction. Inconclusive outcomes are reported separately.


| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 131/200 | 6/100 | 47/100 | 16 | — |
| clean | full | 127/200 | 17/100 | 29/100 | 27 | 22/162 |
| clean | adjusted quick | 131/200 | 6/100 | 47/100 | 16 | — |
| clean | adjusted full | 127/200 | 17/100 | 29/100 | 27 | 22/162 |
| noise | quick | 108/200 | 65/100 | 3/100 | 24 | — |
| noise | full | 109/200 | 69/100 | 0/100 | 22 | 3/166 |
| noise | adjusted quick | 124/200 | 59/100 | 5/100 | 12 | — |
| noise | adjusted full | 117/200 | 67/100 | 0/100 | 16 | 6/173 |

On clean inputs, the original modes gave opposite definite predictions on 22 recordings. Quick was correct on 8 and Full on 14. The preprocessing changed 1/200 waveforms.

On noise inputs, the original modes gave opposite definite predictions on 3 recordings. Quick was correct on 0 and Full on 3. The preprocessing changed 200/200 waveforms.

## Breakdown by language

### Telugu 

| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 30/50 | 2/25 | 17/25 | 1 | — |
| clean | full | 28/50 | 5/25 | 11/25 | 6 | 10/43 |
| clean | adjusted quick | 30/50 | 2/25 | 17/25 | 1 | — |
| clean | adjusted full | 28/50 | 5/25 | 11/25 | 6 | 10/43 |
| noise | quick | 22/50 | 21/25 | 2/25 | 5 | — |
| noise | full | 25/50 | 24/25 | 0/25 | 1 | 2/44 |
| noise | adjusted quick | 23/50 | 20/25 | 3/25 | 4 | — |
| noise | adjusted full | 26/50 | 24/25 | 0/25 | 0 | 4/46 |


### Hindi 

| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 33/50 | 1/25 | 12/25 | 4 | — |
| clean | full | 28/50 | 5/25 | 12/25 | 5 | 1/42 |
| clean | adjusted quick | 33/50 | 1/25 | 12/25 | 4 | — |
| clean | adjusted full | 28/50 | 5/25 | 12/25 | 5 | 1/42 |
| noise | quick | 22/50 | 25/25 | 0/25 | 3 | — |
| noise | full | 25/50 | 25/25 | 0/25 | 0 | 0/47 |
| noise | adjusted quick | 22/50 | 23/25 | 2/25 | 3 | — |
| noise | adjusted full | 22/50 | 24/25 | 0/25 | 4 | 0/44 |


### Tamil 

| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 22/50 | 2/25 | 18/25 | 8 | — |
| clean | full | 29/50 | 6/25 | 6/25 | 9 | 11/35 |
| clean | adjusted quick | 22/50 | 2/25 | 18/25 | 8 | — |
| clean | adjusted full | 29/50 | 6/25 | 6/25 | 9 | 11/35 |
| noise | quick | 29/50 | 13/25 | 1/25 | 7 | — |
| noise | full | 26/50 | 13/25 | 0/25 | 11 | 0/38 |
| noise | adjusted quick | 34/50 | 12/25 | 0/25 | 4 | — |
| noise | adjusted full | 33/50 | 14/25 | 0/25 | 3 | 0/43 |


### English 

| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 46/50 | 1/25 | 0/25 | 3 | — |
| clean | full | 42/50 | 1/25 | 0/25 | 7 | 0/42 |
| clean | adjusted quick | 46/50 | 1/25 | 0/25 | 3 | — |
| clean | adjusted full | 42/50 | 1/25 | 0/25 | 7 | 0/42 |
| noise | quick | 35/50 | 6/25 | 0/25 | 9 | — |
| noise | full | 33/50 | 7/25 | 0/25 | 10 | 1/37 |
| noise | adjusted quick | 45/50 | 4/25 | 0/25 | 1 | — |
| noise | adjusted full | 36/50 | 5/25 | 0/25 | 9 | 2/40 |

## Pilot with silence stress

| Condition | Processing | Correct | Human flagged as spoof | Spoof called human | Inconclusive | Opposite Quick and Full / both decisive |
|---|---|---:|---:|---:|---:|---:|
| clean | quick | 12/15 | 0/7 | 1/8 | 2 | — |
| clean | full | 11/15 | 0/7 | 1/8 | 3 | 0/11 |
| clean | adjusted quick | 12/15 | 0/7 | 1/8 | 2 | — |
| clean | adjusted full | 11/15 | 0/7 | 1/8 | 3 | 0/11 |
| silence | quick | 12/15 | 0/7 | 1/8 | 2 | — |
| silence | full | 11/15 | 0/7 | 2/8 | 2 | 0/12 |
| silence | adjusted quick | 12/15 | 0/7 | 1/8 | 2 | — |
| silence | adjusted full | 12/15 | 0/7 | 1/8 | 2 | 0/12 |
| noise | quick | 11/15 | 4/7 | 0/8 | 0 | — |
| noise | full | 10/15 | 5/7 | 0/8 | 0 | 1/15 |
| noise | adjusted quick | 11/15 | 4/7 | 0/8 | 0 | — |
| noise | adjusted full | 10/15 | 5/7 | 0/8 | 0 | 1/15 |

The 15 pilot recordings exclude three synthetic math probes. Adding two seconds of zeros increased Full misses from one to two. Trimming reduced that count to one. A run of zeros can include samples already in the original, so trimming need not reconstruct the exact original clip. White-noise filtering left Full false alarms at five of seven human clips in this pilot. The original Quick and Full labels matched all 45 earlier pilot conditions.

## Methods and limits

* The research runner uses the AASIST checkpoint with SHA-256 `51d2d9cf0738172f61e2a384ec50a54a55363240f67c971ed55a92435bc1a1c0`, CPU PyTorch, 16 kHz mono, the existing quality gate, and the default margin band. Quick uses the first 64,600 samples with the existing short-input handling. Full averages window margins with an end-aligned tail. Identical windows within one recording reuse scores. No fitting or threshold tuning.
* Adjusted runs strip at least half a second of trailing digital zeros if at least half a second remains. A spectral filter runs only when quiet-frame flatness reaches 0.22 and 15th-percentile RMS reaches 0.001. It estimates noise from the quietest eighth of STFT frames. This trial is separate from the overlap experiment in DAY1_PILOT.md.
* The panel uses accessible pages at several dataset offsets and samples across those pages. Recordings shorter than one second, very low peak signals, exact repeats and pilot waveform matches were excluded. No class balancing by duration or recording environment. The test label in the local manifest marks this evaluation only. Upstream splits are preserved in panel.json.
* Human labels assume SPRINGLab IndicTTS read speech and LibriSpeech train.clean.100. Spoof labels come from IndicSynth (50 FreeVC24 and 25 XTTS v2) and ASVspoof2019 LA test (upstream label 1 remapped to local spoof 0). Only five English human speaker IDs and three IndicSynth source speaker IDs per language are represented. Speaker and training-set separation are unverified. Class is confounded with corpus, so language differences cannot be attributed to language alone.
* These clips cannot establish performance on phone calls, independent speakers, replay attacks or real room noise. No ECAPA speaker matching was tested. Keep this panel for regression checks. Collect disjoint speakers, devices and generators with both classes per channel for any future training and held-out testing.

## Reproduction

Use a backend environment with model weights installed and review each dataset's terms before downloading. Run from the repository root. Use fresh output paths outside the repository. Public viewer revisions or encodings may change, in which case the downloader rejects mismatches. Pilot reproduction requires the original ZIP.

```sh
python research/reproduce_panel.py ../vg-panel
OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 python backend/scripts/noise_trial.py ../vg-panel/manifest.jsonl ../expanded.jsonl --modes clean noise
python backend/scripts/noise_report.py ../expanded.jsonl --expected 200
python backend/scripts/noise_trial.py ../phase15_3_parity_inputs.zip ../pilot.jsonl
python backend/scripts/noise_report.py ../pilot.jsonl --expected 15 --modes clean silence noise
```

