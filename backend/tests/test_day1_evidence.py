"""Exercise real preprocessing and quality decisions with controlled model scores."""
import unittest
from unittest.mock import Mock

import numpy as np

from app.services.deepfake_service import DeepfakeService
from app.utils.audio import AudioValidationError, preprocess_audio
from app.utils.window_evidence import support_weights


def tone(size):
    return (6000 * np.sin(2 * np.pi * 220 * np.arange(size) / 16000)).astype('<i2')


def run_case(pcm, scores, candidate=True, mode="full_recording"):
    service = DeepfakeService()
    service._model = object()
    service._score_window_array = Mock(side_effect=[(v, 0., v) for v in scores])
    return service.analyze_preprocessed(
        preprocess_audio(pcm.tobytes(), audio_format="pcm"),
        analysis_mode=mode, evaluate_candidate=candidate,
    )


class EvidenceTests(unittest.TestCase):
    def test_overlap(self):
        self.assertEqual(support_weights([(0, 64600), (64600, 129200), (79400, 144000)]),
                         [64600, 39700, 39700])

    def test_coverage(self):
        for n in range(64601, 1920001, 5501):
            spans = [(i, i+64600) for i in range(0, n-64600+1, 64600)]
            if spans[-1][1] < n:
                spans.append((n-64600, n))
            self.assertAlmostEqual(sum(support_weights(spans)), n)

    def test_overlap_changes_raw_score_and_flags_conflict(self):
        x = tone(144000)
        before = run_case(x, [6, -4, -4], False)
        after = run_case(x, [6, -4, -4])
        self.assertAlmostEqual(before["logit_margin"], -2/3, places=5)
        self.assertAlmostEqual(after["logit_margin"], 70000/144000, places=5)
        self.assertEqual(after["rule_based_risk"]["level"], "inconclusive")

    def test_late_spoof_evidence(self):
        result = run_case(tone(193800), [8, 8, -6])
        self.assertTrue(result["is_inconclusive"])
        self.assertIn("opposing", result["rule_based_risk"]["basis"])

    def test_quiet_tail(self):
        x = np.concatenate([tone(64600), np.zeros(64600, dtype='<i2')])
        self.assertEqual(run_case(x, [4, -10])["logit_margin"], 4)

    def test_silence_rejected(self):
        with self.assertRaises(AudioValidationError):
            run_case(np.zeros(144000, dtype='<i2'), [])

    def test_borderline_negative(self):
        r = run_case(tone(64000), [-0.2], False, "first_window")
        self.assertEqual(r["result"], "spoof")
        self.assertTrue(r["is_inconclusive"])
        self.assertEqual(r["rule_based_risk"]["level"], "inconclusive")

    def test_short_parity(self):
        for v in (-4, 4):
            x = tone(48000)
            a = run_case(x, [v], False, "first_window")
            b = run_case(x, [v])
            self.assertEqual(a["result"], b["result"])
            self.assertEqual(a["logit_margin"], b["logit_margin"])
            self.assertFalse(b["is_inconclusive"])

class PilotTests(unittest.TestCase):
    def test_metrics_keep_abstentions_in_denominator(self):
        from scripts.day1_benchmark import metrics
        rows = [{"truth": "genuine", "candidate": x} for x in
                ("genuine", "spoof", "inconclusive", "inconclusive")]
        summary = metrics(rows, "candidate")
        self.assertEqual(summary["correct_fraction_all"], .25)
        self.assertEqual(summary["decisive_coverage"], .5)
        self.assertEqual(summary["false_alarms"], 1)

    def test_zip_pairing(self):
        import hashlib
        import io
        import json
        from pathlib import Path
        import tempfile
        import wave
        import zipfile
        from scripts.day1_benchmark import evaluate, summary
        pcm = tone(144000)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setparams((1, 2, 16000, 0, "NONE", "NONE"))
            w.writeframes(pcm.tobytes())
        digest = hashlib.sha256((pcm.astype("<f4") / 32768.0).tobytes()).hexdigest()
        rec = {"relative_path": "audio/example.wav", "waveform_sha256": digest,
               "sample_id": "example", "ground_truth_label": "genuine", "language": "te"}
        ref = {digest: dict(rec, predicted_label="bonafide")}
        model = DeepfakeService()
        model._model = object()
        model._score_window_array = Mock(return_value=(4., 0., 4.))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "pilot.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("audio_root/audio/example.wav", buf.getvalue())
                z.writestr("parity_cases.jsonl", "\n".join(json.dumps(dict(rec, window_mode=m))
                           for m in ("first_4s", "full_recording")))
            rows = evaluate(model, path, "test", ref)
            self.assertEqual(len(rows), 1)
            self.assertEqual(summary(rows)["wav2vec"]["correct"], 1)
            self.assertEqual(summary(rows)["candidate"]["both_decisive"], 1)
            self.assertEqual(len(rows[0]["windows"]), 3)
            with self.assertRaises(KeyError):
                evaluate(model, path, "test", {})
