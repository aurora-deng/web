"""Build, smoke-test and export the two application images without pulling a base image."""
import argparse
import gzip
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager

from package_release import FLEET_PROGRAMS, ROOT, extract_payload
from repro_runtime import browser_fixture, business_smoke, disposable_database, get_json, http_smoke, require
from runtime_libs import LOADER, PROGRAM_SET_LABEL, checksum, program_identity
from docker_boundaries import BoundaryFailure, malformed_cases


LOADER_COMMAND = (f"/runtime/{LOADER}", "--library-path", "/runtime")
ENGINE = "docker"


WEB_BOUNDARY_NAMES = {'http-' + name for name, _ in malformed_cases()} | {
    'http-fragmented-valid', 'http-pipeline-valid-after-rejections',
    'authentication-required-read', 'authentication-required-write', 'tampered-session-denied',
    'scalar-json', 'array-json', 'truncated-json', 'duplicate-json-field', 'invalid-utf8',
    'orphan-json-surrogate', 'flat-json-at-byte-limit', 'flat-json-over-byte-limit',
    'json-vertical-tab-prefix', 'json-formfeed-member', 'json-vertical-tab-suffix',
    'json-invalid-utf8-ignored-field', 'json-invalid-utf8-key',
    'empty-request-key', 'oversized-request-key', 'reserved-request-key', 'oversized-text',
    'page-limit-0', 'page-limit-101', 'page-limit--1', 'page-limit-overflow', 'csrf-required',
    'origin-required', 'origin-missing', 'origin-null', 'origin-cannot-bypass-with-bearer',
    'cross-account-delete-denied', 'idempotent-repeat',
    'idempotent-payload-conflict', 'unicode-at-published-limit', 'concurrent-idempotency',
    'lost-response-body-idempotent-recovery', 'websocket-sse-abrupt-disconnect-resources',
    'ready-after-faults',
}


def complete_web_boundaries(report):
    if not isinstance(report, dict) or type(report.get('schema')) is not int or report['schema'] != 1:
        return False
    checks = report.get('checks')
    return (
        report.get('passed') is True
        and report.get('phase') == 'complete'
        and report.get('syntheticOnly') is True
        and report.get('externalNetwork') is False
        and isinstance(checks, list)
        and len(checks) == len(WEB_BOUNDARY_NAMES)
        and all(isinstance(row, dict) and isinstance(row.get('name'), str) and row.get('passed') is True
                for row in checks)
        and {row['name'] for row in checks} == WEB_BOUNDARY_NAMES
    )


def boundary_failure_summary(report):
    """Publish only fixed diagnostic names and bounded numbers, never payloads."""
    kinds = {'BoundaryFailure', 'TimeoutError', 'TimeoutExpired', 'PermissionError',
             'FileNotFoundError', 'ProcessLookupError', 'ConnectionResetError', 'ConnectionRefusedError',
             'BrokenPipeError', 'JSONDecodeError', 'UnicodeDecodeError', 'ValueError', 'OSError',
             'report-missing', 'incomplete-report'}
    numbers = {'milliseconds', 'status', 'actualStatus', 'requestBytes', 'responses', 'requests',
               'distinctRecords', 'cycles', 'partialBodyDisconnects', 'webSocketDisconnects',
               'sseDisconnects', 'fdBefore', 'fdAfter', 'threadsBefore', 'threadsAfter', 'grpcStatus'}
    result = {'passed': False, 'boundaryDiagnostics': {}}
    for key, names in (('webBoundaries', WEB_BOUNDARY_NAMES),
                       ('fleetBoundaries', {'operator-authentication', 'invalid-task-id', 'invalid-list-cursor'})):
        value = report.get(key)
        if not isinstance(value, dict): continue
        summary = {'passed': value.get('passed') is True, 'checks': []}
        if value.get('failure') in kinds: summary['failure'] = value['failure']
        if value.get('phase') in {'owned-listener', 'web-cases', 'wire-checks', 'account-fixture',
                                  'business-checks', 'resource-baseline', 'resource-checks', 'complete'}:
            summary['phase'] = value['phase']
        checks = value.get('checks')
        for item in checks[:64] if isinstance(checks, list) else ():
            if not isinstance(item, dict) or item.get('name') not in names: continue
            row = {'name': item['name'], 'passed': item.get('passed') is True}
            if item.get('failure') in kinds: row['failure'] = item['failure']
            row.update({name: number for name, number in item.items()
                        if name in numbers and type(number) is int and -1 <= number <= 10**9})
            summary['checks'].append(row)
        result['boundaryDiagnostics'][key] = summary
    return result


