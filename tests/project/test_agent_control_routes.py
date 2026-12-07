"""Pure configuration and file-snapshot contracts; no production or network IO."""
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend.study.AccountWorkspace.FrontendSnapshot import FrontendSnapshot
from backend.study.AccountWorkspace.GatewayConfig import add_workspace
from tools.observability.gateways.gateway import render


def selected(config, path):
    listener = next(item for item in config['static_resources']['listeners'] if item['name'] == 'nebula_http')
    routes = listener['filter_chains'][0]['filters'][0]['typed_config']['route_config']['virtual_hosts'][0]['routes']
    for route in routes:
        match = route['match']
        segment = match.get('path_separated_prefix')
        if (path == match.get('path') or path.startswith(match.get('prefix', '\0')) or
                segment and (path == segment or path.startswith(segment + '/'))):
            return route
    raise AssertionError(path)


class AgentRoutes(unittest.TestCase):
    def config(self, serve=False):
        return add_workspace(render(38110, 38111, 38112, ROOT / 'build-function3' / 'fixture-access.jsonl'),
                             38113, ['http://127.0.0.1:38110'], serve_frontend=serve)

    def test_native_access_is_exact_and_precedes_executable_prefix(self):
        config = self.config()
        access = selected(config, '/api/private/agent-control/access')
        self.assertEqual(access['name'], 'agent_control_access')
        self.assertEqual(access['route']['cluster'], selected(config, '/api/auth/login')['route']['cluster'])
        self.assertEqual(selected(config, '/api/private/agent-control/access/extra')['name'], 'agent_control')

    def test_executable_routes_use_workspace_and_bounded_timeout(self):
        route = selected(self.config(), '/api/private/agent-control/invoke')
        self.assertEqual(route['route']['cluster'], 'nebula_study')
        self.assertEqual(route['route']['timeout'], '15s')

    def test_control_page_and_assets_stay_native_with_public_snapshot_enabled(self):
        for serve in (False, True):
            config = self.config(serve)
            for path in ('/phase11/agent-control', '/phase11/agent-control/', '/phase11/agent-control/app.js',
                         '/phase11/agent-control/WorkflowCanvas.js', '/phase11/agent-control/SchemaForm/SchemaForm.js'):
                with self.subTest(serve=serve, path=path):
                    route = selected(config, path)
                    self.assertEqual(route['name'], 'agent_control_page')
                    self.assertNotEqual(route['route']['cluster'], 'nebula_study')

    def test_native_script_allowlist_keeps_auth_and_javascript_mime(self):
        source = (ROOT / 'backend/application/modules/agentcontrol/transport/AgentControlHttp/AgentControlHttp.cpp').read_text(encoding='utf-8')
        for asset in ('WorkflowCanvas.js', 'SchemaForm/SchemaForm.js'):
            self.assertIn('router.GET("/phase11/agent-control/' + asset + '"', source)
            self.assertTrue((ROOT / 'frontend/phase11/agent-control' / asset).is_file())
        self.assertIn('(void)requireAccess(context);', source)
        self.assertIn('std::filesystem::path(name).extension() == ".js"', source)
        self.assertIn('text/javascript; charset=utf-8', source)

    def test_permission_workspace_stays_native_with_public_snapshot_enabled(self):
        for serve in (False, True):
            for path in ('/phase11/admin/permissions', '/phase11/admin/permissions/',
                         '/phase11/admin/permissions/index.html', '/phase11/admin/permissions/app.js'):
                route = selected(self.config(serve), path)
                self.assertEqual(route['name'], 'permissions_page')
                self.assertNotEqual(route['route']['cluster'], 'nebula_study')
        self.assertNotEqual(selected(self.config(True), '/phase11/admin/permissions-public/app.js')['name'], 'permissions_page')

    def test_control_page_match_has_segment_boundary(self):
        self.assertNotEqual(selected(self.config(True), '/phase11/agent-control-public/app.js')['name'], 'agent_control_page')

    def test_public_snapshot_excludes_all_private_control_files(self):
        with tempfile.TemporaryDirectory(prefix='agent-snapshot-') as folder:
            root = Path(folder)
            for rel in ('index.html', 'study/index.html', 'asset-manifest.json',
                        'agent-control/index.html', 'agent-control/app.js', 'agent-control/style.css',
                        'agent-control/WorkflowCanvas.js', 'agent-control/SchemaForm/SchemaForm.js',
                        'admin/permissions/index.html', 'admin/permissions/app.js', 'admin/permissions/style.css'):
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text('{"version":"0000000000000000"}' if rel == 'asset-manifest.json' else 'fixture', encoding='utf8')
            snapshot = FrontendSnapshot(root)
            self.assertIsNotNone(snapshot.asset('/phase11/'))
            self.assertIsNotNone(snapshot.asset('/phase11/study/'))
            self.assertFalse(any(path.startswith('/phase11/agent-control') for path in snapshot.routes))
            self.assertFalse(any(path.startswith('/phase11/admin/permissions') for path in snapshot.routes))


if __name__ == '__main__':
    unittest.main()
