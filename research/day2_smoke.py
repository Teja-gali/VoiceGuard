"""One training-only optimizer step on a disposable copy of the AASIST head."""
import argparse
import copy
import json
from pathlib import Path
import sys

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from app.services.deepfake_service import DeepfakeService
from app.utils.audio import preprocess_uploaded_audio
from day2_prepare import validate, verify


def smoke(root):
    rows = list(map(json.loads, (root/'manifest.jsonl').read_text().splitlines()))
    validate(rows)
    batch = {}
    for r in rows:
        if r['split'] != 'train':
            continue
        key = r['language'], r['label']
        if key in batch:
            continue
        raw = (root/(r['sample_id']+'.wav')).read_bytes()
        verify(raw, r)
        batch[key] = preprocess_uploaded_audio(raw).aasist_input
    service = DeepfakeService()
    service.load()
    model = service._model.eval()
    head = copy.deepcopy(model.out_layer).requires_grad_(True)
    with torch.no_grad():
        features = torch.cat([model(torch.from_numpy(np.ascontiguousarray(x[None])).to(service.device))[0]
                              for x in batch.values()])
    y = torch.tensor([k[1] for k in batch], device=features.device)
    opt = torch.optim.SGD(head.parameters(), lr=0.0001)
    loss = torch.nn.functional.cross_entropy(head(features), y)
    loss.backward()
    if not torch.isfinite(loss) or not all(torch.isfinite(p.grad).all() for p in head.parameters()):
        raise ValueError('Non-finite loss or gradient')
    opt.step()
    if torch.equal(head.weight, model.out_layer.weight) or not torch.isfinite(head.weight).all():
        raise ValueError('Optimizer check failed')
    print('PASS', len(y), 'training clips, one temporary optimizer step. No checkpoint saved.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('root', type=Path)
    smoke(cli.parse_args().root)
