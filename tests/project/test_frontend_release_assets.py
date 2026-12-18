"""Synthetic frontend release/cache contracts, no browser or network."""
import importlib.util
import hashlib
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('release_asset_contract',ROOT/'scripts/project/frontend_release.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)


class ReleaseAssets(unittest.TestCase):
    def test_release_check_rejects_stale_review_record_before_late_layout_gate(self):
        manifest = {'version': 'reviewed', 'nativeFiles': 3}
        digest = hashlib.sha256((json.dumps(manifest, indent=2) + '\n').encode('utf-8')).hexdigest()
        record = {'schema': 'reviewed-frontend-asset-evolution-v1',
                  'path': 'frontend/phase11/asset-manifest.json',
                  'implementationSha256': digest, 'version': 'reviewed', 'nativeFiles': 3}
        release.check_reviewed_manifest(manifest, record)
        for change in ({'version': 'older'}, {'nativeFiles': 2}, {'implementationSha256': '0' * 64},
                       {'path': 'another.json'}, {'schema': 'unknown'}):
            with self.subTest(change=change), self.assertRaisesRegex(SystemExit, 'evidence is stale'):
                release.check_reviewed_manifest(manifest, {**record, **change})

    def test_svg_and_vendor_inventory_newlines_keep_release_version(self):
        base=ROOT/'build-function3/frontend-release-assets';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as temporary:
            front=Path(temporary)
            (front/'index.html').write_text('<svg><use href="./icons.svg"></use></svg>',encoding='utf-8')
            icon=front/'icons.svg'
            vector=b'<svg xmlns="http://www.w3.org/2000/svg">\n<path d="M0 0"/>\n</svg>\n'
            icon.write_bytes(vector.replace(b'\n',b'\r\n'))
            inventory=front/'vendor/pdfjs-6.5.438/SOURCE.json'
            inventory.parent.mkdir(parents=True)
            manifest=b'{\n  "version": "fixture"\n}\n'
            inventory.write_bytes(manifest.replace(b'\n',b'\r\n'))
            with patch.object(release,'FRONT',front),patch.object(release,'ROOT',front),patch.object(sys,'argv',['release']),patch('builtins.print'):
                release.main()
                icon.write_bytes(vector)
                inventory.write_bytes(manifest)
                with patch.object(sys,'argv',['release','--check']):
                    release.main()
                icon.write_bytes(vector.replace(b'M0 0',b'M1 1'))
                with patch.object(sys,'argv',['release','--check']),self.assertRaises(SystemExit):
                    release.main()

    def test_image_bytes_invalidate_immutable_urls_and_check_is_read_only(self):
        base=ROOT/'build-function3/frontend-release-assets';base.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as temporary:
            front=Path(temporary)
            (front/'index.html').write_text('<img src="/phase11/icon.png"><script src="./app.js"></script>',encoding='utf-8')
            (front/'app.js').write_text("export const img='./icon.png';",encoding='utf-8')
            (front/'icon.png').write_bytes(b'fixture-image-v1')
            with patch.object(release,'FRONT',front),patch.object(release,'ROOT',front),patch.object(sys,'argv',['release']),patch('builtins.print'):
                release.main()
                first=json.loads((front/'asset-manifest.json').read_text())
                self.assertEqual(first['binaryImages'],1)
                self.assertIn('icon.png?v='+first['version'],(front/'app.js').read_text())
                self.assertIn('icon.png?v='+first['version'],(front/'index.html').read_text())
                before={p.name:p.read_bytes() for p in front.iterdir()}
                with patch.object(sys,'argv',['release','--check']):release.main()
                self.assertEqual(before,{p.name:p.read_bytes() for p in front.iterdir()})
                (front/'icon.png').write_bytes(b'fixture-image-v2')
                with patch.object(sys,'argv',['release','--check']):
                    with self.assertRaises(SystemExit):release.main()
                release.main()
                second=json.loads((front/'asset-manifest.json').read_text())
                self.assertNotEqual(first['version'],second['version'])

    def test_avatar_is_bounded_and_retains_rgba_transparency(self):
        content=(ROOT/'frontend/phase11/shared/XiaoYan/XiaoYan.png').read_bytes()
        self.assertLess(len(content),32*1024)
        self.assertEqual(content[:8],b'\x89PNG\r\n\x1a\n')
        width,height,depth,color=struct.unpack('>IIBB',content[16:26])
        self.assertEqual((width,height,depth,color),(140,128,8,6))


if __name__=='__main__':unittest.main()
