"""Launch the desktop with the explicitly selected, existing Python runtime.

No discovery, dependency installation, remote connection setup or credential
handling is performed here. --check validates paths without starting a process.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


RUNTIME_FILES = (
    'mcp_client.py', 'builtin_server.py', 'browser_inspect.cjs',
    'approved_documents.py', 'office_documents.py', 'worksheet.py', 'safe_fetch.py',
)


class LaunchError(ValueError):
    """A closed, path-free startup diagnostic suitable for terminal output."""


def port(value):
    if not re.fullmatch(r'[0-9]{1,5}', value) or not 1024 <= int(value) <= 65535:
        raise argparse.ArgumentTypeError('Port must be an integer in 1024..65535')
    return value


def options(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, required=True)
    parser.add_argument('--frontend', type=Path, required=True)
    parser.add_argument('--data-dir', type=Path, required=True)
    parser.add_argument('--python', type=Path, default=Path(sys.executable),
                        help='Existing absolute Python executable; default: this interpreter')
    parser.add_argument('--server', default='localhost')
    parser.add_argument('--tls-port', type=port, default='18443')
    parser.add_argument('--connect-host', choices=['127.0.0.1'])
    parser.add_argument('--certificate-sha256')
    parser.add_argument('--port', type=port)
    parser.add_argument('--stop-file', type=Path)
    parser.add_argument('--mcp-config', type=Path)
    parser.add_argument('--parser', type=Path)
    parser.add_argument('--check', action='store_true')
    return parser.parse_args(argv)


def absolute_file(path, message, *, executable=False):
    if not path.is_absolute() or not path.is_file() or (executable and path.suffix.lower() != '.exe'):
        raise LaunchError(message)
    return path.resolve()


def build_command(args):
    binary = absolute_file(args.binary.resolve(), 'Desktop executable is missing.', executable=True)
    python = absolute_file(args.python, 'Select an existing absolute Python .exe; no installation attempted.', executable=True)
    frontend = args.frontend.resolve()
    if not (frontend / 'index.html').is_file():
        raise LaunchError('Selected frontend is missing index.html.')
    data = args.data_dir
    if not data.is_absolute() or data.resolve() == Path(data.anchor):
        raise LaunchError('Select a dedicated absolute private data directory, not a drive root.')
    runtime = binary.parent / 'mcp-runtime'
    if not all((runtime / name).is_file() for name in RUNTIME_FILES):
        raise LaunchError('Desktop MCP package is incomplete; rebuild it with the existing dependencies.')
    if not re.fullmatch(r'[A-Za-z0-9._:-]{1,253}', args.server):
        raise LaunchError('Server must be an ASCII host, without a URL, credentials or whitespace.')
    if args.certificate_sha256 and not re.fullmatch(r'[0-9a-f]{64}', args.certificate_sha256):
        raise LaunchError('Certificate fingerprint must be 64 lowercase SHA-256 digits.')
    command = [str(binary), '--ui', 'desktop', '--frontend', str(frontend),
               '--data-dir', str(data.resolve()), '--python', str(python),
               '--server', args.server, '--tls-port', args.tls_port]
    for key in ('connect_host', 'certificate_sha256', 'port'):
        value = getattr(args, key)
        if value is not None:
            command.extend(('--' + key.replace('_', '-'), value))
    if args.stop_file is not None:
        if not args.stop_file.is_absolute() or args.stop_file.exists():
            raise LaunchError('Stop file must be a new absolute file path.')
        command.extend(('--stop-file', str(args.stop_file)))
    for key in ('mcp_config', 'parser'):
        value = getattr(args, key)
        if value is not None:
            selected = absolute_file(value, 'Explicit optional configuration file is missing or not absolute.')
            if key == 'mcp_config' and selected.stat().st_size > 64 * 1024:
                raise LaunchError('MCP registration must be no larger than 64 KiB.')
            command.extend(('--' + key.replace('_', '-'), str(selected)))
    return command


def main(argv=None):
    args = options(argv)
    try:
        command = build_command(args)
        if args.check:
            print(json.dumps({'passed': True, 'pythonConfigured': True,
                              'runtimeFiles': len(RUNTIME_FILES), 'ui': 'desktop',
                              'registrySupplied': args.mcp_config is not None,
                              'processStarted': False, 'existingInstanceReconfigured': False}))
            return 0
        if os.name != 'nt':
            raise LaunchError('Desktop launch requires Windows.')
        # Desktop mode never prints the local bootstrap credential. No shell is
        # involved; spaces and Unicode in all approved paths remain arguments.
        # SingleInstance only activates an existing window: it cannot retrofit
        # new options. Save work and close that window normally before relaunch.
        return subprocess.run(command, creationflags=subprocess.CREATE_NO_WINDOW,
                              check=False).returncode
    except LaunchError as error:
        print('Desktop launch failed: ' + str(error), file=sys.stderr)
        return 1
    except OSError:
        # Do not echo paths or the command line into logs on startup failure.
        print('Desktop launch failed: verify the selected files, Python and MCP package; '
              'no dependencies were installed and no existing process was changed.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
