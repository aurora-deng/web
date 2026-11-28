"""Offline CMake TLS guards; compile/link fixtures never run or open listeners."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULE = ROOT / "cmake/GrpcTlsCompatibility.cmake"


class GrpcTlsCompatibility(unittest.TestCase):
    def configure(self, targets, *, compiler_probe=False, boring_headers=False, broken_link=False):
        cmake = shutil.which("cmake")
        if not cmake:
            self.skipTest("CMake is not installed; no dependency was installed")
        with tempfile.TemporaryDirectory(prefix="grpc-tls-guard-") as temporary:
            source = Path(temporary)
            if compiler_probe and not (shutil.which("c++") or shutil.which("g++") or shutil.which("cl")):
                self.skipTest("No existing C++ compiler; no dependency was installed")
            language = "CXX" if compiler_probe else "NONE"
            lines = ["cmake_minimum_required(VERSION 3.16)", f"project(GrpcTlsGuard {language})"]
            lines += [f"add_library({target} INTERFACE IMPORTED)" for target in targets]
            if compiler_probe:
                include = source / "include"
                (include / "openssl").mkdir(parents=True)
                (include / "grpcpp/security").mkdir(parents=True)
                (include / "openssl/ssl.h").write_text(
                    ("#define OPENSSL_IS_BORINGSSL 1\n" if boring_headers else "") +
                    "using SSL_CTX = int;\ninline int TLS_method(){return 0;}\n"
                    "inline SSL_CTX *SSL_CTX_new(int){return nullptr;}\n"
                    "inline void SSL_CTX_free(SSL_CTX*){}\n", encoding="utf-8")
                create = ("int CreateChannel(const char*,int);" if broken_link else
                          "inline int CreateChannel(const char*,int){return 1;}")
                (include / "grpcpp/create_channel.h").write_text(
                    "namespace grpc {" + create + "}\n", encoding="utf-8")
                (include / "grpcpp/security/credentials.h").write_text(
                    "namespace grpc { struct SslCredentialsOptions {}; "
                    "inline int SslCredentials(SslCredentialsOptions){return 1;} }\n",
                    encoding="utf-8")
                for target in targets:
                    lines.append(f'set_property(TARGET {target} PROPERTY INTERFACE_INCLUDE_DIRECTORIES "{include.as_posix()}")')
            lines += [f'include("{MODULE.as_posix()}")', "webserver_require_compatible_grpc_tls()"]
            (source / "CMakeLists.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
            env = {key: os.environ[key] for key in ("PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "LANG") if key in os.environ}
            return subprocess.run([cmake, "-S", str(source), "-B", str(source / "build"), "-G", "Ninja",
                                   "-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY"],
                                  capture_output=True, text=True, env=env, timeout=30)

    def test_system_openssl_targets_are_accepted(self):
        result = self.configure(["OpenSSL::SSL", "OpenSSL::Crypto", "gRPC::grpc++"])
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_each_bundled_tls_target_is_rejected(self):
        for target in ("gRPC::SSL", "gRPC::Crypto", "gRPC::ssl", "gRPC::crypto"):
            with self.subTest(target=target):
                result = self.configure(["OpenSSL::SSL", "OpenSSL::Crypto", "gRPC::grpc++", target])
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Incompatible gRPC TLS provider", result.stderr)
                self.assertIn("gRPC_SSL_PROVIDER=package", result.stderr)

    def test_missing_native_tls_target_is_rejected(self):
        for targets in (["OpenSSL::SSL"], ["OpenSSL::Crypto"], []):
            with self.subTest(targets=targets):
                result = self.configure(targets)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Native TLS requires", result.stderr)

    def test_actual_compile_and_link_requirements_are_accepted(self):
        result = self.configure(["OpenSSL::SSL", "OpenSSL::Crypto", "gRPC::grpc++"],
                                compiler_probe=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("WEBSERVER_GRPC_TLS_LINKS - Success", result.stdout)

    def test_boringssl_headers_are_rejected_even_without_bundled_targets(self):
        result = self.configure(["OpenSSL::SSL", "OpenSSL::Crypto", "gRPC::grpc++"],
                                compiler_probe=True, boring_headers=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Incompatible gRPC TLS compile/link inputs", result.stderr)

    def test_unresolved_grpc_symbols_are_rejected(self):
        result = self.configure(["OpenSSL::SSL", "OpenSSL::Crypto", "gRPC::grpc++"],
                                compiler_probe=True, broken_link=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Incompatible gRPC TLS compile/link inputs", result.stderr)

    def test_application_invokes_guard_immediately_after_package_lookup(self):
        text = (ROOT / "CMakeLists.txt").read_text(encoding="utf-8-sig")
        self.assertIn('find_package(gRPC CONFIG REQUIRED)\n    include("${PROJECT_SOURCE_DIR}/cmake/GrpcTlsCompatibility.cmake")\n    webserver_require_compatible_grpc_tls()', text)
        self.assertNotIn("SKIP_GRPC_TLS", MODULE.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
