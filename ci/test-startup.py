"""Exercise the same JSONL reader and thresholds used with real packages."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


def check(rows, *args):
    with TemporaryDirectory() as tmp:
        path = Path(tmp, 'samples.jsonl')
        path.write_text(''.join(json.dumps(row) + '\n' for row in rows))
        return subprocess.run([sys.executable, Path(__file__).with_name('compare-startup.py'), path, *args],
                              capture_output=True, text=True)


class Comparison(unittest.TestCase):
    def setUp(self):
        self.rows = []
        metrics = dict(shownMs=80, readyMs=100, electronPssMiB=10, processes=6,
                       tabs=100, workspacePssMiB=20, afterOutputPssMiB=22)
        apps = {'base': metrics, 'new': dict(metrics, readyMs=90, afterOutputPssMiB=25)}
        for i in range(3):
            for name in (apps if i % 2 == 0 else reversed(apps)):
                self.rows.append(dict(app=name, run=i + 1, **apps[name]))
        for name in apps:
            self.rows.append(dict(app=name, runs=3, median=apps[name], burst=True,
                                  emptyFontCache=False, swiftshader=True, eagerGpu=False))

    def test_thresholds(self):
        result = check(self.rows, '--max-ready-regression', '0')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['metrics']['readyMs']['reductionPct'], 10)
        self.assertIn('afterOutputPssMiB regression', check(self.rows, '--max-memory-regression', '5').stderr)

    def test_invalid_samples(self):
        for invalid in [self.rows[:-1], self.rows[2:], self.rows[::-1]]:
            self.assertNotEqual(check(invalid).returncode, 0)
        for key, value in [('readyMs', -1), ('processes', 1), ('readyMs', float('nan')), ('run', 2)]:
            self.assertNotEqual(check([dict(self.rows[0], **{key: value}), *self.rows[1:]]).returncode, 0)
        self.rows[-1]['median']['readyMs'] = 42
        self.assertNotEqual(check(self.rows).returncode, 0)


if __name__ == '__main__':
    unittest.main()
