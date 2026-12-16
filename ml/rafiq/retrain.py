"""Train a candidate on more data and compare it with the live model.

    cd ml && python3 -m rafiq.retrain --lifesnaps path/to/rais_anonymized.zip
    cd ml && python3 -m rafiq.retrain            # synthetic only

It never changes the live model and never deploys: it reads
supabase/functions/_shared/rafiq/model.json and writes only
ml/reports/retrain-latest.md and ml/.cache/candidate.json.

Only the Isolation Forest and its two thresholds are retrained; the rules are
the same for both models.

Safety gate: the candidate passes only if, against the live model,
  * on the held-out synthetic elders (the only labelled data) no event type is
    noticed or pushed less often, push precision is not lower and false pushes
    are not more frequent; and
  * on held-out LifeSnaps people it has never seen, it does not push more often.
Without outside data there is nothing new to learn from, so the live model stays.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from collections import Counter
from datetime import date

import numpy as np

from . import lifesnaps, salem_export
from .dataset import build
from .evaluate import decide_all, evaluate, normal_day_paths
from .iforest import IsolationForest
from .synth import REAL

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LIVE = os.path.join(ROOT, 'supabase', 'functions', '_shared', 'rafiq', 'model.json')
REPORT = os.path.join(ROOT, 'ml', 'reports', 'retrain-latest.md')
CANDIDATE = os.path.join(ROOT, 'ml', '.cache', 'candidate.json')
ALERT_Q, WATCH_Q = 0.999, 0.995      # as train.py


def load_live(path: str = LIVE):
    with open(path) as fh:
        m = json.load(fh)
    f = m['forest']
    forest = IsolationForest.from_dict({
        'n_trees': f['n_trees'], 'sample_size': f['sample_size'], 'seed': 0, 'max_depth': f['max_depth'],
        'n_features': len(m['features']), 'c_table': f['c_table'],
        'trees': [{'feature': t['f'], 'threshold': t['t'], 'left': t['l'], 'right': t['r'], 'size': t['s']}
                  for t in f['trees']]})
    forest.psi = f['sample_size']
    return m['version'], forest, m['thresholds']


def split_people(records: list[dict]):
    """50% train, 20% thresholds, 30% held out; by person, the same on every run."""
    ranked = sorted(records, key=lambda r: hashlib.sha256(r['id'].encode()).hexdigest())
    n = len(ranked)
    a, b = round(n * 0.5), round(n * 0.7)
    return ranked[:a], ranked[a:b], ranked[b:]


def vectors(records):
    return [f['vector'] for r in records for f in r['feats'].values() if not f['learning']]


def fit(synth_train, synth_val, extra_train, extra_val):
    forest = IsolationForest().fit(np.array(vectors(synth_train) + vectors(extra_train)))
    pv = normal_day_paths(synth_val + extra_val, forest)
    return forest, {'alert_path': float(np.quantile(pv, 1 - ALERT_Q)),
                    'watch_path': float(np.quantile(pv, 1 - WATCH_Q))}


def gate(live_s, cand_s, live_r, cand_r) -> list[str]:
    """Reasons to keep the live model; empty = the candidate is as good or better."""
    why = []
    if live_r is None or not live_r['elder_weeks']:
        why.append('no held-out outside data to compare on')
    elif cand_r['false_alerts_per_elder_week'] > live_r['false_alerts_per_elder_week']:
        why.append('more pushes on held-out LifeSnaps people')
    for t in REAL:
        for key, word in (('recall_watch', 'noticed'), ('recall_alert', 'pushed')):
            was, now = live_s['per_type'][t][key], cand_s['per_type'][t][key]
            if was is not None and (now is None or now < was):
                why.append(f'{t}: {word} less often')
    if (cand_s['precision_alert'] or 0) < (live_s['precision_alert'] or 0):
        why.append('lower push precision (synthetic)')
    if cand_s['false_alerts_per_elder_week'] > live_s['false_alerts_per_elder_week']:
        why.append('more false pushes (synthetic)')
    return why


def pct(x):
    return '—' if x is None else f'{100 * x:.1f}%'


def num(x):
    return '—' if x is None else f'{x:.4f}'


def report(version, live_s, cand_s, live_r, cand_r, why, notes) -> str:
    lines = ['# Rafiq retraining — candidate vs live', '', f'Run {date.today().isoformat()}. Live model: {version}.', '']
    lines += [f'**Result: {"the candidate passes the safety gate" if not why else "keep the live model"}.** '
              'The live model was not changed and nothing was deployed.', '']
    if why:
        lines += ['Why it stays:', ''] + [f'- {w}' for w in why] + ['']
    lines += ['## Held-out synthetic elders (labelled)', '', '| Measure | Live | Candidate |', '|---|---|---|']
    for t in REAL:
        for key, word in (('recall_watch', 'noticed'), ('recall_alert', 'pushed')):
            lines.append(f"| {t}: {word} | {pct(live_s['per_type'][t][key])} | {pct(cand_s['per_type'][t][key])} |")
    for key, word, f in (('precision_alert', 'push precision', pct), ('precision_watch', 'notice precision', pct),
                         ('false_alerts_per_elder_week', 'false pushes per elder-week', num),
                         ('false_watch_per_elder_week', 'false notices per elder-week', num)):
        lines.append(f'| {word} | {f(live_s[key])} | {f(cand_s[key])} |')
    lines += ['', '## Held-out LifeSnaps people (real wearers, no labels)', '']
    if live_r is None:
        lines.append('Not available in this run.')
    else:
        lines += [f"{live_r['elders']} people never used for training, {live_r['elder_weeks']:.0f} weeks. "
                  'Nobody marked what really happened, so these count how often Rafiq would speak.', '',
                  '| Measure | Live | Candidate |', '|---|---|---|',
                  f"| pushes per person-week | {num(live_r['false_alerts_per_elder_week'])} | {num(cand_r['false_alerts_per_elder_week'])} |",
                  f"| notices per person-week | {num(live_r['false_watch_per_elder_week'])} | {num(cand_r['false_watch_per_elder_week'])} |"]
    lines += ['', '## Data', ''] + [f'- {n}' for n in notes]
    lines += ['', 'LifeSnaps: Yfantidou et al., Scientific Data 9, 663 (2022); data '
              'https://zenodo.org/records/6826682, CC BY 4.0. It is mapped to the band imperfectly '
              '(see rafiq/lifesnaps.py): no movement, no timezones, temperature as change from baseline, '
              'mostly young adults.']
    return '\n'.join(lines) + '\n'


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--lifesnaps', help='rais_anonymized.zip')
    ap.add_argument('--salem-export', help='folder with a hand-made export (off unless switched on)')
    ap.add_argument('--quick', action='store_true')
    ap.add_argument('--report', default=REPORT)
    a = ap.parse_args(argv)

    sizes = {'train': 40, 'val': 20, 'test': 20} if a.quick else {'train': 300, 'val': 100, 'test': 150}
    version, live, live_th = load_live()
    synth = {k: build(k, n) for k, n in sizes.items()}
    notes = [f"Synthetic elders: {sizes['train']} train, {sizes['val']} thresholds, {sizes['test']} held out."]

    people, stats = [], Counter()
    if a.lifesnaps and os.path.exists(a.lifesnaps):
        try:
            people = lifesnaps.read_zip(a.lifesnaps, stats)
        except Exception as e:                            # report it, keep the live model
            notes.append(f'LifeSnaps could not be read: {type(e).__name__}: {str(e)[:600]}')
    else:
        notes.append('LifeSnaps was not available (not downloaded).')
    tr, va, te = split_people(people)
    if people:
        notes.append(f'LifeSnaps: {len(people)} people with at least {lifesnaps.MIN_DAYS} days: '
                     f'{len(tr)} train ({len(vectors(tr))} days), {len(va)} thresholds, {len(te)} held out.')
    if stats:
        notes.append('Readings used: ' + ', '.join(f'{k[5:]} {v}' for k, v in sorted(stats.items()) if k.startswith('used:')))
        notes.append('Record types in the dump: ' + ', '.join(sorted(k[5:] for k in stats if k.startswith('seen:'))))
        missing = [w for w in ('hr', 'steps', 'temp', 'spo2') if not stats[f'used:{w}']]
        if missing:
            notes.append('WARNING, nothing read for: ' + ', '.join(missing))

    extra = salem_export.records(a.salem_export) if a.salem_export else []
    notes.append(f'Real Salem readings: {f"{len(extra)} elders" if extra else "not used"}.')

    cand, cand_th = fit(synth['train'], synth['val'], tr + extra, va)
    test = synth['test']
    live_s = evaluate(test, decide_all(test, live, live_th))
    cand_s = evaluate(test, decide_all(test, cand, cand_th))
    live_r = evaluate(te, decide_all(te, live, live_th)) if te else None
    cand_r = evaluate(te, decide_all(te, cand, cand_th)) if te else None

    why = gate(live_s, cand_s, live_r, cand_r)
    if te and not (live_r and live_r['elder_weeks']):
        live_r = cand_r = None
    text = report(version, live_s, cand_s, live_r, cand_r, why, notes)
    os.makedirs(os.path.dirname(a.report), exist_ok=True)
    with open(a.report, 'w') as fh:
        fh.write(text)
    os.makedirs(os.path.dirname(CANDIDATE), exist_ok=True)
    with open(CANDIDATE, 'w') as fh:
        json.dump({'thresholds': cand_th, 'forest': cand.to_dict()}, fh, separators=(',', ':'))
    print(text)


if __name__ == '__main__':
    main()
