"""Real Salem readings → the same records. OFF.

Nothing here connects to Salem's database and no key is read. It only reads two
CSV files the founder exports by hand, and refuses unless the founder has also
set SALEM_USE_REAL_READINGS=yes. Never commit an export; never run this on a
public runner. Elders' readings are health data: use them only with consent.

  vitals.csv       elder_id,kind,value_numeric,captured_at,is_resting,quality
                   (source = 'band' only)
  band_events.csv  elder_id,kind,occurred_at
"""
from __future__ import annotations

import csv
import os
from datetime import datetime

import numpy as np

from .core import EVENT, KIND, day_aggregates, elder_features

SWITCH = 'SALEM_USE_REAL_READINGS'


def _unix(s: str) -> int:
    return int(datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp())


def records(folder: str, tz: str = 'Africa/Cairo') -> list[dict]:
    if os.environ.get(SWITCH) != 'yes':
        raise PermissionError(f'real Salem readings are off (set {SWITCH}=yes to use an export)')
    rows: dict[str, list] = {}
    events: dict[str, list] = {}
    with open(os.path.join(folder, 'vitals.csv'), newline='') as fh:
        for r in csv.DictReader(fh):
            if r['kind'] not in KIND:
                continue
            rows.setdefault(r['elder_id'], []).append((
                _unix(r['captured_at']), KIND[r['kind']], float(r['value_numeric']),
                r['is_resting'].lower() in ('t', 'true', '1'), int(r['quality'] or 255)))
    path = os.path.join(folder, 'band_events.csv')
    if os.path.exists(path):
        with open(path, newline='') as fh:
            for r in csv.DictReader(fh):
                if r['kind'] in ('fall', 'fall_cancelled') and r['occurred_at']:
                    events.setdefault(r['elder_id'], []).append((_unix(r['occurred_at']), EVENT[r['kind']]))
    out = []
    for pid in sorted(rows):
        x = sorted(rows[pid], key=lambda v: v[0])
        ev = sorted(events.get(pid, []))
        data = {k: np.array([v[i] for v in x], d) for i, (k, d) in enumerate(
            (('t', np.int64), ('kind', np.int64), ('value', np.float64), ('resting', bool), ('quality', np.int64)))}
        agg = day_aggregates(data, {'t': np.array([e[0] for e in ev], np.int64),
                                    'kind': np.array([e[1] for e in ev], np.int64)}, tz)
        out.append({'id': pid, 'labels': [], 'feats': elder_features(agg)})
    return out
