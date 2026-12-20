# Day 2 multilingual fine-tuning pilot

Prepared 128 unique utterances (692.1 seconds). Each of Telugu, Hindi, Tamil and English contributes 12 human and 12 synthetic training clips, plus four of each for validation. Label 0 means spoof, 1 means human. Use these 96 training and 32 validation clips to check the pipeline. They cannot support a production accuracy claim.

## Sources and use

This is a noncommercial research selection. Only locators and checksums are included. Review the upstream terms and attribution requirements before fetching, sharing, or using the data or derived models.

- Google volunteers via [OpenSLR 66](https://www.openslr.org/66/) and [OpenSLR 65](https://www.openslr.org/65/) provide Telugu and Tamil recordings (CC BY-SA 4.0). File prefixes identify speaker groups.
- Hindi uses Mozilla Common Voice via [the 22.0 mirror](https://huggingface.co/datasets/fsicoli/common_voice_22_0), train and dev (CC0 per mirror). Group codes derive from client IDs.
- [IndicSynth](https://huggingface.co/datasets/vdivyasharma/IndicSynth) provides Indian synthetic speech (CC BY-NC 4.0). Groups include available source and target IDs within language. Known IDs from sampled Day 1 IndicSynth pages were excluded during selection.
- English uses the [ASVspoof 2019 LA mirror](https://huggingface.co/datasets/Bisher/ASVspoof_2019_LA), upstream train and validation, with labels inverted to VoiceGuard conventions. Consult the [original corpus](https://doi.org/10.7488/ds/2555) for terms. The mirror has no explicit license tag. Pretrained AASIST may have seen this material.

## Checks and limitations

The manifest is a fixed convenience sample. SHA-256 is computed on decoded 16 kHz mono PCM16 audio represented as little-endian float32. The verifier rejects repeated hashes, any exact match with the 200 Day 1 panel or 15 original pilot clips, missing cells and shared group codes between splits. There are 38 training and 15 validation group codes. Codes cannot establish identity across datasets. Different encodings, related transcripts and speaker aliases can escape these checks.

In the training set there are 18 FreeVC24, 18 XTTS v2, eight A01 and four A03 spoofs. Validation includes 12 FreeVC24, three A03 and one A01. It has no XTTS v2 coverage. Indian classes come from different corpora. English human speech has only one speaker per split. Use matched channels and additional speakers and generators before making deployment decisions. Keep new independent test audio out of tuning.

## Run from the repository root

Use the backend Python environment with NumPy, SciPy, SoundFile with MP3 decoding, PyTorch and the verified AASIST checkpoint. Write outside the repository.

```sh
python -m unittest discover -s research -p test_day2.py
python research/day2_prepare.py ../voiceguard-day2
python research/day2_smoke.py ../voiceguard-day2
```

The builder resolves pinned viewer rows or byte ranges, verifies each recording, and rechecks existing outputs on restart. Network throttling or changed archives can interrupt a rebuild. Respect source rate limits. Never disable hash checks to continue.

Locally verified all 128 prepared clips and replayed the 48 archive members from cached ranges. A fresh end-to-end network rebuild was not tested. Five unit tests passed. The smoke check ran one SGD update on a disposable copy of the classifier with one training clip per language and label. No validation data was used for gradient updates. No checkpoint was saved or deployed.
