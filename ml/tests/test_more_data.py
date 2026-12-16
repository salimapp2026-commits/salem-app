"""LifeSnaps mapping, the safety gate and the real-data switch. No dataset needed."""
from __future__ import annotations

import copy
import io
import os
import tempfile
import unittest
import zipfile
from collections import Counter
from unittest import mock

from rafiq import lifesnaps, salem_export
from rafiq.core import KIND
from rafiq.retrain import gate, load_live, split_people
from rafiq.synth import REAL

try:
    import bson
except ImportError:          # requirements-data.txt not installed
    bson = None


def docs(days=30, pid='p1'):
    out = []
    for d in range(1, days + 1):
        for h in (1, 2, 3, 10, 11, 23):
            for m in (0, 10, 20):
                at = f'2021-06-{d:02d}T{h:02d}:{m:02d}:00'
                out += [{'id': pid, 'type': 'heart_rate', 'data': {'dateTime': at, 'value': {'bpm': 60, 'confidence': 3}}},
                        {'id': pid, 'type': 'steps', 'data': {'dateTime': at, 'value': '200' if h == 10 else '0'}},
                        {'id': pid, 'type': 'Wrist Temperature', 'data': {'recorded_time': at, 'temperature': -1.5}},
                        {'id': pid, 'type': 'Minute SpO2', 'data': {'timestamp': at, 'value': 96.4}}]
    return out


class Mapping(unittest.TestCase):
    def test_clock_time_is_kept(self):
        self.assertEqual(lifesnaps.parse_time('2021-06-01T07:00:00') % 86400, 7 * 3600)
        self.assertEqual(lifesnaps.parse_time('06/01/21 07:00:00') % 86400, 7 * 3600)
        self.assertIsNone(lifesnaps.parse_time('not a time'))

    def test_bad_readings_are_dropped(self):
        hr = {'type': 'heart_rate', 'data': {'dateTime': '2021-06-01T07:00:00', 'value': {'bpm': 70, 'confidence': 0}}}
        self.assertIsNone(lifesnaps.reading(hr))
        self.assertIsNone(lifesnaps.reading({'type': 'calories', 'data': {}}))
        self.assertIsNone(lifesnaps.reading({'type': 'steps', 'data': {'value': 'x'}}))

    def test_rows_heart_rate_only_when_still(self):
        rows = lifesnaps.to_rows(lifesnaps.collect(docs(days=1))['p1'])
        hr = rows['kind'] == KIND['heart_rate']
        self.assertEqual(int(hr.sum()), 15)                       # 18 blocks, 3 of them walking
        self.assertEqual(int((rows['kind'] == KIND['steps']).sum()), 18)
        self.assertFalse((rows['kind'] == KIND['movement']).any())

    def test_records_skip_short_wearers(self):
        people = lifesnaps.collect(docs(days=30, pid='a') + docs(days=5, pid='b'))
        self.assertEqual([r['id'] for r in lifesnaps.records(people)], ['a'])

    @unittest.skipUnless(bson, 'pymongo not installed')
    def test_reads_the_dump_inside_the_zip(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('rais_anonymized/mongo_rais_anonymized/fitbit.bson', b''.join(bson.encode(d) for d in docs()))
        with tempfile.NamedTemporaryFile(suffix='.zip') as fh:
            fh.write(buf.getvalue()); fh.flush()
            stats = Counter()
            self.assertEqual(len(lifesnaps.read_zip(fh.name, stats)), 1)
            self.assertTrue(all(stats[f'used:{w}'] for w in ('hr', 'steps', 'temp', 'spo2')))


def result(recall=0.9, precision=0.9, false=0.01):
    return {'per_type': {t: {'recall_watch': recall, 'recall_alert': recall} for t in REAL},
            'precision_alert': precision, 'false_alerts_per_elder_week': false, 'elder_weeks': 100}


class Gate(unittest.TestCase):
    def test_equal_or_better_passes(self):
        self.assertEqual(gate(result(), result(), result(), result()), [])
        self.assertEqual(gate(result(), result(0.95, 0.95, 0.005), result(), result(false=0.001)), [])

    def test_any_step_back_keeps_live(self):
        one_miss = copy.deepcopy(result())
        one_miss['per_type']['fall']['recall_alert'] = 0.89
        for cand in (one_miss, result(precision=0.89), result(false=0.011)):
            self.assertTrue(gate(result(), cand, result(), result()))
        self.assertTrue(gate(result(), result(), result(), result(false=0.02)))

    def test_no_outside_data_keeps_live(self):
        self.assertTrue(gate(result(), result(), None, None))

    def test_split_is_by_person_and_stable(self):
        people = [{'id': str(i)} for i in range(20)]
        a, b, c = split_people(people)
        self.assertEqual((len(a), len(b), len(c)), (10, 4, 6))
        self.assertEqual(split_people(people[::-1]), (a, b, c))

    def test_live_model_loads(self):
        version, forest, th = load_live()
        self.assertEqual(version, 'rafiq-v1')
        self.assertEqual(len(forest.trees), 100)
        self.assertIn('alert_path', th)


class RealReadings(unittest.TestCase):
    def test_off_unless_switched_on(self):
        with mock.patch.dict(os.environ, {}, clear=True), self.assertRaises(PermissionError):
            salem_export.records('/nowhere')


if __name__ == '__main__':
    unittest.main()
