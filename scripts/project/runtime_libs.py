"""Stage the Linux loader and shared libraries from the current machine for offline containers."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import platform
import re
import subprocess
import sys


PROGRAMS = (
    "webserver",
    "fleet/nebula_fleet_coordinator",
    "fleet/nebula_fleet_edge",
    "fleet/nebula_fleet_ctl",
    "fleet/nebula_fleet_agent",
)
PROGRAMS_BY_ROLE = {
    "web": PROGRAMS[:1],
    "fleet": PROGRAMS[1:],
    "onnx-worker": ("workers/webserver-onnx-worker",),
    "speech-worker": ("workers/function3-tts-worker",),
}
LOADER = "ld-linux-x86-64.so.2"
PROGRAM_SET_LABEL = "org.nebula.runtime.program-set-sha256"


def checksum(path):
    with path.open("rb") as data:
        digest = sha256()
        for chunk in iter(lambda: data.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def libraries(binary):
    output = subprocess.run(["ldd", str(binary)], check=True, capture_output=True, text=True, timeout=10).stdout
    resolved = {}
    for entry in output.splitlines():
        line = entry.strip()
        if not line or line.startswith("linux-vdso."):
            continue
        if line.endswith("=> not found"):
            raise ValueError(f"{binary.name} needs an existing compatible {line.split()[0]}")
        match = re.fullmatch(r"(?:(\S+) => )?(/[^\n]+?) \(0x[0-9a-f]+\)", line)
        if not match:
            raise ValueError(f"Unrecognized loader result for {binary.name}")
        source = Path(match[2]).resolve(strict=True)
        name = match[1] or Path(match[2]).name
        if not re.fullmatch(r"[A-Za-z0-9._+-]+\.so(?:\.[0-9]+)*", name) or not source.is_file():
            raise ValueError(f"Invalid shared library for {binary.name}")
        resolved[name] = source
    if LOADER not in resolved:
        raise ValueError(f"Expected the Linux x86-64 loader for {binary.name}")
    return resolved


def program_identity(root, role):
    """Bind the role to the actual compiled files, even across builds of the same revision."""
    if role not in PROGRAMS_BY_ROLE:
        raise ValueError("Invalid runtime role")
    manifest = json.loads((root / "release.json").read_text(encoding="utf-8"))
    programs = PROGRAMS_BY_ROLE[role]
    revision = manifest.get("revision")
    if not isinstance(revision, str) or not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Invalid runtime source revision")
    identity = sha256(f"nebula-docker-program-set-v1\n{role}\n{revision}\n".encode("ascii"))
    for program in programs:
        digest = checksum(root / program)
        if digest != manifest["files"].get(program):
            raise ValueError(f"Release checksum mismatch for {program}")
        identity.update(f"{program} {digest}\n".encode("ascii"))
    return revision, identity.hexdigest()


def verify_image(image, role, program_set):
    if not re.fullmatch(rf"(?:sha256:[a-f0-9]{{64}}|nebula-{role}:[a-z0-9][a-z0-9._-]{{0,127}})", image):
        raise ValueError("Use a local NEBULA image tag for the selected role or an immutable image ID")
    template = '{{.Os}}/{{.Architecture}} {{index .Config.Labels "' + PROGRAM_SET_LABEL + '"}}'
    reply = subprocess.run(["docker", "image", "inspect", "--format", template, image],
                           capture_output=True, text=True, timeout=10)
    if reply.returncode != 0:
        raise ValueError("The selected NEBULA image is not available locally")
    if reply.stdout.strip() != f"linux/amd64 {program_set}":
        raise ValueError("Docker image and runtime programs differ")


def prepare(root, output, role="web", image=None):
    if not sys.platform.startswith("linux") or platform.machine() != "x86_64":
        raise ValueError("Use a Linux x86-64 host with the compatible local runtime libraries")
    revision, program_set = program_identity(root, role)
    if image is not None:
        verify_image(image, role, program_set)
    sources = {}
    hashes = {}
    programs = PROGRAMS_BY_ROLE[role]
    for program in programs:
        binary = root / program
        for name, source in libraries(binary).items():
            digest = checksum(source)
            if name in hashes and hashes[name] != digest:
                raise ValueError(f"{role} programs resolve conflicting versions of {name}")
            hashes[name] = digest
            sources[name] = source
    output.mkdir(mode=0o755, parents=True, exist_ok=False)
    output.chmod(0o755)
    for name, source in sorted(sources.items()):
        target = output / name
        with target.open("xb") as file:
            file.write(source.read_bytes())
        if checksum(target) != hashes[name]:
            raise ValueError(f"Library changed during preparation: {name}")
        target.chmod(0o555 if name == LOADER else 0o444)
    report = {"architecture": "linux/amd64", "revision": revision, "role": role, "libraries": hashes,
              "programSetSha256": program_set, "imageProgramSetVerified": image is not None}
    (output / "libraries.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True, help="Extracted, verified NEBULA Linux release")
    parser.add_argument("--role", choices=PROGRAMS_BY_ROLE, default="web")
    parser.add_argument("--output", type=Path, required=True, help="New mount directory for local libraries")
    parser.add_argument("--image", help="Verify a local Docker image against this role's compiled programs")
    args = parser.parse_args()
    try:
        report = prepare(args.root.resolve(), args.output.resolve(), args.role, args.image)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Cannot prepare the compatible local runtime: {error}\n")
    print(f"Prepared {len(report['libraries'])} compatible libraries for {report['revision']}")


if __name__ == "__main__":
    main()
