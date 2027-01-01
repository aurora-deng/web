"""Verify the exact packaged Native Worker processes in network-isolated Docker containers."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import wave

from offline_docker import (ENGINE, LOADER_COMMAND, command, container, image_id, image_tags,
                            prepare_loaded_image_runtime, reload_delivery, verification_report)
from package_release import ROOT, extract_payload
from repro_runtime import clean_environment, require
from runtime_libs import PROGRAM_SET_LABEL, PROGRAMS_BY_ROLE, checksum, program_identity


WORKERS = ("onnx-worker", "speech-worker")
FIXTURE = "/fixture"


def stopped_case(image, libraries, fixture, name, cases, *, args=(), environment=None, code,
                 message=None, mounts=(), deadline=12, memory="384m"):
    variables = environment or {}
    with container(image, libraries,
                   ("--network=none", "--volume", f"{fixture}:{FIXTURE}:ro,Z",
                    *(item for key in variables for item in ("--env", key)), *mounts),
                   command_args=args, env={**clean_environment(), **variables}, memory=memory) as child:
        exit_code = command("wait", child, timeout=deadline)
        passed = exit_code == str(code)
        if passed and message is not None:
            result = subprocess.run([ENGINE, "logs", "--tail", "12", child], check=True,
                                    capture_output=True, text=True, timeout=5)
            passed = message in result.stdout or message in result.stderr
        cases.append({"name": name, "passed": passed, "expectedExit": code,
                      "exit": int(exit_code) if exit_code.isdecimal() else None})
        require(passed, f"Native worker case failed: {name}")


def check_onnx(image, libraries, fixture, cases, model):
    model_root = {"WEB_PHASE11_ONNX_MODEL_ROOT": f"{FIXTURE}/models"}
    stopped_case(image, libraries, fixture, "onnx-model-root-required", cases, code=1,
                 message="WEB_PHASE11_ONNX_MODEL_ROOT is required")
    stopped_case(image, libraries, fixture, "onnx-worker-count-overflow", cases, code=1,
                 environment={**model_root, "WEB_PHASE11_ONNX_WORKERS": "18446744073709551616"},
                 message="WEB_PHASE11_ONNX_WORKERS is outside the allowed range")
    stopped_case(image, libraries, fixture, "onnx-worker-count-negative-wrap", cases, code=1,
                 environment={**model_root, "WEB_PHASE11_ONNX_WORKERS": "-18446744073709551615"},
                 message="WEB_PHASE11_ONNX_WORKERS is outside the allowed range")
    stopped_case(image, libraries, fixture, "onnx-tls-pair-required", cases, code=1,
                 environment={**model_root, "WEB_PHASE11_ONNX_WORKER_TLS_CERT": "/missing.pem"},
                 message="ONNX worker TLS certificate and key must be set together")
    token_name = "WEB_PHASE11_ONNX_RPC_TOKEN"
    env = {**clean_environment(), **model_root, token_name: secrets.token_hex(24)}
    mounts = ()
    probe_args = ()
    expected = ["authorized-model-validation-roundtrip"]
    if model is not None:
        # Pin the exact fixture sent to the read-only container using the same model-tree digest as the worker.
        checksum_value = subprocess.check_output(
            [sys.executable, str(ROOT / "scripts/ai/export/model_checksum.py"), str(model)],
            text=True, timeout=20).strip()
        require(re.fullmatch(r"sha256-tree-v1:[0-9a-f]{64}", checksum_value), "Invalid ONNX fixture digest")
        (fixture / "models/reviewed-onnx").mkdir()
        mounts = ("--volume", f"{model}:{FIXTURE}/models/reviewed-onnx:ro,Z")
        probe_args = (checksum_value,)
        expected.append("verified-model-generation-roundtrip")
    with container(image, libraries,
                   ("--network=none", "--volume", f"{fixture}:{FIXTURE}:ro,Z",
                    "--env", *model_root, "--env", token_name, *mounts), env=env) as child:
        reply = command("exec", child, *LOADER_COMMAND, f"{FIXTURE}/onnx-probe", *probe_args, timeout=50)
        require(reply.splitlines() == expected, "ONNX worker RPC probe did not complete")
        cases.extend({"name": name, "passed": True} for name in (
            "onnx-missing-token-rejected", "onnx-required-rpc-fields-checked", "onnx-validation-rpc-roundtrip"))
        if model is not None:
            cases.extend({"name": name, "passed": True} for name in (
                "onnx-wrong-model-checksum-rejected", "onnx-approved-model-generation"))
        command("stop", "--time", "8", child, timeout=14)
        require(command("wait", child, timeout=5) == "0", "ONNX worker did not drain normally")
        cases.append({"name": "onnx-terminates-cleanly", "passed": True})


def check_speech(image, libraries, fixture, cases, model):
    root = f"{FIXTURE}/models"
    output = "/output.wav"
    valid = (root, "zf_001", f"{FIXTURE}/text.txt", output)
    for name, args in (
        ("speech-unsupported-voice", (root, "invalid", valid[2], output)),
        ("speech-nonnumeric-speed", (*valid, "bad")),
        ("speech-speed-with-suffix", (*valid, "0.95xyz")),
        ("speech-nonfinite-speed", (*valid, "NaN")),
        ("speech-out-of-range-speed", (*valid, "1.251")),
        ("speech-invalid-utf8", (root, "zf_001", f"{FIXTURE}/invalid.txt", output)),
        ("speech-oversize-text", (root, "zf_001", f"{FIXTURE}/large.txt", output)),
        ("speech-missing-text", (root, "zf_001", f"{FIXTURE}/missing.txt", output)),
    ):
        stopped_case(image, libraries, fixture, name, cases, args=args, code=2)
    stopped_case(image, libraries, fixture, "speech-valid-input-reaches-model-check",
                 cases, args=valid, code=3, message="Incomplete TTS model directory")
    stopped_case(image, libraries, fixture, "speech-max-size-input-reaches-model-check",
                 cases, args=(root, "zm_009", f"{FIXTURE}/limit.txt", output, ".75"),
                 code=3, message="Incomplete TTS model directory")
    if model is not None:
        output_dir = fixture.parent / "audio-output"
        output_dir.mkdir()
        output_dir.chmod(0o777)
        input_path = fixture / "speech-probe.txt"
        input_path.write_text("这是一次语音合成测试。", encoding="utf-8")
        input_path.chmod(0o444)
        stopped_case(image, libraries, fixture, "speech-approved-model-exits-normally", cases,
                     args=("/reviewed-tts", "zf_001", f"{FIXTURE}/{input_path.name}", "/audio/probe.wav"),
                     mounts=("--volume", f"{model}:/reviewed-tts:ro,Z", "--volume", f"{output_dir}:/audio:rw,Z"),
                     code=0, deadline=95, memory="1024m")
        audio = output_dir / "probe.wav"
        require(audio.is_file() and not audio.is_symlink() and 44 < audio.stat().st_size <= 8 * 1024**2,
                "Speech worker WAV output size is invalid")
        with wave.open(str(audio), "rb") as wav:
            rate, frames = wav.getframerate(), wav.getnframes()
            require(wav.getnchannels() == 1 and wav.getsampwidth() == 2 and 16000 <= rate <= 48000
                    and rate // 10 <= frames <= rate * 60, "Speech worker WAV format or duration is invalid")
            samples = wav.readframes(frames)
            require(len(samples) == frames * 2 and any(samples), "Speech worker WAV is truncated or silent")
        cases.append({"name": "speech-generated-valid-pcm", "passed": True, "sampleRate": rate, "frames": frames})
        audio.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--probe", type=Path, required=True)
    parser.add_argument("--onnx-fixture", type=Path, help="Previously reviewed, job-owned model directory")
    parser.add_argument("--speech-fixture", type=Path, help="Previously reviewed, job-owned speech model directory")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--tag", required=True)
    args = parser.parse_args()
    require(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and os.geteuid() != 0,
            "Docker validation requires an ephemeral Linux runner")
    require(re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,48}", args.tag), "Choose a plain Docker tag")
    models = {}
    for role, path in zip(WORKERS, (args.onnx_fixture, args.speech_fixture)):
        if path is not None:
            require(path.is_dir() and not path.is_symlink() and (path.resolve().is_relative_to(ROOT / "build-function3")),
                    "Model checks require a reviewed fixture in this job's workspace")
        models[role] = path.resolve() if path is not None else None
    args.output.mkdir(parents=True, exist_ok=False)
    with verification_report(args.output) as report, tempfile.TemporaryDirectory(prefix="nebula-workers-") as directory:
        work = Path(directory)
        release = work / "release"
        report["stage"] = "verify-native-archive"
        manifest = extract_payload(args.archive.resolve(), release)
        require("native-runtime.json" in manifest["files"], "The tested archive must include the Native build")
        report["revision"] = manifest["revision"]
        context = work / "context"
        context.mkdir()
        shutil.copy2(ROOT / "Dockerfile", context / "Dockerfile")
        images = {role: f"nebula-{role}:{args.tag}" for role in WORKERS}
        build_refs = {role: f"{tag}-build-{secrets.token_hex(6)}" for role, tag in images.items()}
        identities = {role: program_identity(release, role) for role in WORKERS}
        ids = {}
        for role, image in images.items():
            report["stage"] = "build-" + role
            program, = PROGRAMS_BY_ROLE[role]
            stage = context / role
            stage.mkdir(mode=0o755)
            shutil.copy2(release / program, stage / Path(program).name)
            shutil.copy2(release / "LICENSE", stage / "LICENSE")
            require(not image_tags(image) and not image_tags(build_refs[role]), "Refusing to replace an existing Docker tag")
            command("build", "--network=none", "--pull=false", "--target", role, "--tag", image,
                    "--tag", build_refs[role], "--label", f"{PROGRAM_SET_LABEL}={identities[role][1]}",
                    "--build-arg", f"NEBULA_REVISION={manifest['revision']}", str(context), timeout=200)
            ids[role] = image_id(image)
        archive = args.output / "nebula-native-worker-images-linux-amd64.tar.gz"
        report["stage"] = "export-and-reload"
        reload_delivery(archive, images, build_refs, ids)
        fixture = work / "fixture"
        fixture.mkdir(mode=0o755)
        (fixture / "models").mkdir(mode=0o755)
        shutil.copy2(args.probe, fixture / "onnx-probe")
        (fixture / "onnx-probe").chmod(0o555)
        for name, data in (("text.txt", b"synthetic"), ("invalid.txt", b"\xff"),
                           ("limit.txt", b"x" * 4096), ("large.txt", b"x" * 4097)):
            (fixture / name).write_bytes(data)
            (fixture / name).chmod(0o444)
        checks = report["workerChecks"] = {}
        for role, other, run in ((WORKERS[0], WORKERS[1], check_onnx), (WORKERS[1], WORKERS[0], check_speech)):
            report["stage"] = "verify-" + role
            libraries = work / role
            prepare_loaded_image_runtime(release, libraries, role, ids[role], ids[other], identities[role])
            checks[role] = []
            run(images[role], libraries, fixture, checks[role], models[role])
        report.update(passed=True, stage="complete", network="none",
                      nativeWorkerProcessesVerified=True, textGenerationVerified=models[WORKERS[0]] is not None,
                      speechSynthesisVerified=models[WORKERS[1]] is not None,
                      nativeWorkersVerified=all(model is not None for model in models.values()),
                      loadedArchive=True, mismatchedImageRejected=True, archiveSha256=checksum(archive),
                      runtimeArchiveSha256=checksum(args.archive))
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
