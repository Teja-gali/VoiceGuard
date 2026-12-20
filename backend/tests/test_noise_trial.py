import sys
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from noise_trial import filter_noise, scan, trim_padding


class AcousticTrialTests(TestCase):
    def setUp(self):
        self.voice = (.2*np.cos(2*np.pi*210*np.arange(48000)/16000)).astype(np.float32)

    def test_only_digital_tail(self):
        x = self.voice.copy()
        x[500:10000] = 0
        np.testing.assert_array_equal(trim_padding(np.pad(x, (0, 32000))), x)
        short = np.pad(x, (0, 7999))
        self.assertIs(trim_padding(short), short)
        quiet = np.pad(x, (0, 9000), constant_values=1e-5)
        self.assertIs(trim_padding(quiet), quiet)

    def test_silence(self):
        x = np.zeros(16000, dtype=np.float32)
        self.assertIs(trim_padding(x), x)
        model = Mock()
        self.assertEqual(scan(model, x, {}), ['inconclusive']*2)
        model._score_window_array.assert_not_called()

    def test_preserve_clean_tone(self):
        self.assertIs(filter_noise(self.voice), self.voice)

    def test_broadband_is_finite_and_deterministic(self):
        x = np.random.default_rng(27).normal(0, .02, 48007).astype(np.float32)
        before = x.copy()
        y = filter_noise(x)
        self.assertEqual(x.shape, y.shape)
        self.assertTrue(np.isfinite(y).all())
        self.assertLess(np.std(y), np.std(x))
        np.testing.assert_array_equal(y, filter_noise(x))
        np.testing.assert_array_equal(before, x)

    def test_scan_does_not_replace_quick_with_full(self):
        x = np.concatenate([self.voice, .8*self.voice])
        model = Mock()
        model._score_window_array.side_effect = [(2., 0., 2.), (-5., 0., -5.)]
        cache = {}
        for _ in range(2):
            self.assertEqual(scan(model, x, cache), ['genuine', 'spoof'])
        self.assertEqual(model._score_window_array.call_count, 2)


class ReportTests(TestCase):
    def test_abstention_and_flip_denominators(self):
        from noise_report import report
        a = dict(sample='one', language='te', truth='genuine', mode='clean',
                 quick='inconclusive', full='spoof', adjusted_quick='genuine',
                 adjusted_full='spoof', changed=True)
        b = dict(a, sample='two', truth='spoof', quick='spoof', full='genuine')
        result = report([a,b], ['clean'], 2)['clean']['all']
        self.assertEqual(result['quick']['correct_fraction_all'], .5)
        self.assertEqual(result['full']['false_alarms'], 1)
        self.assertEqual(result['full']['missed_spoofs'], 1)
        self.assertEqual(result['consistency'], dict(opposite=1, both_decisive=1))

    def test_reject_unmatched_and_duplicate_inputs(self):
        from noise_report import report
        a = dict(sample='one', language='te', truth='genuine', mode='clean',
                 quick='spoof', full='spoof', adjusted_quick='genuine',
                 adjusted_full='spoof', changed=True)
        for rows in ([a,a], [a], [a,dict(a,mode='noise',truth='spoof')]):
            with self.assertRaises(ValueError):
                report(rows, ['clean','noise'], 1)
