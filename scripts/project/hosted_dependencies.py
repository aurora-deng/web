"""Inventory hosted build prerequisites without downloading or installing anything."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
PACKAGES = ('libpq-dev', 'postgresql-16', 'libsodium-dev', 'libgtest-dev',
            'libcurl4-openssl-dev', 'libssl-dev', 'libnghttp2-dev')


def command(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=15)
    return result.returncode, result.stdout


def package_record(name, installed, policy):
    match = re.fullmatch(r'installed\t([^\s]+)\s*', installed)
    candidate = re.search(r'^\s*Candidate:\s*(\S+)', policy, re.M)
    return {'name': name, 'installed': match[1] if match else None,
            'candidate': candidate[1] if candidate and candidate[1] != '(none)' else None}


def collect(platform=sys.platform):
    report = {'platform': platform, 'python': sys.version.split()[0], 'installsDependencies': False,
              'workspaceFreeBytes': shutil.disk_usage(ROOT).free, 'tools': {}, 'packages': []}
    for name in ('cmake', 'node', 'g++', 'pg_config'):
        present = shutil.which(name)
        version = None
        if present:
            code, output = command([present, '--version'])
            match = re.search(r'(?<![\d.])\d+\.\d+(?:\.\d+)?', output.splitlines()[0] if output else '')
            version = match[0] if match and not code else None
        report['tools'][name] = {'present': bool(present), 'version': version}
    if platform.startswith('linux'):
        for name in PACKAGES:
            _, installed = command(['dpkg-query', '-W', '-f', '${db:Status-Status}\t${Version}', name])
            _, policy = command(['apt-cache', 'policy', name])
            report['packages'].append(package_record(name, installed, policy))
        report['linuxBusinessDependenciesReady'] = all(row['installed'] for row in report['packages'])
    else:
        sdk = os.environ.get('WEB_CI_WEBVIEW2_SDK_ROOT')
        boost = os.environ.get('WEB_CI_BOOST_ROOT')
        report['windowsSdkConfiguration'] = {
            'webview2': bool(sdk and (Path(sdk) / 'build/native/include/WebView2.h').is_file()),
            'boost': bool(boost and (Path(boost) / 'boost/beast.hpp').is_file()),
        }
    return report


def main():
    if os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('Hosted inventory runs only inside GitHub Actions; no local machine scan')
    output = ROOT / 'build-function3/hosted-dependencies.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    report = collect()
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
