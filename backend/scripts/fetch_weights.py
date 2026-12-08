"""Download and SHA-256 verify pretrained AASIST & ECAPA-TDNN weights using stdlib HTTP."""

from __future__ import annotations

import hashlib
import os
import sys
import urllib.request
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]

WEIGHT_SPECS: tuple[dict[str, str], ...] = (
    {
        "rel_path": "app/models/aasist/AASIST.pth",
        "url": "https://raw.githubusercontent.com/clovaai/aasist/a04c9863f63d44471dde8a6abcb3b082b07cd1d1/models/weights/AASIST.pth",
        "sha256": "51d2d9cf0738172f61e2a384ec50a54a55363240f67c971ed55a92435bc1a1c0",
    },
    {
        "rel_path": "app/models/ecapa/embedding_model.ckpt",
        "url": "https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb/resolve/0f99f2d0ebe89ac095bcc5903c4dd8f72b367286/embedding_model.ckpt",
        "sha256": "0575cb64845e6b9a10db9bcb74d5ac32b326b8dc90352671d345e2ee3d0126a2",
    },
    {
        "rel_path": "app/models/ecapa/classifier.ckpt",
        "url": "https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb/resolve/0f99f2d0ebe89ac095bcc5903c4dd8f72b367286/classifier.ckpt",
        "sha256": "fd9e3634fe68bd0a427c95e354c0c677374f62b3f434e45b78599950d860d535",
    },
    {
        "rel_path": "app/models/ecapa/mean_var_norm_emb.ckpt",
        "url": "https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb/resolve/0f99f2d0ebe89ac095bcc5903c4dd8f72b367286/mean_var_norm_emb.ckpt",
        "sha256": "cd70225b05b37be64fc5a95e24395d804231d43f74b2e1e5a513db7b69b34c33",
    },
    {
        "rel_path": "app/models/ecapa/label_encoder.txt",
        "url": "https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb/resolve/0f99f2d0ebe89ac095bcc5903c4dd8f72b367286/label_encoder.txt",
        "sha256": "e13c3a167bb4112685670ee896d20e2b565af16b3a4ceeaa8689fa4d22adb8b9",
    },
)


def sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest().lower()


def _make_readable(path: Path) -> None:
    if os.name == "posix":
        os.chmod(path, 0o644)


def ensure_weight(spec: dict[str, str], *, base_dir: Path = BACKEND_ROOT, timeout_sec: float = 180.0) -> Path:
    target = base_dir / spec["rel_path"]
    expected = spec["sha256"].lower()
    target.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "posix":
        os.chmod(target.parent, 0o755)

    if target.is_file():
        actual = sha256_file(target)
        if actual == expected:
            _make_readable(target)
            print(f"[OK] {spec['rel_path']} verified ({actual[:12]}...)")
            return target
        print(f"[WARN] Checksum mismatch on existing {spec['rel_path']}; re-downloading...")

    tmp_path = target.with_suffix(target.suffix + ".part")
    hasher = hashlib.sha256()
    req = urllib.request.Request(
        spec["url"],
        headers={"User-Agent": "VoiceGuard-ModelFetcher/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        if getattr(resp, "status", 200) >= 400:
            raise RuntimeError(f"HTTP {resp.status} downloading {spec['url']}")
        with tmp_path.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 512)
                if not chunk:
                    break
                out.write(chunk)
                hasher.update(chunk)

    actual = hasher.hexdigest().lower()
    if actual != expected:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"SHA-256 verification failed for {spec['rel_path']}: expected {expected}, got {actual}"
        )

    os.replace(tmp_path, target)
    _make_readable(target)
    size_mb = target.stat().st_size / (1024 * 1024)
    print(f"[DOWNLOADED] {spec['rel_path']} ({size_mb:.2f} MB, {actual[:12]}...)")
    return target


def ensure_all_weights(base_dir: Path | None = None, *, timeout_sec: float = 180.0) -> dict[str, Path]:
    """Download and SHA-256 verify all AASIST and ECAPA-TDNN weights into base_dir."""
    root = (base_dir or BACKEND_ROOT).resolve()
    resolved: dict[str, Path] = {}
    for spec in WEIGHT_SPECS:
        resolved[spec["rel_path"]] = ensure_weight(spec, base_dir=root, timeout_sec=timeout_sec)
    return resolved


def main() -> int:
    ensure_all_weights(BACKEND_ROOT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
