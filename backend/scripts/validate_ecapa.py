"""Standalone validation of ECAPA-TDNN threshold on real genuine speech samples.

Fetches small individual CC-BY-4.0 speech utterances from openslr/librispeech_asr
(clean/test split) grouped by ground-truth speaker_id, evaluates same-speaker and
different-speaker pairs via POST /api/speaker/verify, and reports threshold accuracy
plus combined AASIST + ECAPA Windows Working Set RAM usage.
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

LIBRISPEECH_ROWS_URL = (
    "https://datasets-server.huggingface.co/rows"
    "?dataset=openslr/librispeech_asr"
    "&config=clean&split=test&offset=0&length=100"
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
    print("RAM before app startup (WS / Peak MB):", _win_rss_mb())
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

    # Pick 3 speakers that each have >= 2 distinct utterances
    speakers = [spk for spk, rows in by_speaker.items() if len(rows) >= 2][:3]
    assert len(speakers) >= 3, f"Expected at least 3 speakers, found {list(by_speaker.keys())}"

    cache: dict[str, bytes] = {}
    pairs: list[tuple[str, dict, dict]] = []

    # 3 same-speaker pairs (different utterances by same speaker)
    for spk in speakers:
        u1, u2 = by_speaker[spk][0], by_speaker[spk][1]
        pairs.append(("same_speaker", u1, u2))

    # 3 different-speaker pairs
    pairs.append(("different_speaker", by_speaker[speakers[0]][0], by_speaker[speakers[1]][0]))
    pairs.append(("different_speaker", by_speaker[speakers[1]][0], by_speaker[speakers[2]][0]))
    pairs.append(("different_speaker", by_speaker[speakers[0]][0], by_speaker[speakers[2]][0]))

    for _, u1, u2 in pairs:
        for u in (u1, u2):
            if u["id"] not in cache:
                cache[u["id"]] = _fetch_bytes(u["audio"][0]["src"])

    with TestClient(create_app()) as client:
        print("RAM after AASIST + ECAPA startup load (WS / Peak MB):", _win_rss_mb())
        print(
            f"\n{'Pair':<32} | {'GT':<17} | {'Pred':<17} | {'Cosine':>8} | {'Thr':>5} | {'Time(ms)':>8}"
        )
        print("-" * 102)
        correct = 0
        for gt, u1, u2 in pairs:
            resp = client.post(
                "/api/speaker/verify",
                files={
                    "file1": (f"{u1['id']}.flac", cache[u1["id"]], "audio/flac"),
                    "file2": (f"{u2['id']}.flac", cache[u2["id"]], "audio/flac"),
                },
            )
            assert resp.status_code == 200, f"HTTP {resp.status_code}: {resp.text}"
            body = resp.json()
            if body["result"] == gt:
                correct += 1
            pair_name = f"{u1['speaker_id']}:{u1['id']} vs {u2['speaker_id']}:{u2['id']}"
            print(
                f"{pair_name:<32} | {gt:<17} | {body['result']:<17} | "
                f"{body['cosine_similarity']:8.4f} | {body['threshold']:5.2f} | {body['processing_time_ms']:8.2f}"
            )
        print(f"\nAccuracy at threshold={body['threshold']:.2f}: {correct}/{len(pairs)}")
        print("RAM after speaker inference (WS / Peak MB):", _win_rss_mb())


if __name__ == "__main__":
    main()
