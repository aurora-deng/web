"""Bounded hosted-runner preflight; missing SDKs fail without installing them."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]


def collect(lane, environment=None):
    env = os.environ if environment is None else environment
    checks = {}
    prerequisites = {}
    resources = {}
    for tool in ('cmake', 'g++'):
        checks[tool] = bool(shutil.which(tool))
    if lane == 'windows':
        checks['windows'] = sys.platform == 'win32'
        checks['windres'] = bool(shutil.which('windres'))
        boost, sdk = env.get('WEB_CI_BOOST_ROOT'), env.get('WEB_CI_WEBVIEW2_SDK_ROOT')
        checks['boost-1.92.0'] = bool(boost and (Path(boost) / 'boost/version.hpp').is_file()
            and '#define BOOST_VERSION 109200' in (Path(boost) / 'boost/version.hpp').read_text(encoding='utf-8'))
        checks['webview2-sdk'] = bool(sdk and all((Path(sdk) / name).is_file() for name in
            ('build/native/include/WebView2.h', 'build/native/x64/WebView2Loader.dll', 'Microsoft.Web.WebView2.nuspec')))
    elif lane == "native-runner":
        checks["linux"] = sys.platform.startswith("linux")
        for tool in ("git", "ctest", "docker", "pkg-config"):
            checks[tool] = bool(shutil.which(tool))
        resources["freeDiskBytes"] = shutil.disk_usage(ROOT).free
        checks["native-disk-budget"] = resources["freeDiskBytes"] >= 8 * 1024**3
    else:
        checks['linux'] = sys.platform.startswith('linux')
        pkg = shutil.which('pkg-config')
        packages = ['grpc++', 'protobuf', 'sqlite3']
        if lane == 'native':
            packages += ['libpq', 'libsodium', 'libcurl']
        for package in packages:
            checks[package] = bool(pkg and subprocess.run([pkg, '--exists', package], timeout=15,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0)
        if lane == 'native':
            for name in ('ONNX', 'GENAI', 'SHERPA', 'ROCKETMQ'):
                prefix = env.get('WEB_CI_' + name + '_ROOT')
                key = name.lower() + '-sdk-root'
                checks[key] = bool(prefix and (Path(prefix) / 'include').is_dir()
                    and any((Path(prefix) / folder).is_dir() for folder in ('lib', 'lib64')))
                prerequisites[key] = 'not-configured' if not prefix else 'present' if checks[key] else 'missing'
            cache = env.get('NATIVE_CACHE')
            checks['native-cmake-cache'] = bool(cache and Path(cache).is_file())
            prerequisites['native-cmake-cache'] = 'not-configured' if not cache else 'present' if checks['native-cmake-cache'] else 'missing'
            postgres = env.get('PG_PREFIX')
            checks['postgres-runtime-tools'] = bool(postgres and all((Path(postgres) / 'bin' / name).is_file()
                for name in ('initdb', 'pg_ctl', 'psql', 'createdb')))
            prerequisites['postgres-runtime-tools'] = 'not-configured' if not postgres else 'present' if checks['postgres-runtime-tools'] else 'missing'
            resources['freeDiskBytes'] = shutil.disk_usage(ROOT).free
            memory = Path('/proc/meminfo')
            if sys.platform.startswith('linux') and memory.is_file():
                for line in memory.read_text(encoding='ascii').splitlines():
                    if line.startswith('MemAvailable:'):
                        resources['availableMemoryBytes'] = int(line.split()[1]) * 1024
                        break
    return {'schema': 1, 'lane': lane, 'passed': all(checks.values()), 'checks': checks,
            'prerequisiteStates': prerequisites, 'resources': resources,
            'missing': sorted(name for name, present in checks.items() if not present),
            'installsDependencies': False, 'servicesStarted': False,
            'revision': env.get('GITHUB_SHA'), 'selfHostedRunnerRequired': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lane', choices=('windows', 'native-runner', 'native', 'fleet'), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        parser.error('This entry requires an ephemeral GitHub-hosted runner.')
    report = collect(args.lane)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