def command(*args, env=None, timeout=90):
    result = subprocess.run([ENGINE, *args], env=env, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"Docker {args[0]} exited {result.returncode}: {result.stderr[-1600:]}")
    return result.stdout.strip()


def wait(probe, description, timeout=20):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        try:
            matched = probe()
            if matched:
                return matched
        except (OSError, RuntimeError, ValueError) as error:
            last = error
        time.sleep(0.1)
    raise RuntimeError(f"timeout waiting for {description}: {last}")


def stage_context(release, context):
    context.mkdir()
    app = context / "app"
    app.mkdir()
    for name in ("webserver", "LICENSE"):
        shutil.copy2(release / name, app / name)
    for folder in ("frontend/phase11", "static"):
        shutil.copytree(release / folder, app / folder)
    fleet = context / "fleet"
    fleet.mkdir()
    shutil.copy2(release / "LICENSE", fleet / "LICENSE")
    for name in FLEET_PROGRAMS:
        shutil.copy2(release / name, fleet / PurePosixPath(name).name)
    shutil.copy2(ROOT / "Dockerfile", context / "Dockerfile")
    # The staging directory is private on the host; only paths copied into the
    # images must allow the numeric non-root container user to traverse them.
    for folder in (app, fleet):
        folder.chmod(0o755)
        for path in folder.rglob("*"):
            if path.is_dir():
                path.chmod(0o755)


@contextmanager
def container(image, libraries, args, *, command_args=(), env=None, memory="384m"):
    name = "nebula-release-" + secrets.token_hex(6)
    failure = None
    try:
        # A failed run can leave a created container behind. Enter the cleanup
        # scope before starting, and identify ownership even on that error path.
        command("run", "--pull=never", "--detach", "--name", name,
                "--label", "org.nebula.validation-owner=" + name,
                "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
                f"--memory={memory}", "--pids-limit=128", "--volume", f"{libraries}:/runtime:ro,Z",
                *args, image, *command_args, env=env)
        yield name
    except BaseException as error:
        failure = error
        raise
    finally:
        try:
            identity = command("inspect", "--format", '{{.Id}} {{ index .Config.Labels "org.nebula.validation-owner" }}',
                               name, timeout=5).split()
            if (len(identity) != 2 or not re.fullmatch(r"[a-f0-9]{64}", identity[0])
                    or identity[1] != name):
                raise RuntimeError("Container cleanup refused: validation ownership mismatch")
            # Remove the inspected immutable ID, not a name which could have
            # been reassigned to an unrelated container after inspection.
            command("rm", "--force", identity[0], timeout=12)
        except Exception:
            if failure is None:
                raise
            # Keep the primary verification/startup failure. Never include
            # daemon output or environment values in the secondary diagnostic.
            if hasattr(failure, "add_note"):
                failure.add_note("Docker validation cleanup was not confirmed; original failure preserved.")


