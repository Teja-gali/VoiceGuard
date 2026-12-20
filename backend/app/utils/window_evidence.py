"""Experimental support weights. Model outputs are clip-level evidence, not timestamps of fraud."""
from collections import defaultdict


def support_weights(intervals):
    """Share each sample equally across covering windows, including an end-aligned tail."""
    events = defaultdict(list)
    for i, (start, end) in enumerate(intervals):
        if start < 0 or end <= start:
            raise ValueError("Invalid sample interval")
        events[start].append((i, True))
        events[end].append((i, False))
    weights = [0.0] * len(intervals)
    active = set()
    previous = 0
    for point in sorted(events):
        if active:
            share = (point - previous) / len(active)
            for i in active:
                weights[i] += share
        for i, entering in events[point]:
            if entering:
                active.add(i)
            else:
                active.remove(i)
        previous = point
    return weights
