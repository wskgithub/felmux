"""Measure local Linux packages on a private X display with a fresh Bash per run."""

import argparse
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile
import time


def electron_pss(pid, executable, breakdown=None):
    # Chromium may fork from any thread. Count only this executable, once per
    # process, so tmux, shells, xdotool and the X server stay out of the total.
    pending, seen, kib = [pid], set(), 0
    while pending:
        child = pending.pop()
        if child in seen:
            continue
        proc = Path('/proc') / str(child)
        try:
            if not (proc / 'exe').samefile(executable):
                continue
            lines = (proc / 'smaps_rollup').read_text().splitlines()
            size = int(next(line for line in lines if line.startswith('Pss:')).split()[1])
            kib += size
            if breakdown is not None:
                # Chromium may replace NUL argument separators with spaces.
                try:
                    match = re.search(rb'(?:^|[\x00 ])--type=([a-z-]+)', (proc / 'cmdline').read_bytes())
                except FileNotFoundError:
                    match = None
                role = 'main' if child == pid else (match[1].decode() if match else 'other')
                breakdown[role] = breakdown.get(role, 0) + size
            seen.add(child)
            for path in (proc / 'task').glob('*/children'):
                try:
                    pending.extend(map(int, path.read_text().split()))
                except FileNotFoundError:  # thread exited
                    continue
        except (FileNotFoundError, ProcessLookupError):
            continue
    if pid not in seen or len(seen) < 3:
        raise RuntimeError(f'incomplete Electron process tree: {seen}')
    return round(kib / 1024, 2), len(seen)


def xdo(*args, search=False):
    result = subprocess.run(['xdotool', *args], capture_output=True, text=True, timeout=3)
    if not search or result.returncode != 1:
        result.check_returncode()
    return result.stdout.splitlines()