def verify_web(image, release, libraries, postgres, work, manifest, boundary_report=None):
    key = work / "token.key"
    key.touch(mode=0o600, exist_ok=False)
    key.write_text(secrets.token_hex(32), encoding="ascii")
    identity = f"{os.getuid()}:{os.getgid()}"
    scratch = f"/state:mode=0700,uid={os.getuid()},gid={os.getgid()},size=32m"
    with disposable_database(postgres, release, work) as (connection, migration):
        parameters = dict(item.split("=", 1) for item in shlex.split(connection))
        socket = parameters["host"]
        parameters["host"] = "/pg"
        env = dict(os.environ, WEB_PHASE11_REQUIRED="1", WEB_FUNCTION3_ENABLE="1",
                   WEB_ALLOWED_ORIGINS="http://localhost",
                   WEB_PHASE11_DATABASE=" ".join(f"{name}={value}" for name, value in parameters.items()),
                   WEB_PHASE11_TOKEN_KEY_FILE="/token.key", WEB_PHASE11_FILE_ROOT="/state/files",
                   WEB_FUNCTION3_MEDIA_ROOT="/state/media")
        names = tuple(name for name in env if name.startswith("WEB_") and name in {
            "WEB_PHASE11_REQUIRED", "WEB_FUNCTION3_ENABLE", "WEB_ALLOWED_ORIGINS", "WEB_PHASE11_DATABASE", "WEB_PHASE11_TOKEN_KEY_FILE",
            "WEB_PHASE11_FILE_ROOT", "WEB_FUNCTION3_MEDIA_ROOT"})
        args = ["--user", identity, "--publish", "127.0.0.1::8080", "--tmpfs", scratch,
                "--volume", f"{socket}:/pg:ro,Z", "--volume", f"{key}:/token.key:ro,Z"]
        for name in names:
            args.extend(("--env", name))
        with container(image, libraries, args, env=env) as name:
            port = int(command("port", name, "8080/tcp").rsplit(":", 1)[1])
            try:
                def liveness():
                    require(command("inspect", "--format", "{{.State.Running}}", name) == "true",
                            "Web process stopped before listening")
                    return get_json(port, "/health/live") == {"status": "alive"}

                wait(liveness, "Web liveness", timeout=12)
                web = http_smoke(release, port, True)
                ready = get_json(port, "/health/ready")
                business_smoke(port, browser_fixture(ROOT))
                path = work / 'web-boundaries.json'
                boundary = {'passed': False, 'failure': 'report-missing'}
                code, failure = 1, None
                try:
                    result = subprocess.run([sys.executable, str(ROOT / 'scripts/project/docker_boundaries.py'),
                                             '--container', name, '--port', str(port),
                                             '--revision', manifest['revision'], '--output', str(path)],
                                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
                    code = result.returncode
                except (OSError, subprocess.TimeoutExpired) as error:
                    failure = type(error).__name__
                finally:
                    if path.is_file() and path.stat().st_size <= 65536:
                        try:
                            loaded = json.loads(path.read_text(encoding='utf-8'))
                            if isinstance(loaded, dict):
                                boundary = loaded
                        except (OSError, ValueError) as error:
                            failure = failure or type(error).__name__
                    if failure: boundary.update(passed=False, failure=failure)
                    if boundary_report is not None: boundary_report.update(boundary)
                if code or not complete_web_boundaries(boundary):
                    if boundary_report is not None:
                        boundary_report.update(passed=False, failure=failure or boundary.get('failure', 'incomplete-report'))
                    raise BoundaryFailure()
            except BoundaryFailure:
                raise
            except Exception as error:
                log = subprocess.run([ENGINE, "logs", "--tail", "18", name], stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, timeout=5).stdout
                raise RuntimeError(f"Web smoke test failed: {error}\n{log}") from error
    require(web["revision"] == manifest["revision"][:12] and
            web["sourceFingerprint"] == manifest["sourceFingerprint"] and
            web["requiredMigration"] == migration == manifest["migration"], "Web image differs from verified ZIP")
    return {**web, "readyResponse": ready.get("status"), "registration": True,
            "webSocket": True, "sse": True, "idempotentStory": True}


def verify_fleet(image, libraries, boundary_report=None):
    operator, robot = secrets.token_hex(24), secrets.token_hex(24)
    env = dict(os.environ, NEBULA_FLEET_OPERATOR_TOKEN=operator, DEMO_EDGE_KEY=robot, NEBULA_FLEET_ROBOT_TOKEN=robot)
    args = ["--network", "none", "--tmpfs", "/state:uid=10001,gid=10001,mode=0700,size=24m",
            "--env", "NEBULA_FLEET_OPERATOR_TOKEN", "--env", "DEMO_EDGE_KEY"]
    coordinator = ("/app/nebula_fleet_coordinator", "127.0.0.1:0", "fleet.sqlite", "alpha", "1", "DEMO_EDGE_KEY")
    with container(image, libraries, args, command_args=coordinator, env=env) as name:
        def listen():
            match = re.search(r"^READY (127\.0\.0\.1:[0-9]+)$", command("logs", name), re.MULTILINE)
            return match[1] if match else None

        address = wait(listen, "Fleet listener")
        command("exec", "--detach", "--env", "NEBULA_FLEET_ROBOT_TOKEN", name, *LOADER_COMMAND,
                "/app/nebula_fleet_edge", address, "alpha", "alpha.sqlite", "1", "5", env=env)

        def task(*options):
            return json.loads(command("exec", name, *LOADER_COMMAND, "/app/nebula_fleet_ctl", address, *options))

        submitted = task("submit", "release-smoke", "alpha")
        def completed():
            observed = task("status", "release-smoke")
            return observed if observed["phase"] == "succeeded" else None

        final = wait(completed, "Fleet gRPC delivery and receipt")
        repeated = task("submit", "release-smoke", "alpha")
        require(final["outcome"] == "arrived" and submitted["epoch"] == repeated["epoch"] == final["epoch"]
                and submitted["traceId"] == repeated["traceId"] == final["traceId"], "Fleet identity or receipt changed")
        queued = task("submit", "agent-smoke", "beta")
        proposal = json.loads(command("exec", name, *LOADER_COMMAND, "/app/nebula_fleet_agent", address,
                                      "propose", "agent-smoke"))
        require(queued["phase"] == "queued" and proposal["proposal"]["skillId"] == "fleet.propose_sim_reschedule",
                "Fleet Agent could not plan from queued evidence")
        if boundary_report is not None:
            boundary_report.update(passed=False, checks=[])
            # 保持合法格式/长度但保证不匹配，让用例抵达真实 RPC 身份检查。
            wrong_operator = ('0' if operator[0] != '0' else '1') + operator[1:]
            for label, options, override, expected in (
                    ('operator-authentication', ('status', 'release-smoke'), {'NEBULA_FLEET_OPERATOR_TOKEN':wrong_operator}, 16),
                    ('invalid-task-id', ('status', '../invalid'), {}, 3),
                    ('invalid-list-cursor', ('list', '2', '../invalid'), {}, 3)):
                owned_env = {**env, **override}
                outcome = subprocess.run([ENGINE, 'exec', '--env', 'NEBULA_FLEET_OPERATOR_TOKEN', name,
                                          *LOADER_COMMAND, '/app/nebula_fleet_ctl', address, *options],
                                         env=owned_env, capture_output=True, text=True, timeout=8)
                # Only a fixed numeric gRPC status leaves this process, never stderr text.
                statuses = re.findall(r'(?m)^rpc_status=([0-9]{1,2})(?:\s|$)', outcome.stderr)
                status = int(statuses[0]) if len(statuses) == 1 else None
                passed = outcome.returncode == 2 and status == expected
                boundary_report['checks'].append({'name':label,'passed':passed,'grpcStatus':status})
                if not passed: raise BoundaryFailure()
            observed = task('status', 'release-smoke')
            require(observed['phase'] == final['phase'] and observed['traceId'] == final['traceId'],
                    'Denied Fleet requests changed the completed task')
            boundary_report.update(passed=True, deniedRequests=3, validReceiptUnchanged=True)
        return {"success": True, "persistentAckAndDeduplication": True, "agentProposal": True, "network": "none"}


def export_images(destination, images):
    with destination.open("xb") as raw, gzip.GzipFile(filename="", mode="wb", mtime=0, fileobj=raw) as archive:
        with subprocess.Popen([ENGINE, "image", "save", *images], stdout=subprocess.PIPE) as process:
            shutil.copyfileobj(process.stdout, archive)
            if process.wait() != 0:
                raise RuntimeError("Docker image save failed")


def image_tags(tag):
    return command("image", "ls", "--filter", f"reference={tag}",
                   "--format", "{{.Repository}}:{{.Tag}}", timeout=10).splitlines()


def image_id(tag):
    value = command("image", "inspect", "--format", "{{.Id}}", tag, timeout=10)
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", value), "Expected an immutable Docker image ID")
    return value


def reload_delivery(artifact, images, build_refs, ids):
    export_images(artifact, images.values())
    # Keep a separate build reference to the same ID. Removing only each new
    # delivery tag makes the import prove it restored both archive references.
    for name, image in images.items():
        require(image_id(build_refs[name]) == image_id(image) == ids[name],
                "Refusing to remove a delivery tag whose image changed")
    for image in images.values():
        command("image", "rm", "--no-prune", image, timeout=15)
        require(not image_tags(image), "Delivery tag remained present before import")
    command("image", "load", "--input", str(artifact.resolve()), timeout=180)
    for name, image in images.items():
        require(image_tags(image) == [image] and image_id(image) == ids[name],
                "Image archive did not restore the expected tag and ID")


def prepare_loaded_image_runtime(release, output, role, image, mismatched_image, identity):
    args = [sys.executable, "-I", "-B", str(release / "prepare-runtime-libs.py"),
            "--root", str(release), "--output", str(output), "--role", role, "--image"]
    rejected = subprocess.run([*args, mismatched_image], capture_output=True, text=True, timeout=45)
    require(rejected.returncode == 1 and not output.exists()
            and rejected.stderr.strip() == "Cannot prepare the compatible local runtime: Docker image and runtime programs differ",
            "The delivered runtime helper failed to reject the other image before staging libraries")
    subprocess.run([*args, image], check=True, stdout=subprocess.DEVNULL, timeout=90)
    receipt = json.loads((output / "libraries.json").read_text(encoding="utf-8"))
    require(receipt.get("role") == role and receipt.get("revision") == identity[0]
            and receipt.get("programSetSha256") == identity[1] and receipt.get("imageProgramSetVerified") is True,
            "The staged runtime does not match the loaded image")
    return receipt


@contextmanager
def verification_report(destination):
    report = {"passed": False, "stage": "initialization", "verifiedCapabilities": [],
              "nativeWorkersVerified": False}
    failure = None
    try:
        yield report
    except BaseException as error:
        failure = error
        report["passed"] = False
        report["failure"] = {"kind": type(error).__name__,
                             "cleanupUnconfirmed": any("cleanup was not confirmed" in note
                                                       for note in getattr(error, "__notes__", ()))}
        if isinstance(error, BoundaryFailure):
            print(json.dumps(boundary_failure_summary(report), sort_keys=True), flush=True)
        raise
    finally:
        try:
            (destination / "delivery-verification.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
        except Exception:
            if failure is None:
                raise
            if hasattr(failure, "add_note"):
                failure.add_note("Docker verification report could not be saved; original failure preserved.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Verified Linux archive including the Fleet binaries")
    parser.add_argument("--postgres-prefix", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--tag", default="function3.6")
    args = parser.parse_args()
    require(re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,48}", args.tag), "Choose a plain Docker tag")
    images = {name: f"nebula-{name}:{args.tag}" for name in ("web", "fleet")}
    nonce = secrets.token_hex(6)
    build_refs = {name: f"{image}-build-{nonce}" for name, image in images.items()}
    require(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and os.geteuid() != 0,
            "Docker delivery verification requires an ephemeral Linux runner")
    args.output.mkdir(parents=True, exist_ok=False)
    with verification_report(args.output) as report, tempfile.TemporaryDirectory(prefix="nebula-offline-") as directory:
        work = Path(directory)
        release = work / "release"
        context = work / "context"
        libraries = {name: work / f"runtime-{name}" for name in images}
        report["stage"] = "verify-runtime"
        manifest = extract_payload(args.archive.resolve(), release)
        report["revision"] = manifest["revision"]
        require(FLEET_PROGRAMS.keys() <= manifest["files"].keys(), "Linux release must include the tested Fleet programs")
        identities = {name: program_identity(release, name) for name in images}
        stage_context(release, context)
        for tag in (*images.values(), *build_refs.values()):
            require(not image_tags(tag), "Refusing to replace an existing Docker tag")
        ids = {}
        for name, image in images.items():
            report["stage"] = "build-" + name
            command("build", "--network=none", "--pull=false", "--target", name, "--tag", image,
                    "--tag", build_refs[name],
                    "--label", f"{PROGRAM_SET_LABEL}={identities[name][1]}",
                    "--build-arg", f"NEBULA_REVISION={manifest['revision']}", str(context), timeout=200)
            ids[name] = image_id(image)
        artifact = args.output / ("nebula-" + args.tag + "-docker-images-linux-amd64.tar.gz")
        report["stage"] = "export-and-reload"
        reload_delivery(artifact, images, build_refs, ids)
        report["loadedArchive"] = True
        report["stage"] = "prepare-loaded-image-runtime"
        library_report = {
            name: prepare_loaded_image_runtime(release, libraries[name], name, ids[name], ids[other], identities[name])
            for name, other in (("web", "fleet"), ("fleet", "web"))
        }
        report["mismatchedImageRejected"] = True
        # All functional gates now run from the references restored by the archive.
        report["stage"] = "verify-web"
        report['webBoundaries'] = {'passed': False, 'checks': []}
        web = verify_web(images["web"], release, libraries["web"], args.postgres_prefix.resolve(), work, manifest, report['webBoundaries'])
        report["stage"] = "verify-fleet"
        report['fleetBoundaries'] = {'passed': False, 'checks': []}
        fleet = verify_fleet(images["fleet"], libraries["fleet"], report['fleetBoundaries'])
        report.update({"passed": True, "stage": "complete", "revision": manifest["revision"], "platform": "linux/amd64", "buildNetwork": "none",
                  "verifiedCapabilities": ["business", "fleet-grpc"], "nativeWorkersVerified": False,
                  "externalDependenciesDownloaded": False, "imageTags": images, "imageIds": ids,
                  "runtimeVerifiedAfterLoad": True, "web": web, "fleet": fleet, "runtimeMount": library_report,
                  "dockerArchiveSha256": checksum(artifact), "runtimeZipSha256": checksum(args.archive)})
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
