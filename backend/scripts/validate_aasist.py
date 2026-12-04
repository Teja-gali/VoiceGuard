"""Standalone evaluation script to validate AASIST on known-labelled real speech.

Fetches only individual labelled rows (no full dataset downloads) from:
- SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA (ODC-By License)
- openslr/librispeech_asr (CC-BY-4.0 License)

Compares VoiceGuard's DeepfakeService raw_score against official reference scores
when available and measures CPU processing time. Kept separate from unit tests.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import create_app  # noqa: E402

ASVSPOOF_ROWS_URL = (
    "https://datasets-server.huggingface.co/rows"
    "?dataset=SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA"
    "&config=default&split=test&offset=0&length=20"
)
LIBRISPEECH_ROWS_URL = (
    "https://datasets-server.huggingface.co/rows"
    "?dataset=openslr/librispeech_asr"
    "&config=clean&split=test&offset=0&length=2"
)
OFFICIAL_SCORES_URL = (
    "https://huggingface.co/SpeechAntiSpoofingBenchmarks/AASIST/raw/"
    "8c49a694d5fe22e1a4efda13f62c17086ff2e6d4/.eval_results/"
    "SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA/scores.txt"
)


def _fetch_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_bytes(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return resp.read()


def main() -> None:
    print("Fetching official ASVspoof2019_LA score header for parity check...")
    with urllib.request.urlopen(OFFICIAL_SCORES_URL, timeout=30) as resp:
        score_lines = resp.read(2500).decode("utf-8").splitlines()
    official_scores = {}
    for line in score_lines:
        parts = line.strip().split()
        if len(parts) == 2:
            official_scores[parts[0]] = float(parts[1])

    asv_data = _fetch_json(ASVSPOOF_ROWS_URL)
    libri_data = _fetch_json(LIBRISPEECH_ROWS_URL)

    # Select 4 bonafide (label==0) and 4 spoof (label==1) from ASVspoof2019_LA
    bonafide_rows = [r["row"] for r in asv_data["rows"] if r["row"]["label"] == 0][:4]
    spoof_rows = [r["row"] for r in asv_data["rows"] if r["row"]["label"] == 1][:4]

    samples: list[dict] = []
    for row in bonafide_rows + spoof_rows:
        utt_id = row["path"].replace(".flac", "")
        ground_truth = "genuine" if row["label"] == 0 else "spoof"
        samples.append(
            {
                "dataset": "SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA (ODC-By)",
                "id": row["path"],
                "ground_truth": ground_truth,
                "url": row["audio"][0]["src"],
                "official_score": official_scores.get(utt_id),
            }
        )

    for r in libri_data["rows"]:
        row = r["row"]
        samples.append(
            {
                "dataset": "openslr/librispeech_asr clean/test (CC-BY-4.0)",
                "id": f"librispeech_{row['id']}.flac",
                "ground_truth": "genuine",
                "url": row["audio"][0]["src"],
                "official_score": None,
            }
        )

    with TestClient(create_app()) as client:
        print(
            f"\n{'Sample':<26} | {'GT':<7} | {'Pred':<7} | {'RawScore':>10} | "
            f"{'Official':>10} | {'SpoofLogit':>10} | {'Time(ms)':>8}"
        )
        print("-" * 96)
        for s in samples:
            audio_bytes = _fetch_bytes(s["url"])
            resp = client.post(
                "/api/detection/analyze",
                files={"file": (s["id"], audio_bytes, "audio/flac")},
            )
            assert resp.status_code == 200, f"Failed on {s['id']}: {resp.text}"
            body = resp.json()
            off_str = f"{s['official_score']:10.6f}" if s["official_score"] is not None else "       N/A"
            print(
                f"{s['id']:<26} | {s['ground_truth']:<7} | {body['result']:<7} | "
                f"{body['raw_score']:10.6f} | {off_str} | "
                f"{body['spoof_logit']:10.6f} | {body['processing_time_ms']:8.2f}"
            )


if __name__ == "__main__":
    main()
