"""Bound the disk growth of one owned hosted-CI process group to 8 GiB."""
import argparse
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
BUDGET = 8 * 1024**3


def run_guarded(command, baseline):
    if baseline < BUDGET:
        raise ValueError('Missing valid pre-installation disk baseline')
    child = subprocess.Popen(command, cwd=ROOT, start_new_session=True)
    try:
        while child.poll() is None:
            if baseline - shutil.disk_usage(ROOT).free > BUDGET:
                raise RuntimeError('Hosted CI exceeded its reviewed 8 GiB disk growth budget')
            time.sleep(1)
        return child.returncode
    finally:
        if child.poll() is None:
            # Only the process group created above belongs to this guard.
            try: os.killpg(child.pid, signal.SIGINT)
            except ProcessLookupError: pass
            try: child.wait(timeout=15)
            except subprocess.TimeoutExpired:
                try: os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError: pass
                child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if sys.platform != 'linux' or os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        parser.error('Resource guard requires an ephemeral GitHub-hosted Linux runner')
    if not args.command:
        parser.error('A fixed workflow command is required')
    return run_guarded(args.command, int(os.environ.get('NEBULA_CI_BASELINE_FREE', '0')))


if __name__ == '__main__':
    raise SystemExit(main())
