"""Standalone validation of POST /api/analysis/combined on real labelled speech.

Fetches individual small audio clips (no full dataset downloads) from:
- openslr/librispeech_asr (clean/test, CC-BY-4.0) for genuine same/different-speaker pairs
- SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA (test, ODC-By) for genuine & spoofed speech

Measures per-stage and total sequential CPU latency as well as Windows Working Set
RAM before load, after startup singleton loading, and after combined inference.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes
import json
import sys
import urllib.request
from collections import defaultdict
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


class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("cb", ctypes.wintypes.DWORD),
        ("PageFaultCount", ctypes.wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def _win_rss_mb() -> tuple[float, float]:
    k32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi
    k32.GetCurrentProcess.restype = ctypes.wintypes.HANDLE
    psapi.GetProcessMemoryInfo.argtypes = [
        ctypes.wintypes.HANDLE,
        ctypes.POINTER(_PROCESS_MEMORY_COUNTERS),
        ctypes.wintypes.DWORD,
    ]
    psapi.GetProcessMemoryInfo.restype = ctypes.wintypes.BOOL
    pmc = _PROCESS_MEMORY_COUNTERS()
    pmc.cb = ctypes.sizeof(pmc)
    psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb)
    return round(pmc.WorkingSetSize / 1048576, 1), round(pmc.PeakWorkingSetSize / 1048576, 1)


def _fetch_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_bytes(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as resp:
        return resp.read()


def main() -> None:
    print("Windows RAM before startup (WS / Peak MB):", _win_rss_mb())

    by_speaker: dict[int, list[dict]] = defaultdict(list)
    for offset in (0, 100, 250):
        page_url = (
            "https://datasets-server.huggingface.co/rows"
            "?dataset=openslr/librispeech_asr"
            f"&config=clean&split=test&offset={offset}&length=10"
        )
        ds = _fetch_json(page_url)
        for item in ds["rows"]:
            row = item["row"]
            by_speaker[row["speaker_id"]].append(row)

    speakers = [spk for spk, rows in by_speaker.items() if len(rows) >= 2][:2]
    assert len(speakers) >= 2, f"Expected >=2 speakers with >=2 clips, got {list(by_speaker.keys())}"

    asv_data = _fetch_json(ASVSPOOF_ROWS_URL)
    asv_columns = list(asv_data["rows"][0]["row"].keys()) if asv_data.get("rows") else []
    bonafide_row = next(r["row"] for r in asv_data["rows"] if r["row"]["label"] == 0)
    spoof_row = next(r["row"] for r in asv_data["rows"] if r["row"]["label"] == 1)

    spk_a_1, spk_a_2 = by_speaker[speakers[0]][0], by_speaker[speakers[0]][1]
    spk_b_1 = by_speaker[speakers[1]][0]

    audio_cache = {
        "a1": (f"libri_{spk_a_1['id']}.flac", _fetch_bytes(spk_a_1["audio"][0]["src"])),
        "a2": (f"libri_{spk_a_2['id']}.flac", _fetch_bytes(spk_a_2["audio"][0]["src"])),
        "b1": (f"libri_{spk_b_1['id']}.flac", _fetch_bytes(spk_b_1["audio"][0]["src"])),
        "asv_real": (bonafide_row["path"], _fetch_bytes(bonafide_row["audio"][0]["src"])),
        "asv_spoof": (spoof_row["path"], _fetch_bytes(spoof_row["audio"][0]["src"])),
    }

    cases = [
        ("Genuine Same Speaker (LibriSpeech)", "a1", "a2"),
        ("Genuine Different Speakers (LibriSpeech)", "a1", "b1"),
        ("Genuine Ref + Spoof Suspected (LibriSpeech + ASVspoof)", "a1", "asv_spoof"),
        ("ASVspoof Bonafide Ref + Spoof Suspected", "asv_real", "asv_spoof"),
        ("Spoof Ref + Genuine Suspected (Untrusted Ref guard)", "asv_spoof", "a1"),
    ]

    with TestClient(create_app()) as client:
        print("Windows RAM after AASIST + ECAPA lifespan load (WS / Peak MB):", _win_rss_mb())
        print("ASVspoof2019_LA row columns:", asv_columns)
        print(
            "\nNote: Public ASVspoof2019_LA HuggingFace rows used here only contain"
            " audio/label/path (no target speaker ID matching LibriSpeech), so"
            " matched-speaker voice-cloning ground truth is NOT claimed from this run.\n"
        )
        print(
            f"{'Case':<52} | {'Ref':<7} | {'Susp':<7} | {'Spk':<17} | {'Cos':>7} | "
            f"{'Code':<25} | {'Risk':<19} | {'TotalMs':>8}"
        )
        print("-" * 165)

        for label, k1, k2 in cases:
            f1_name, f1_bytes = audio_cache[k1]
            f2_name, f2_bytes = audio_cache[k2]
            resp = client.post(
                "/api/analysis/combined",
                files={
                    "file1": (f1_name, f1_bytes, "audio/flac"),
                    "file2": (f2_name, f2_bytes, "audio/flac"),
                },
            )
            assert resp.status_code == 200, f"HTTP {resp.status_code}: {resp.text}"
            body = resp.json()
            t = body["processing_times_ms"]
            print(
                f"{label:<52} | "
                f"{body['reference_authenticity']['result']:<7} | "
                f"{body['suspected_authenticity']['result']:<7} | "
                f"{body['speaker_verification']['result']:<17} | "
                f"{body['speaker_verification']['cosine_similarity']:7.4f} | "
                f"{body['assessment_code']:<25} | "
                f"{body['risk_level']:<19} | "
                f"{t['total_ms']:8.1f}"
            )
            print(
                f"   timings_ms: ref_aasist={t['reference_aasist_ms']}, "
                f"susp_aasist={t['suspected_aasist_ms']}, ecapa={t['ecapa_verification_ms']}, "
                f"ref_reliable={body['reference_reliable']}, "
                f"identity_trusted={body['identity_conclusion_trusted']}"
            )

        print("\nWindows RAM after combined inference (WS / Peak MB):", _win_rss_mb())


if __name__ == "__main__":
    main()
