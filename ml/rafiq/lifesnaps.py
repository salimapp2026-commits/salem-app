"""LifeSnaps → the Salem Band's readings.

Data: LifeSnaps, https://zenodo.org/records/6826682 (CC BY 4.0). 71 adults
wearing a Fitbit Sense. Cite: Yfantidou et al., "LifeSnaps, a 4-month
multi-modal dataset capturing unobtrusive snapshots of our lives in the wild",
Scientific Data 9, 663 (2022).

The zip holds a MongoDB dump; `fitbit.bson` is read straight from the zip, one
document at a time (nothing is extracted). Field names are the ones the authors'
own notebooks query (github.com/Datalab-AUTh/LifeSnaps-EDA).

Mapping, and where it is NOT the same as the band:
  heart_rate  one per 10-minute block: mean bpm of the samples with confidence
              >= 2, kept only if the block is still (<= 10 steps)
  spo2        one per still block: mean of the minute SpO2 values (sleep only)
  skin_temperature  Fitbit's wrist temperature is a change from the wearer's own
              baseline, not degrees of skin. Rafiq only uses changes from a
              person's usual, so z-scores still work.
  steps       block total
  movement    none: LifeSnaps has no comparable movement count (left missing)
  wear        a block counts as worn only if it has a heart-rate sample
  time        the anonymised data has no timezones; timestamps are taken as the
              wearer's local clock. If they are really UTC, "night" is shifted
              by up to 3 hours for these participants.
  age         adults, mostly far younger than Salem's elders. No falls.
"""
from __future__ import annotations

import zipfile
from collections import Counter
from datetime import datetime, timezone

import numpy as np

from .core import KIND, day_aggregates, elder_features

TZ = 'UTC'           # timestamps are already treated as local clock time
STILL_STEPS = 10
MIN_DAYS = 21        # fewer worn days than this: not enough to learn a normal
TYPES = {'heart_rate': 'hr', 'steps': 'steps', 'Wrist Temperature': 'temp',
         'Minute SpO2': 'spo2', 'SpO2': 'spo2'}


def parse_time(x) -> int | None:
    """Wall-clock time → seconds, keeping the clock reading (no timezone shift)."""
    if isinstance(x, datetime):
        d = x
    elif isinstance(x, str):
        d = None
        try:
            d = datetime.fromisoformat(x.replace('Z', '+00:00'))
        except ValueError:
            for f in ('%m/%d/%y %H:%M:%S', '%Y-%m-%d %H:%M:%S.%f'):
                try:
                    d = datetime.strptime(x, f)
                    break
                except ValueError:
                    pass
        if d is None:
            return None
    else:
        return None
    return int(d.replace(tzinfo=timezone.utc).timestamp())


def reading(doc: dict):
    """One fitbit document → (what, seconds, value) or None."""
    what = TYPES.get(doc.get('type'))
    data = doc.get('data')
    if what is None or not isinstance(data, dict):
        return None
    try:
        if what == 'hr':
            v = data['value']
            if float(v.get('confidence', 3)) < 2:
                return None
            t, x = data['dateTime'], float(v['bpm'])
            ok = 25 <= x <= 250
        elif what == 'steps':
            t, x = data['dateTime'], float(data['value'])
            ok = 0 <= x <= 3000
        elif what == 'temp':
            t, x = data['recorded_time'], float(data['temperature'])
            ok = -15 <= x <= 45
        else:
            t, x = data['timestamp'], float(data['value'])
            ok = 50 <= x <= 100
    except (KeyError, TypeError, ValueError, AttributeError):
        return None
    t = parse_time(t)
    return (what, t, x) if ok and t is not None else None


def collect(docs, stats: Counter | None = None) -> dict:
    """docs → {person: {block: {what: [sum, count]}}}. `stats` counts types seen and used."""
    people: dict = {}
    for doc in docs:
        if stats is not None:
            stats[f"seen:{doc.get('type')}"] += 1
        r = reading(doc)
        if r is None:
            continue
        what, t, x = r
        if stats is not None:
            stats[f'used:{what}'] += 1
        cell = people.setdefault(str(doc.get('id')), {}).setdefault(t // 600, {})
        s = cell.get(what)
        if s is None:
            cell[what] = [x, 1]
        else:
            s[0] += x
            s[1] += 1
    return people


def to_rows(blocks: dict) -> dict:
    """One person's blocks → the same arrays synth.simulate() returns."""
    t, kind, value, resting, quality = [], [], [], [], []

    def add(at, name, v, rest, q):
        t.append(at); kind.append(KIND[name]); value.append(v); resting.append(rest); quality.append(q)

    for b in sorted(blocks):
        c = blocks[b]
        if 'hr' not in c:
            continue                                   # not worn (or no usable heart rate)
        steps = c['steps'][0] if 'steps' in c else 0.0
        still = steps <= STILL_STEPS
        if still:
            add(b * 600 + 300, 'heart_rate', float(round(c['hr'][0] / c['hr'][1])), True, 90)
            if 'spo2' in c:
                add(b * 600 + 330, 'spo2', float(round(c['spo2'][0] / c['spo2'][1])), True, 90)
        if 'temp' in c:
            add(b * 600 + 580, 'skin_temperature', c['temp'][0] / c['temp'][1], still, 255)
        add(b * 600 + 585, 'steps', steps, still, 255)
    return {'t': np.array(t, np.int64), 'kind': np.array(kind, np.int64), 'value': np.array(value, np.float64),
            'resting': np.array(resting, bool), 'quality': np.array(quality, np.int64)}


def records(people: dict) -> list[dict]:
    """Per-person feature records, shaped like dataset.elder_record (no labels)."""
    none = {'t': np.zeros(0, np.int64), 'kind': np.zeros(0, np.int64)}
    out = []
    for pid in sorted(people):
        agg = day_aggregates(to_rows(people[pid]), none, TZ)
        if len(agg) < MIN_DAYS:
            continue
        out.append({'id': pid, 'labels': [], 'feats': elder_features(agg)})
    return out


def read_zip(path: str, stats: Counter | None = None) -> list[dict]:
    from bson import decode_file_iter                  # pymongo
    with zipfile.ZipFile(path) as z:
        found = [n for n in z.namelist() if n.endswith('fitbit.bson') and '__MACOSX' not in n]
        if not found:
            raise ValueError(f'no fitbit.bson in the zip; it holds: {z.namelist()[:30]}')
        with z.open(found[0]) as fh:
            people = collect(decode_file_iter(fh), stats)
    return records(people)
