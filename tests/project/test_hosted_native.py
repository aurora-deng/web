"""Verify Native SDK and image identity rules using only synthetic inputs."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/project"))
import hosted_native as native
from runtime_libs import program_identity


class FixtureReply(io.BytesIO):
    def geturl(self):
        return "https://release-assets.githubusercontent.com/owned-fixture"


class NativeDependencies(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def archive(self, rows):
        target = self.root / "fixture.tar.gz"
        with tarfile.open(target, "w:gz") as archive:
            for name, kind, value in rows:
                item = tarfile.TarInfo(name)
                item.type = kind
                if item.isfile():
                    item.size = len(value)
                    archive.addfile(item, io.BytesIO(value))
                else:
                    item.linkname = value
                    archive.addfile(item)
        return target

    def test_pinned_download_checks_length_hash_and_redirect(self):
        content = b"fixture-sdk"
        digest = hashlib.sha256(content).hexdigest()
        source = "https://github.com/owned-fixture"
        def opener(_url, timeout):
            self.assertEqual(timeout, 30)
            return FixtureReply(content)
        result = native.download(source, self.root / "good", len(content), digest, opener=opener)
        self.assertEqual(result["sha256"], digest)
        with self.assertRaisesRegex(ValueError, "exceeds"):
            native.download(source, self.root / "large", len(content) - 1, opener=opener)
        with self.assertRaisesRegex(ValueError, "checksum"):
            native.download(source, self.root / "wrong", len(content), "0" * 64, opener=opener)
        with self.assertRaisesRegex(ValueError, "approved HTTPS"):
            native.trusted_url("https://github.com.example.invalid/fixture")

    def test_extract_keeps_single_root(self):
        source = self.archive([("fixture/include/sdk.h", tarfile.REGTYPE, b"fixture"),
                               ("fixture/lib/libfixture.so.1.0", tarfile.REGTYPE, b"fixture")])
        prefix = native.extract(source, self.root / "extracted")
        self.assertEqual(prefix.name, "fixture")
        self.assertEqual((prefix / "include/sdk.h").read_bytes(), b"fixture")

    def test_exact_rocketmq_submodule_links_are_omitted_to_allow_verified_protocol_copies(self):
        source = self.archive([("fixture/cpp/CMakeLists.txt", tarfile.REGTYPE, b"fixture"),
                               *(("fixture/" + path.as_posix(), tarfile.SYMTYPE, target)
                                 for path, target in native.ROCKET_PROTOCOL_LINKS.items())])
        prefix = native.extract(source, self.root / "source", detached_links=native.ROCKET_PROTOCOL_LINKS)
        self.assertTrue((prefix / "cpp/CMakeLists.txt").is_file())
        self.assertFalse((prefix / "cpp/proto").exists())
        with self.assertRaisesRegex(ValueError, "must target a sibling"):
            native.extract(source, self.root / "generic")

    def test_extract_rejects_invalid_paths_and_links_before_writing(self):
        destination = self.root / "extracted"
        for rows in (
            [("fixture/../outside", tarfile.REGTYPE, b"x")],
            [("fixture/.git/config", tarfile.REGTYPE, b"x")],
            [("fixture/a", tarfile.REGTYPE, b"x"), ("second/x", tarfile.REGTYPE, b"x")],
            [("fixture/lib/libfixture.so", tarfile.SYMTYPE, "../outside.so")],
            [("fixture/lib/libfixture.so", tarfile.SYMTYPE, "libmissing.so")],
            [("fixture/lib/libfixture.so", tarfile.SYMTYPE, "libfixture.so.1"),
             ("fixture/lib/libfixture.so.1", tarfile.SYMTYPE, "libfixture.so")],
            [("fixture/lib/libfixture.so", tarfile.REGTYPE, b"x"),
             ("fixture/lib/libfixture.so/child", tarfile.REGTYPE, b"x")],
        ):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                native.extract(self.archive(rows), destination)
            self.assertFalse(destination.exists())

    def test_worker_images_have_separate_package_identities(self):
        folder = self.root / "workers"
        folder.mkdir()
        contents = {name: b"same-fixture-binary" for name in (
            "workers/webserver-onnx-worker", "workers/function3-tts-worker")}
        for name, data in contents.items():
            (self.root / name).write_bytes(data)
        (self.root / "release.json").write_text(json.dumps({
            "revision": "1" * 40,
            "files": {name: hashlib.sha256(data).hexdigest() for name, data in contents.items()},
        }))
        onnx = program_identity(self.root, "onnx-worker")
        speech = program_identity(self.root, "speech-worker")
        self.assertNotEqual(onnx, speech)
        (folder / "function3-tts-worker").write_bytes(b"changed")
        self.assertEqual(program_identity(self.root, "onnx-worker"), onnx)
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            program_identity(self.root, "speech-worker")

    def test_fifo_policy_manifest_has_exact_lf_and_legacy_crlf_identities(self):
        patches = ROOT / "scripts/function3/dependencies/patches"
        manifest = json.loads((patches / "SdkCompatibility/rocketmq-sdk-compat.json").read_text())
        entry = next(row for row in manifest if row["path"] == "cpp/source/rocketmq/FifoProducerPartition.cpp")
        lf = (patches / "FifoProducerPartition/FifoProducerPartition.cpp").read_bytes().replace(b"\r\n", b"\n")
        self.assertEqual(hashlib.sha256(lf).hexdigest(), entry["installedLfSha256"])
        self.assertEqual(hashlib.sha256(lf.replace(b"\n", b"\r\n")).hexdigest(), entry["installedSourceSha256"])

    def test_changed_onnx_test_fixture_stops_before_patching_or_downloading_speech(self):
        def altered_download(_url, output, _limit):
            output.write_bytes(b"synthetic unopened fixture")
            return {"bytes": 643}
        report = {"archives": {}}
        with patch.object(native, "download", side_effect=altered_download) as download, \
                patch.object(native.subprocess, "check_output", return_value="0" * 40):
            with self.assertRaisesRegex(ValueError, "differs from"):
                native.prepare_models(self.root / "models", report)
        download.assert_called_once()
        self.assertEqual(report["stage"], "download-onnx-fixture/genai_config.json")


if __name__ == "__main__":
    unittest.main()
