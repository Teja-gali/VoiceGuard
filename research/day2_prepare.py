"""Verify or rebuild the fixed VoiceGuard research pilot. Review dataset terms first."""
import argparse
from collections import Counter
import hashlib
import io
import json
import math
from pathlib import Path
import re
import struct
import tarfile
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import zlib

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

HERE = Path(__file__).resolve().parent


def validate(rows):
    panel = json.loads((HERE/'panel.json').read_text())
    excluded = {h for d in panel for page in d['pages'].values() for _,h in page}
    excluded.update((HERE/'pilot_hashes.txt').read_text().splitlines())
    if len(excluded) != 215:
        raise ValueError('Incomplete Day 1 exclusions')
    speakers = {}
    counts = Counter()
    ids = set()
    for r in rows:
        key = r['sample_id']
        if not re.fullmatch('[a-z0-9_]+',key) or key in ids or not r['groups']:
            raise ValueError('Invalid sample or groups')
        ids.add(key)
        h = r['waveform_sha256']
        if h in excluded or not re.fullmatch('[0-9a-f]{64}',h):
            raise ValueError('Blocked or duplicate waveform')
        excluded.add(h)
        for g in r['groups']:
            if not g or speakers.setdefault(g,r['split']) != r['split']:
                raise ValueError('Speaker group crosses splits')
        counts[r['language'],r['split'],r['label']] += 1
    expected = {(l,s,y):n for l in ('te','ta','hi','en') for y in (0,1)
                for s,n in [('train',12),('validation',4)]}
    if counts != expected:
        raise ValueError('Missing or unbalanced inputs')


def verify(raw, row):
    x,sr = sf.read(io.BytesIO(raw),dtype='float32')
    if sr != 16000 or x.ndim != 1 or len(x) != row['num_samples'] or not np.isfinite(x).all():
        raise ValueError('Audio format mismatch')
    if hashlib.sha256(x.astype('<f4').tobytes()).hexdigest() != row['waveform_sha256']:
        raise ValueError('Audio hash mismatch')


def member(block, name):
    # Read a single file from an archive byte range, without extracting any paths.
    if name.endswith('.mp3'):
        i = block.index(b'/'+name.encode()+b'\0')
        start = block.rfind(b'hi_',max(0,i-32),i)
        info = tarfile.TarInfo.frombuf(block[start:start+512],'utf8','strict')
        if not info.isfile() or Path(info.name).name != name:
            raise ValueError('Unexpected TAR member')
        return block[start+512:start+512+info.size]
    pos = block.index(name.encode())
    start = block.rfind(b'PK\x03\x04', max(0,pos-512),pos)
    method,_,_,crc,n,size,l,k = struct.unpack_from('<HHHIIIHH',block,start+8)
    if start < 0 or method != 8 or size > 5000000:
        raise ValueError('Unexpected ZIP member')
    j = start+30+l+k
    raw = zlib.decompressobj(-15).decompress(block[j:j+n],size+1)
    if len(raw) != size or zlib.crc32(raw) != crc:
        raise ValueError('Invalid ZIP member')
    return raw


def archive_url(name):
    if re.fullmatch('hi_(dev|train)_0.tar',name):
        return ('https://huggingface.co/datasets/fsicoli/common_voice_22_0/resolve/main/audio/hi/'
                +name.split('_')[1]+'/'+name)
    if not re.fullmatch('(ta|te)_in_(fe)?male.zip',name):
        raise ValueError('Unknown archive')
    return 'https://www.openslr.org/resources/'+('65/' if name.startswith('ta') else '66/')+name


def get_range(name, offset):
    length = 5000000 if name.endswith('.tar') and not offset else 8000000
    req = Request(archive_url(name),headers={'Range':f'bytes={offset}-{offset+length-1}'})
    with urlopen(req,timeout=90) as response:
        if response.status != 206 or not response.headers['Content-Range'].startswith(f'bytes {offset}-'):
            raise ValueError('Server did not provide the requested range')
        return response.read(length)


def canonical(raw):
    x,sr = sf.read(io.BytesIO(raw),dtype='float32',always_2d=True)
    x = x.mean(axis=1)
    if sr != 16000:
        g = math.gcd(sr,16000)
        x = resample_poly(x,16000//g,sr//g)
    out = io.BytesIO()
    sf.write(out,x,16000,format='WAV',subtype='PCM_16')
    return out.getvalue()


def prepare(output):
    from reproduce_panel import get
    rows = list(map(json.loads,(HERE/'day2_sources.jsonl').read_text().splitlines()))
    validate(rows)
    output.mkdir(parents=True,exist_ok=True)
    pages = {}
    last = None
    for r in sorted(rows,key=lambda r:r['source']):
        r['audio_path'] = r['sample_id']+'.wav'
        dst = output/r['audio_path']
        if dst.exists():
            verify(dst.read_bytes(),r)
            continue
        ref = r['source']
        if len(ref) == 3:
            archive,offset,name = ref
            if last != (archive,offset):
                block = get_range(archive,offset)
                last = archive,offset
            raw = member(block,name)
        else:
            ds,c,s,o,i,revision = ref
            params = urlencode(dict(dataset=ds,config=c,split=s,offset=o,length=50))
            if params not in pages:
                pages[params] = json.loads(get('https://datasets-server.huggingface.co/rows?'+params))['rows']
            entry = pages[params][i]
            url = entry['row']['audio'][0]['src']
            if entry['row_idx'] != o+i or revision not in url:
                raise ValueError('Unexpected dataset revision or index')
            raw = get(url)
        data = canonical(raw)
        verify(data,r)
        dst.write_bytes(data)
    manifest = output/'manifest.jsonl'
    text = ''.join(json.dumps(r)+'\n' for r in rows)
    if manifest.exists() and manifest.read_text() != text:
        raise ValueError('Existing manifest differs')
    manifest.write_text(text)
    print('Verified all',len(rows),'clips')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    prepare(parser.parse_args().output)
