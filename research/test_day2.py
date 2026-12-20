import json
import unittest

from day2_prepare import HERE, validate, verify


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.rows = list(map(json.loads,(HERE/'day2_sources.jsonl').read_text().splitlines()))

    def test_complete(self):
        validate(self.rows)

    def test_cross_split_group(self):
        a = next(r for r in self.rows if r['split']=='train')
        b = next(r for r in self.rows if r['split']=='validation')
        b['groups'].extend(a['groups'])
        with self.assertRaisesRegex(ValueError,'Speaker group'):
            validate(self.rows)

    def test_overlap(self):
        for h in [(HERE/'pilot_hashes.txt').read_text().splitlines()[0],
                  self.rows[-1]['waveform_sha256'],
                  next(iter(json.loads((HERE/'panel.json').read_text())[0]['pages'].values()))[0][1]]:
            self.rows[0]['waveform_sha256'] = h
            with self.assertRaisesRegex(ValueError,'Blocked'):
                validate(self.rows)

    def test_missing(self):
        with self.assertRaisesRegex(ValueError,'unbalanced'):
            validate(self.rows[:-1])

    def test_wrong_waveform(self):
        import io
        import numpy as np
        import soundfile as sf
        r = self.rows[0]
        buf = io.BytesIO()
        sf.write(buf,np.zeros(r['num_samples']),16000,format='WAV')
        with self.assertRaisesRegex(ValueError,'hash'):
            verify(buf.getvalue(),r)