def run(executable, font_cache, software_gl, tabs=1, eager_gpu=False, burst=False):
    with tempfile.TemporaryDirectory() as home:
        root = Path(home)
        env = dict(os.environ, HOME=home, SHELL='/bin/bash', TMUX_TMPDIR=home,
                   XDG_CONFIG_HOME=home + '/config', XDG_DATA_HOME=home + '/data',
                   XDG_CACHE_HOME=home + '/cache', XDG_RUNTIME_DIR=home)
        for name in ('TMUX', 'TMUX_PANE', 'DBUS_SESSION_BUS_ADDRESS', 'WAYLAND_DISPLAY',
                     'ZDOTDIR', 'BASH_ENV', 'INPUTRC', 'ELECTRON_RUN_AS_NODE'):
            env.pop(name, None)
        if font_cache:
            (root / 'cache').mkdir()
            (root / 'cache/fontconfig').symlink_to(font_cache, target_is_directory=True)
        (root / '.bashrc').write_text(r"""bind -x '"\C-g":echo ready > "$HOME/ready.$BASHPID"'
""")
        if burst:
            with (root / '.bashrc').open('a') as rc:
                rc.write(r"""tm_burst() { printf '%s\n' {1..1024}; echo "$BASHPID" > "$HOME/output"; }
bind -x '"\C-b":tm_burst'
""")
        if eager_gpu:
            config = root / 'config/term-manager'
            config.mkdir(parents=True)
            (config / 'settings.json').write_text(json.dumps(
                dict(version=1, gpuRendering=True, gpuOnDemand=False)))
        command = [executable, '--no-sandbox', '--user-data-dir=' + home + '/config/term-manager']
        if software_gl:
            command.extend(['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        with (root / 'app.log').open('w') as log:
            start = time.monotonic()
            app = subprocess.Popen(command, env=env, stdout=log, stderr=log)
            try:
                while app.poll() is None and time.monotonic() - start < 10:
                    windows = xdo('search', '--onlyvisible', '--pid', str(app.pid), search=True)
                    if windows:
                        break
                    time.sleep(0.004)
                else:
                    raise RuntimeError('window did not open')
                shown = time.monotonic()
                xdo('windowfocus', windows[0])
                def wait_for_shell(count):
                    deadline = time.monotonic() + 5
                    while len(list(root.glob('ready.*'))) < count:
                        if app.poll() is not None or time.monotonic() > deadline:
                            raise RuntimeError(f'Bash {count} did not handle Ctrl+G')
                        xdo('key', '--delay', '0', 'ctrl+g')
                        time.sleep(0.005)

                wait_for_shell(1)
                ready = time.monotonic()
                time.sleep(1)
                workspace = {}

                def measure(stage):
                    roles = {}
                    snapshot = electron_pss(app.pid, executable, roles)
                    workspace[stage + 'ByProcessMiB'] = {
                        role: round(size / 1024, 2) for role, size in roles.items()}
                    return snapshot

                pss, processes = measure('initial')
                if tabs > 1:
                    for count in range(2, tabs + 1):
                        xdo('key', '--delay', '0', 'ctrl+shift+t')
                        time.sleep(0.07)
                        wait_for_shell(count)
                    time.sleep(2)
                    workspace['tabs'] = tabs
                    workspace['workspacePssMiB'], _ = measure('workspace')
                if burst:
                    xdo('key', 'ctrl+b')
                    deadline = time.monotonic() + 5
                    marker = root / 'output'
                    while not marker.exists() or not marker.stat().st_size:
                        if app.poll() is not None or time.monotonic() > deadline:
                            raise RuntimeError('Bash did not finish the output burst')
                        time.sleep(0.01)
                    pid = marker.read_text().strip()
                    if not (root / ('ready.' + pid)).is_file():
                        raise RuntimeError('Unexpected shell after output burst')
                    time.sleep(2)
                    workspace['afterOutputPssMiB'], _ = measure('afterOutput')
                xdo('key', 'ctrl+shift+q')
                if app.wait(timeout=8) != 0:
                    raise RuntimeError('abnormal exit')
                return dict(shownMs=round((shown - start) * 1000, 2),
                            readyMs=round((ready - start) * 1000, 2),
                            electronPssMiB=pss, processes=processes, **workspace)
            except Exception:
                print((root / 'app.log').read_text(errors='replace')[-1500:], file=sys.stderr)
                raise
            finally:
                if app.poll() is None:
                    app.terminate()
                    app.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packages', type=Path, nargs='+', help='trusted linux-unpacked/term-manager binaries')
    parser.add_argument('--tabs', type=int, default=1, help='also sample idle memory after opening N tabs')
    parser.add_argument('--runs', type=int, default=7)
    parser.add_argument('--empty-font-cache', action='store_true')
    parser.add_argument('--eager-gpu', action='store_true', help='request WebGL even for a quiet shell')
    parser.add_argument('--burst', action='store_true', help='also sample after 1,024 lines of Bash output')
    parser.add_argument('--swiftshader', action='store_true')
    parser.add_argument('--summary-file', type=Path, help='append a Markdown summary, e.g. to GITHUB_STEP_SUMMARY')
    args = parser.parse_args()
    apps = [p.resolve(strict=True) for p in args.packages]
    if args.runs < 1 or args.tabs < 1 or len(apps) != len(set(apps)):
        parser.error('use positive counts and distinct executable paths')
    with tempfile.TemporaryDirectory() as cache:
        fonts = None if args.empty_font_cache else Path(cache)
        if fonts:
            run(apps[0], fonts, args.swiftshader)
        results = {app: [] for app in apps}
        for i in range(args.runs):
            for app in (apps if i % 2 == 0 else reversed(apps)):
                sample = run(app, fonts, args.swiftshader, args.tabs, args.eager_gpu, args.burst)
                results[app].append(sample)
                print(json.dumps(dict(app=str(app), run=i + 1, **sample)), flush=True)
        summary = ['### Terminal startup', '',
                   '| Package | Runs | Visible ms | Bash ready ms | Single tab PSS MiB |',
                   '| --- | ---: | ---: | ---: | ---: |']
        for i, (app, samples) in enumerate(results.items(), 1):
            median = {key: statistics.median(s[key] for s in samples) for key, value in samples[0].items()
                      if isinstance(value, (int, float))}
            summary.append(f"| {i} | {args.runs} | {median['shownMs']:.2f} | {median['readyMs']:.2f} | "
                           f"{median['electronPssMiB']:.2f} |")
            print(json.dumps(dict(app=str(app), median=median, runs=args.runs,
                                  emptyFontCache=not fonts, swiftshader=args.swiftshader,
                                  eagerGpu=args.eager_gpu, burst=args.burst)))

        if args.summary_file:
            with args.summary_file.open('a') as output:
                print('\n'.join(summary), file=output)
                print('\nMedians in command-line package order. Each sample uses a private Xvfb session host, '
                      'a fresh profile and a real Bash key binding.\n', file=output)


if __name__ == '__main__':
    # Never send focus or keystrokes to the user's desktop.
    if sys.argv[1:2] != ['--private-xvfb']:
        os.execvp('xvfb-run', ['xvfb-run', '-a', sys.executable, __file__, '--private-xvfb', *sys.argv[1:]])
    del sys.argv[1]
    main()
