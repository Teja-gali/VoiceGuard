"""Offline only. Evaluate the existing classifier on matched acoustic conditions."""
import sys, json, hashlib, argparse
from pathlib import Path
import numpy as np
from scipy.signal import stft, istft

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.utils.audio import preprocess_uploaded_audio, segment_aasist_windows
from app.utils.audio_quality import assess_audio_quality, _compute_frame_rms_and_flatness
from day1_benchmark import samples, perturb


def trim_padding(x, rate=16000):
    # Only strip digital zero padding. Keep natural pauses and all interior samples.
    nz = np.flatnonzero(x)
    if len(nz) and len(x)-1-nz[-1] >= rate//2 and nz[-1]+1 >= rate//2:
        return x[:nz[-1]+1]
    return x


def filter_noise(x):
    # Broadband noise in low-energy frames is an input condition, never a class label.
    rms, flat = _compute_frame_rms_and_flatness(x, sample_rate=16000)
    if flat < .22 or np.percentile(rms, 15) < .001:
        return x
    _, _, z = stft(x, fs=16000, nperseg=512, noverlap=384)
    power = np.abs(z)**2
    quiet = np.argsort(power.sum(axis=0))[:max(1, power.shape[1]//8)]
    floor = np.mean(power[:, quiet], axis=1, keepdims=True)
    from scipy.ndimage import uniform_filter
    smooth = uniform_filter(power, size=(3, 5))
    gain = np.maximum(.1, 1 - floor / np.maximum(smooth, 1e-12))
    _, restored = istft(z*gain, fs=16000, nperseg=512, noverlap=384)
    return np.clip(restored[:len(x)], -1, 1).astype(np.float32)


def scan(service, x, cache):
    quality = assess_audio_quality(x)
    if quality.is_silent:
        return ['inconclusive']*2
    margins = []
    for w in segment_aasist_windows(x, strategy='non_overlapping', tail_mode='end_aligned'):
        key = hashlib.sha256(w.waveform.tobytes()).digest()
        if key not in cache:
            cache[key] = service._score_window_array(w.waveform)[2]
        margins.append(cache[key])
    def verdict(m):
        from app.config import settings
        if quality.has_insufficient_speech or quality.overall_quality == 'poor' or abs(m)<settings.AASIST_MARGIN_INCONCLUSIVE_BAND:
            return 'inconclusive'
        return 'genuine' if m >= 0 else 'spoof'
    return [verdict(margins[0]), verdict(np.mean(margins))]


def evaluate(source, output, modes):
    from app.services.deepfake_service import DeepfakeService
    model = DeepfakeService()
    model.load()
    seen = set()
    with output.open('x') as out:
        for item, raw in samples(source, 'test'):
            audio = preprocess_uploaded_audio(raw)
            digest = hashlib.sha256(audio.waveform.astype('<f4').tobytes()).hexdigest()
            if digest in seen or digest != item.get('waveform_sha256', digest):
                raise ValueError('Duplicate or changed input')
            seen.add(digest)
            cache = {}
            for mode in modes:
                x = audio.waveform if mode=='clean' else perturb(audio, mode, digest).waveform
                y = filter_noise(trim_padding(x))
                q, f = scan(model, x, cache)
                a, b = scan(model, y, cache)
                result = dict(sample=item['sample_id'], language=item['language'],
                              truth=item['ground_truth_label'], mode=mode, quick=q, full=f,
                              adjusted_quick=a, adjusted_full=b, changed=not np.array_equal(x,y))
                print(json.dumps(result), file=out, flush=True)


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument("--modes", nargs="+", choices=["clean","silence","noise"], default=["clean","silence","noise"])
    args = parser.parse_args()
    evaluate(args.source, args.output, args.modes)
