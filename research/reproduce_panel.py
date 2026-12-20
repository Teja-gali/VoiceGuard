"""Recreate a research-only audio panel from public dataset rows after reviewing their terms."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import urlopen

import numpy as np
from scipy.signal import resample_poly
import soundfile as sf


def get(url):
    if urlparse(url).scheme != 'https' or urlparse(url).hostname != 'datasets-server.huggingface.co':
        raise ValueError("Expected a Hugging Face datasets-server URL")
    with urlopen(url, timeout=60) as response:
        return response.read()


def prepare(output):
    output.mkdir(parents=True, exist_ok=True)
    records = []
    seen = set()
    for source in json.loads(Path(__file__).with_name('panel.json').read_text()):
        for start, clips in source['pages'].items():
            params = dict(dataset=source['dataset'], config=source['config'], split=source['split'],
                          offset=start, length=50)
            data = json.loads(get('https://datasets-server.huggingface.co/rows?' + urlencode(params)))
            rows = {r['row_idx']: r['row'] for r in data['rows']}
            for idx, expected in clips:
                row = rows[idx]
                if 'ASVspoof2019_LA' in source['dataset'] and int(row['label']) != 1:
                    raise ValueError('Unexpected ASVspoof label')
                url = row['audio'][0]['src']
                if source['revision'] not in url:
                    raise ValueError("Dataset revision changed. Audit the new revision separately.")
                signal, sr = sf.read(io.BytesIO(get(url)), dtype='float32', always_2d=True)
                x = signal.mean(axis=1)
                if sr != 16000:
                    g = math.gcd(sr, 16000)
                    x = resample_poly(x, 16000//g, sr//g)
                buf = io.BytesIO()
                sf.write(buf, x, 16000, format='WAV', subtype='PCM_16')
                decoded, _ = sf.read(io.BytesIO(buf.getvalue()), dtype='float32')
                digest = hashlib.sha256(decoded.astype('<f4').tobytes()).hexdigest()
                if digest != expected or digest in seen:
                    raise ValueError(f"Duplicate or changed audio at {source['dataset']} row {idx}")
                seen.add(digest)
                sample = f"{source['language']}_{source['label']}_{idx}"
                file = output / (sample + '.wav')
                if file.exists() and file.read_bytes() != buf.getvalue():
                    raise FileExistsError(file)
                if not file.exists():
                    file.write_bytes(buf.getvalue())
                records.append(dict(sample_id=sample, audio_path=file.name, split='test',
                                    source_dataset=source['dataset'], row_idx=idx,
                                    language=source['language'], label=source['label'],
                                    waveform_sha256=digest))
    if len(records) != 200:
        raise ValueError("Panel incomplete")
    with (output/'manifest.jsonl').open('x') as f:
        for record in records:
            print(json.dumps(record), file=f)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('output', type=Path)
    prepare(cli.parse_args().output)
