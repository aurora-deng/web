"""Load an isolated, read-only snapshot of the NEBULA web frontend."""
import json
from pathlib import Path
import re
from urllib.parse import quote


MIME = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
}
PDFJS_MIME = {'.wasm': 'application/wasm', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream',
              '.bcmap': 'application/octet-stream', '.icc': 'application/octet-stream'}
FRONTEND_PREFIX = '/phase11/'
MAX_ASSET_BYTES = 12 * 1024 * 1024


class FrontendSnapshot:
    def __init__(self, folder: Path):
        root = folder.resolve(strict=True)
        self.routes = {}
        for file in sorted(root.rglob('*')):
            name = file.relative_to(root).as_posix()
            mime = MIME.get(file.suffix.lower())
            if name.startswith('vendor/pdfjs-6.5.438/'):
                mime = mime or PDFJS_MIME.get(file.suffix.lower())
            if not mime or not file.is_file() or file.resolve() != file:
                continue
            if any(part.startswith('.') for part in file.relative_to(root).parts) or file.stat().st_size > MAX_ASSET_BYTES:
                continue
            # This directory is served only by the native authenticated route.
            if (file.relative_to(root).parts[0] == 'agent-control'
                    or file.relative_to(root).as_posix().startswith('admin/permissions/')):
                continue
            relative = quote(file.relative_to(root).as_posix(), safe='/')
            route = FRONTEND_PREFIX + relative
            entry = (file, mime)
            self.routes[route] = entry
            if file.name == 'index.html':
                self.routes[route.removesuffix('index.html')] = entry
        if not {FRONTEND_PREFIX, FRONTEND_PREFIX + 'study/', FRONTEND_PREFIX + 'asset-manifest.json'} <= self.routes.keys():
            raise ValueError('请选择包含首页、研途页面和资源清单的前端目录')
        self.routes[FRONTEND_PREFIX.rstrip('/')] = self.routes[FRONTEND_PREFIX]
        version=json.loads((root/'asset-manifest.json').read_text(encoding='utf-8')).get('version','')
        self.version=version if isinstance(version,str) and re.fullmatch(r'[0-9a-f]{16}',version) else ''

    def asset(self, path):
        return self.routes.get(path)

    def versioned_asset(self, file, query):
        return bool(self.version and query==f'v={self.version}' and
                    file.suffix.lower() in {'.css','.js','.mjs','.svg','.png','.jpg','.webp'})
