"""Compare paired tests/performance/bench-startup.py JSONL runs. Positive reductions are better."""
import argparse
import json
import math
from pathlib import Path
from statistics import median


def compare(records):
    if len(records) < 4 or len(records) % 2:
        raise ValueError('expected two packages and complete paired runs')
    headers = records[-2:]
    apps = [row['app'] for row in headers]
    n = (len(records) - 2) // 2
    if len(set(apps)) != 2 or any(row['runs'] != n for row in headers):
        raise ValueError('mismatched run counts or identical packages')
    for key in ['swiftshader', 'emptyFontCache', 'eagerGpu', 'burst']:
        if headers[0][key] != headers[1][key]:
            raise ValueError('different modes for ' + key)
    tabs = headers[0]['median'].get('tabs', 1)
    fields = ['shownMs', 'readyMs', 'electronPssMiB']
    if tabs > 1:
        fields.append('workspacePssMiB')
    if headers[0]['burst']:
        fields.append('afterOutputPssMiB')
    results = {}
    for i, row in enumerate(records[:-2]):
        if row['app'] != apps[(i % 2) ^ ((i // 2) % 2)] or row['run'] != i // 2 + 1:
            raise ValueError('incomplete or unordered pair')
        if row['processes'] < 3 or row.get('tabs', 1) != tabs or row['readyMs'] < row['shownMs']:
            raise ValueError('invalid sample')
        if ('afterOutputPssMiB' in row) != headers[0]['burst']:
            raise ValueError('inconsistent output burst')
        for key in fields:
            if not math.isfinite(row[key]) or row[key] <= 0:
                raise ValueError('invalid metric ' + key)
    for key in fields:
        values = []
        for row in headers:
            value = median(s[key] for s in records[:-2] if s['app'] == row['app'])
            if value != row['median'][key] or row['median'].get('tabs', 1) != tabs:
                raise ValueError('incorrect median or tab count')
            values.append(value)
        a, b = values
        results[key] = dict(before=a, after=b, reductionPct=round(100 * (1 - b / a), 3))
    return dict(apps=apps, pairs=n, tabs=tabs, metrics=results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('log', type=Path)
    parser.add_argument('--max-ready-regression', type=float, help='maximum percentage increase in readyMs')
    parser.add_argument('--max-memory-regression', type=float, help='maximum percentage increase for each PSS sample group')
    args = parser.parse_args()
    try:
        result = compare([json.loads(line) for line in args.log.read_text().splitlines()])
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2))
    for key, metric in result['metrics'].items():
        if key == 'shownMs':
            continue
        budget = args.max_ready_regression if key == 'readyMs' else args.max_memory_regression
        if budget is not None:
            if not math.isfinite(budget) or budget < 0:
                parser.error('regression limits must be nonnegative and finite')
            if result['pairs'] < 3:
                parser.error('thresholds require at least three pairs')
            if metric['reductionPct'] < -budget:
                raise SystemExit(key + ' regression exceeds ' + str(budget) + '%')


if __name__ == '__main__':
    main()
