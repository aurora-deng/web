"""Probe-driver safety and framing contracts; no Docker or real business service."""
import io
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/project'))
import docker_boundaries as boundary


class DockerBoundaries(unittest.TestCase):
    def test_missing_origin_probe_keeps_authentication_but_omits_only_origin(self):
        response=SimpleNamespace(status=403, read=lambda limit:b'{}')
        connection=Mock(); connection.getresponse.return_value=response
        client=SimpleNamespace(cookie='synthetic-cookie',csrf='synthetic-csrf')
        with patch.object(boundary.http_client,'HTTPConnection',return_value=connection):
            self.assertEqual(boundary.raw_http(40000,'POST','/api/tree/posts',b'{}',client,origin=None),(403,{}))
        headers=connection.request.call_args.args[3]
        self.assertNotIn('Origin',headers)
        self.assertEqual(headers['Cookie'],'synthetic-cookie')
        self.assertEqual(headers['X-CSRF-Token'],'synthetic-csrf')
        connection.close.assert_called_once()

    def test_origin_bypass_probe_keeps_cookie_csrf_and_bearer_together(self):
        response=SimpleNamespace(status=403, read=lambda limit:b'{}')
        connection=Mock(); connection.getresponse.return_value=response
        client=SimpleNamespace(cookie='synthetic-cookie',csrf='synthetic-csrf')
        with patch.object(boundary.http_client,'HTTPConnection',return_value=connection):
            boundary.http(40000,'POST','/api/tree/posts',{},client,
                          origin='https://unapproved.invalid',authorization='Bearer invalid-synthetic-token')
        headers=connection.request.call_args.args[3]
        self.assertEqual(headers['Authorization'],'Bearer invalid-synthetic-token')
        self.assertEqual(headers['Cookie'],'synthetic-cookie')
        self.assertEqual(headers['X-CSRF-Token'],'synthetic-csrf')
        self.assertEqual(headers['Origin'],'https://unapproved.invalid')

    def test_invalid_targets_are_refused_before_any_connection(self):
        with patch.object(boundary.http_client, 'HTTPConnection') as connect, patch.object(boundary.socket, 'create_connection') as raw:
            for port in (None, True, 0, 22, -1, 65536):
                with self.assertRaises(boundary.BoundaryFailure): boundary.http(port, 'GET', '/health/live')
                with self.assertRaises(boundary.BoundaryFailure): boundary.Wire(port)
            for route in ('http://unapproved.invalid/', '//unapproved.invalid/'):
                with self.assertRaises(boundary.BoundaryFailure): boundary.http(40000, 'GET', route)
        connect.assert_not_called(); raw.assert_not_called()

    def test_rejection_probes_target_a_valid_get_route_and_remain_bounded(self):
        cases = boundary.malformed_cases()
        self.assertEqual(len({name for name, _ in cases}), len(cases))
        self.assertTrue(all(data.startswith(b'GET ') and len(data) < 70000 for _, data in cases))
        self.assertIn(b'Content-Length: 18446744073709551616', dict(cases)['overflow-length'])
        self.assertIn(b'Host: localhost\r\nHost:', dict(cases)['duplicate-host'])

    def wire(self, data):
        value = boundary.Wire.__new__(boundary.Wire)
        value.reader = io.BytesIO(data)
        return value

    def test_response_reader_preserves_two_pipeline_responses(self):
        data = b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}'
        wire = self.wire(data * 2)
        self.assertEqual(wire.response(), (200, b'{}'))
        self.assertEqual(wire.response(), (200, b'{}'))
        self.assertEqual(wire.response(), (0, b''))

    def test_truncated_oversized_and_ambiguous_probe_responses_fail(self):
        for data in (b'HTTP/1.1 200 OK\r\nContent-Length: 65537\r\n\r\n',
                     b'HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n',
                     b'HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nx',
                     b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'):
            with self.assertRaises(boundary.BoundaryFailure): self.wire(data).response()

    def test_container_identity_must_match_before_health_or_process_inspection(self):
        for output in (b'1 nebula-release-aaaaaaaaaaaa', b'123 other-container'):
            with patch.object(boundary.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=output)), \
                 patch.object(boundary, 'http') as network:
                with self.assertRaises(boundary.BoundaryFailure):
                    boundary.owned_listener('nebula-release-aaaaaaaaaaaa', 40000, 'a'*40)
                network.assert_not_called()

    def test_no_full_container_inspection_or_credential_values_are_requested(self):
        def fake_run(command, **kwargs):
            self.assertNotIn('{{json .}}', command)
            self.assertNotIn('.Config.Env', ' '.join(command))
            self.assertEqual(kwargs['timeout'], 5)
            data = b'123 nebula-release-aaaaaaaaaaaa' if command[1] == 'inspect' else b'127.0.0.1:40000'
            return SimpleNamespace(returncode=0, stdout=data)
        with patch.object(boundary.subprocess, 'run', side_effect=fake_run), \
             patch.object(boundary.Path, 'stat', return_value=SimpleNamespace(st_uid=42)), \
             patch.object(boundary.os, 'geteuid', return_value=42, create=True), \
             patch.object(boundary, 'http', return_value=(200, {'revision':'a'*12})):
            self.assertTrue(callable(boundary.owned_listener('nebula-release-aaaaaaaaaaaa', 40000, 'a'*40)))


if __name__ == '__main__': unittest.main()
