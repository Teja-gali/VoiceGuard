"""Aggregate matched conditions. Inconclusive predictions stay in the denominator."""
import argparse
import json
from pathlib import Path

from day1_benchmark import metrics

SCANS = ('quick', 'full', 'adjusted_quick', 'adjusted_full')


def opposite(pairs):
    valid = [(x, y) for x, y in pairs if 'inconclusive' not in (x, y)]
    return dict(opposite=sum(x != y for x, y in valid), both_decisive=len(valid))


def report(records, modes, expected):
    groups = {mode: {} for mode in modes}
    if 'clean' not in groups or len(groups) != len(modes) or expected < 1:
        raise ValueError('Expected a clean baseline and distinct modes')
    for row in records:
        group = groups[row['mode']]
        key = row['sample']
        if key in group or row['truth'] not in ('genuine', 'spoof'):
            raise ValueError('Duplicate or invalid sample')
        if any(row[k] not in ('genuine', 'spoof', 'inconclusive') for k in SCANS):
            raise ValueError('Invalid model output')
        group[key] = row
    baseline = groups['clean']
    result = {}
    for mode, group in groups.items():
        if len(group) != expected or group.keys() != baseline.keys():
            raise ValueError('Unmatched or incomplete panel')
        if any((r['language'], r['truth']) != (baseline[i]['language'], baseline[i]['truth'])
               for i, r in group.items()):
            raise ValueError('Label or language changed')
        result[mode] = {}
        for language in ['all'] + sorted({r['language'] for r in group.values()}):
            rows = [r for r in group.values() if language in ('all', r['language'])]
            summary = dict(n=len(rows), human=sum(r['truth']=='genuine' for r in rows),
                           changed=sum(r['changed'] for r in rows))
            for k in SCANS:
                summary[k] = metrics(rows, k)
                summary[k]['vs_clean'] = opposite((baseline[r['sample']][k], r[k]) for r in rows)
            for prefix in ('', 'adjusted_'):
                summary[prefix+'consistency'] = opposite(
                    (r[prefix+'quick'], r[prefix+'full']) for r in rows)
                conflicts = [r for r in rows if {r[prefix+'quick'], r[prefix+'full']} == {'genuine','spoof'}]
                summary[prefix+'conflict_wins'] = {
                    key: sum(r[prefix+key] == r['truth'] for r in conflicts)
                    for key in ('quick', 'full')
                }
            result[mode][language] = summary
    return result


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('results', type=Path)
    cli.add_argument('--expected', type=int, required=True)
    cli.add_argument('--modes', nargs='+', default=['clean', 'noise'])
    args = cli.parse_args()
    with args.results.open() as stream:
        print(json.dumps(report(map(json.loads, stream), args.modes, args.expected), indent=2))
