"""Prepare pinned Native SDKs in a disposable Ubuntu runner's workspace."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import sys
import tarfile
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

from hosted_business import failure_summary


ROOT = Path(__file__).resolve().parents[2]
SDK = {
    "onnx": ("microsoft/onnxruntime", "v1.28.0", "onnxruntime-linux-x64-1.28.0.tgz",
             9125960, "a3e1b79d7bb1bf09696ce675f49e4064e6c81f6202b8225624fff0e93f8d6407"),
    "genai": ("microsoft/onnxruntime-genai", "v0.17.0", "onnxruntime-genai-0.17.0-linux-x64.tar.gz",
              11811857, "482a17113556ff76c53820b801f391cdcbaac0b6c4089065182683c03fdbc8d9"),
    "sherpa": ("k2-fsa/sherpa-onnx", "v1.13.8", "sherpa-onnx-v1.13.8-linux-x64-shared-lib.tar.bz2",
               9816899, "3892d184be41027e18165e67f549cd4e4cdd8dcd73ac5579e97afd55e14e30b6"),
}
ROCKET_CLIENTS = "da8271b572b41b627bcbbdfb5b3310c0c5e4736b"
ROCKET_APIS = "bc8e1845a8b0a1b5ec828690324401a323244354"
ROCKET_PROTOCOL = {
    "admin.proto": "7dbb7027dd3387984360ccef0bf32b197f9a152d",
    "definition.proto": "060a2ff553216ccaeab4b9a0331ce3a28cd8a60c",
    "service.proto": "b58ac41c936e098bc337295beb7bea14359485ec",
}
ROCKET_PROTOCOL_LINKS = {
    PurePosixPath("cpp/proto/apache/rocketmq/v2") / name: "../../../../../protos/apache/rocketmq/v2/" + name
    for name in ROCKET_PROTOCOL
}
ARCHIVE_HOSTS = {"github.com", "release-assets.githubusercontent.com", "codeload.github.com",
                 "raw.githubusercontent.com"}
ONNX_FIXTURE_COMMIT = "1d67be30e5b1ed0c264f6f41c598f85157e8288b"
ONNX_FIXTURE = {
    "genai_config.json": (643, "24c3fda1ca60aaca962d3c7491e9084ca388dc15"),
    "past.onnx": (578141, "c47a93275fab54c33d41adc85baf6200c7edb058"),
    "tokenizer.json": (2114924, "c1148447551675ea739c440ee3e247df9f354d8f"),
    "tokenizer_config.json": (7338, "72ed7ddf55a7cf73f14e480fe8b632414df64a49"),
    "vocab.json": (798156, "84ef7fb594b5c0979e48bdeddb60a0adef33df0b"),
}
SPEECH_FIXTURE = ("kokoro-int8-multi-lang-v1_1.tar.bz2", 147082503,
                  "6ea79a9e7384721688b715d0fd4075a057559ca98e82b17760ead993918c777c")
SHERPA_HEADER = (
    "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf/sherpa-onnx/c-api/c-api.h",
    167657, "5fe0813c603dac768bce00fadd2e15b0a23b7b73",
)


def trusted_url(url):
    part = urlsplit(url)
    if part.scheme != "https" or part.netloc not in ARCHIVE_HOSTS:
        raise ValueError("Native SDK download left the approved HTTPS sources")


class ArchiveRedirect(HTTPRedirectHandler):
    max_redirections = 2
    max_repeats = 1

    def redirect_request(self, request, fp, code, message, headers, new_url):
        trusted_url(new_url)
        return super().redirect_request(request, fp, code, message, headers, new_url)


def download(url, archive, limit, expected=None, opener=None):
    trusted_url(url)
    opener = opener or build_opener(ArchiveRedirect()).open
    value = hashlib.sha256()
    total = 0
    with opener(url, timeout=30) as reply, archive.open("xb") as target:
        trusted_url(reply.geturl())
        while chunk := reply.read(min(1024**2, limit - total + 1)):
            total += len(chunk)
            if total > limit:
                raise ValueError("Native SDK archive exceeds its download budget")
            value.update(chunk)
            target.write(chunk)
    digest = value.hexdigest()
    if total == 0 or (expected is not None and (total != limit or digest != expected)):
        raise ValueError("Native SDK archive size or checksum mismatch")
    return {"bytes": total, "sha256": digest}


def extract(archive, destination, *, detached_links=None):
    """Unpack one archive root, allowing only relative links to sibling library files."""
    roots = set()
    paths = {}
    seen_paths = set()
    skipped_links = set()
    detached_links = detached_links or {}
    size = 0
    with tarfile.open(archive, "r:*") as bundle:
        for item in bundle:
            path = PurePosixPath(item.name)
            if (not path.parts or path.is_absolute() or {"..", ".git"}.intersection(path.parts)
                    or any(char in item.name for char in "\\:\x00\r\n") or path in seen_paths):
                raise ValueError("Invalid or repeated Native SDK archive path")
            seen_paths.add(path)
            roots.add(path.parts[0])
            size += item.size
            if len(seen_paths) > 20000 or size > 512 * 1024**2 or len(roots) != 1:
                raise ValueError("Native SDK archive exceeds its entry, size or layout bounds")
            relative = PurePosixPath(*path.parts[1:])
            if relative in detached_links:
                if not item.issym() or item.linkname != detached_links[relative]:
                    raise ValueError("RocketMQ protocol link differs from its fixed source commit")
                skipped_links.add(relative)
                continue
            if not (item.isfile() or item.isdir() or item.issym()):
                raise ValueError("Unsupported Native SDK archive member")
            if item.issym() and (
                path.parent.name not in ("lib", "lib64")
                or not re.fullmatch(r"[A-Za-z0-9._+-]+\.so(?:\.[0-9]+)*", path.name)
                or not re.fullmatch(r"[A-Za-z0-9._+-]+\.so(?:\.[0-9]+)*", item.linkname)
            ):
                raise ValueError("Native SDK link must target a sibling shared library")
            paths[path] = item
        if skipped_links != detached_links.keys():
            raise ValueError("Fixed RocketMQ protocol link set is incomplete")
        if not paths or any(
            parent in paths and not paths[parent].isdir()
            for path in paths for parent in path.parents
        ):
            raise ValueError("Invalid Native SDK archive directory structure")
        for path, item in paths.items():
            if not item.issym():
                continue
            seen = {path}
            target = path.with_name(item.linkname)
            while target in paths and paths[target].issym() and target not in seen:
                seen.add(target)
                target = target.with_name(paths[target].linkname)
            if target not in paths or not paths[target].isfile():
                raise ValueError("Native SDK archive contains a dangling or cyclic library link")
        destination.mkdir(exist_ok=False)
        bundle.extractall(destination, members=paths.values(), filter="data")
    return destination / roots.pop()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def download_source_blob(url, path, size, blob):
    receipt = download(url, path, size)
    actual = subprocess.check_output(["git", "hash-object", "--no-filters", str(path)],
                                     text=True, timeout=10).strip()
    if receipt["bytes"] != size or actual != blob:
        raise ValueError("File differs from the reviewed source")
    return receipt


def prepare_rocket_clients(source, protocols, prefix, build, checkpoint, run=subprocess.run):
    patch_dir = ROOT / "scripts/function3/dependencies/patches/SdkCompatibility"
    manifest = json.loads((patch_dir / "rocketmq-sdk-compat.json").read_text(encoding="utf-8"))
    checkpoint("rocketmq-upstream-checksums")
    for row in manifest:
        if digest(source / row["path"]) != row["upstreamSha256"]:
            raise ValueError("RocketMQ upstream source differs from the reviewed patch")
    patch = patch_dir / "rocketmq-sdk-compat.patch"
    checkpoint("rocketmq-apply-patch")
    run(["git", "-c", "init.templateDir=", "init", "--quiet"], cwd=source, check=True, timeout=20)
    run(["git", "apply", "--check", str(patch)], cwd=source, check=True, timeout=20)
    run(["git", "apply", str(patch)], cwd=source, check=True, timeout=20)
    checkpoint("rocketmq-installed-checksums")
    for row in manifest:
        expected = row.get("installedLfSha256", row["installedSourceSha256"])
        if digest(source / row["path"]) != expected:
            raise ValueError("RocketMQ patched source differs from the reviewed policy")
    checkpoint("rocketmq-fixed-protocols")
    target = source / "cpp/proto/apache/rocketmq/v2"
    target.mkdir(parents=True, exist_ok=True)
    for name, commit_blob in ROCKET_PROTOCOL.items():
        original = protocols / "apache/rocketmq/v2" / name
        result = run(["git", "hash-object", "--no-filters", str(original)], check=True,
                     text=True, capture_output=True, timeout=10)
        if result.stdout.strip() != commit_blob:
            raise ValueError("RocketMQ protocol file differs from its fixed source commit")
        if (target / name).exists():
            if digest(target / name) != digest(original):
                raise ValueError("RocketMQ client archive contains a different protocol file")
        else:
            shutil.copyfile(original, target / name)
    # Ubuntu publishes the protobuf development files via CMake's FindProtobuf.
    # Keep the reviewed SDK sources exact and adapt its config-only lookup in the job directory.
    protobuf_config = build.parent / "protobuf-package"
    protobuf_config.mkdir()
    (protobuf_config / "protobuf-config.cmake").write_text(
        "find_package(Protobuf MODULE REQUIRED)\n", encoding="ascii")
    checkpoint("rocketmq-configure")
    run(["cmake", "-S", str(source / "cpp"), "-B", str(build), "-DCMAKE_BUILD_TYPE=Release",
         "-DBUILD_EXAMPLES=OFF", "-DBUILD_TESTS=OFF", "-DFETCHCONTENT_FULLY_DISCONNECTED=ON",
         "-DCMAKE_INSTALL_LIBDIR=lib", f"-DCMAKE_INSTALL_PREFIX={prefix}",
         f"-Dprotobuf_DIR={protobuf_config}"], check=True, timeout=120)
    checkpoint("rocketmq-build")
    run(["cmake", "--build", str(build), "--parallel", "2"], check=True, timeout=780)
    checkpoint("rocketmq-install")
    run(["cmake", "--install", str(build)], check=True, timeout=60)
    policy = prefix / "share/function3-sdk-policy.json"
    policy.parent.mkdir(parents=True, exist_ok=True)
    fifo = ROOT / "scripts/function3/dependencies/patches/FifoProducerPartition/FifoProducerPartition.cpp"
    if digest(source / "cpp/source/rocketmq/FifoProducerPartition.cpp") != digest(fifo):
        raise ValueError("The installed RocketMQ source does not match the reviewed FIFO implementation")
    policy.write_text(json.dumps({"sdkCommit": ROCKET_CLIENTS, "policy": "bounded-fifo-callback-v1",
                                  "sha256": digest(fifo)}, indent=2) + "\n", encoding="utf-8")


def prepare(root, report):
    root.mkdir(exist_ok=False)
    prefixes = {}
    for role, (repository, tag, asset, size, digest_value) in SDK.items():
        report["stage"] = "download-" + role
        archive = root / asset
        report["archives"][role] = download(f"https://github.com/{repository}/releases/download/{tag}/{asset}",
                                              archive, size, digest_value)
        report["stage"] = "extract-" + role
        prefixes[role] = extract(archive, root / role)
    # The publisher's *-shared-lib archive intentionally contains only the shared objects.
    report["stage"] = "sherpa-fixed-c-api-header"
    include = prefixes["sherpa"] / "include/sherpa-onnx/c-api"
    include.mkdir(parents=True, exist_ok=True)
    url, size, blob = SHERPA_HEADER
    report["archives"]["sherpa-c-api-header"] = download_source_blob(url, include / "c-api.h", size, blob)
    sources = []
    for name, commit in (("rocketmq-clients", ROCKET_CLIENTS), ("rocketmq-apis", ROCKET_APIS)):
        report["stage"] = "download-" + name
        archive = root / (name + ".tar.gz")
        report["archives"][name] = download(f"https://codeload.github.com/apache/{name}/tar.gz/{commit}",
                                              archive, 32 * 1024**2)
        report["archives"][name]["commit"] = commit
        report["stage"] = "extract-" + name
        sources.append(extract(archive, root / name,
                               detached_links=ROCKET_PROTOCOL_LINKS if name == "rocketmq-clients" else None))
    prefixes["rocketmq"] = root / "rocketmq-install"
    prepare_rocket_clients(*sources, prefixes["rocketmq"], root / "rocketmq-build",
                           lambda stage: report.update(stage=stage))
    cache = root / "native-cache.cmake"
    names = {"onnx": "ONNX_RUNTIME", "genai": "ONNX_GENAI", "sherpa": "SHERPA", "rocketmq": "ROCKETMQ"}
    cache.write_text("".join(
        f"set(WEBSERVER_{names[role]}_ROOT \"{prefix.as_posix()}\" CACHE PATH \"Reviewed SDK\")\n"
        for role, prefix in prefixes.items()
    ), encoding="utf-8")
    return {"NATIVE_CACHE": str(cache),
            **{f"WEB_CI_{role.upper()}_ROOT": str(prefix) for role, prefix in prefixes.items()}}


def prepare_models(root, report):
    root.mkdir(exist_ok=False)
    onnx = root / "onnx"
    onnx.mkdir()
    report["onnxFixtureCommit"] = ONNX_FIXTURE_COMMIT
    upstream = ("https://raw.githubusercontent.com/microsoft/onnxruntime-genai/" + ONNX_FIXTURE_COMMIT
                + "/test/models/hf-internal-testing/tiny-random-gpt2-fp32/")
    for name, (size, blob) in ONNX_FIXTURE.items():
        report["stage"] = "download-onnx-fixture/" + name
        report["archives"][name] = download_source_blob(upstream + name, onnx / name, size, blob)
    # This random model provides a tokenizer rather than a chat format.
    # Give the synthetic user messages a deterministic single-line projection.
    config = onnx / "tokenizer_config.json"
    tokenizer = json.loads(config.read_text(encoding="utf-8"))
    tokenizer["chat_template"] = "{% for message in messages %}{{ message['content'] }}{% endfor %}"
    config.write_text(json.dumps(tokenizer, ensure_ascii=False) + "\n", encoding="utf-8")
    report["fixtureTokenizerConfigSha256"] = digest(config)

    report["stage"] = "download-speech-fixture"
    asset, size, expected = SPEECH_FIXTURE
    source = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/" + asset
    speech_archive = root / asset
    report["archives"]["speech"] = download(source, speech_archive, size, expected)
    report["stage"] = "extract-speech-fixture"
    speech = extract(speech_archive, root / "speech")
    report["downloadedModels"] = True
    return {"WEB_CI_ONNX_FIXTURE": str(onnx), "WEB_CI_SPEECH_FIXTURE": str(speech)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--install-approved", action="store_true")
    mode.add_argument("--approved-fixtures", action="store_true")
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    if (sys.platform != "linux" or platform.machine() != "x86_64" or os.geteuid() == 0
            or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or 'VERSION_ID="24.04"' not in Path("/etc/os-release").read_text(encoding="utf-8").splitlines()):
        parser.error("Use an ephemeral Ubuntu 24.04 x64 GitHub runner")
    root = args.directory.resolve()
    if (not root.is_relative_to(ROOT / "build-function3") or root.exists()
            or not re.fullmatch(r"[A-Za-z0-9/._-]+", root.as_posix())):
        parser.error("Choose an unused Native SDK directory in the workspace")
    report = {"passed": False, "stage": "runner-preflight", "archives": {}, "runnerOnly": True,
              "downloadedModels": False}
    suffix = "fixtures" if args.approved_fixtures else "dependencies"
    path = ROOT / f"build-function3/hosted-native-{suffix}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        values = prepare_models(root, report) if args.approved_fixtures else prepare(root, report)
        with Path(os.environ["GITHUB_ENV"]).open("a", encoding="utf-8") as output:
            for name, value in values.items():
                output.write(f"{name}={value}\n")
        report.update(passed=True, stage="complete")
    except Exception as error:
        report.update(failure_summary(error))
        raise SystemExit(f"Native SDK preparation stopped at {report['stage']}: {type(error).__name__}") from None
    finally:
        path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
