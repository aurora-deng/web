"""Version the complete native-module graph, including dynamically loaded styles.

One release digest propagates dependency changes to every entrypoint. Vendor bytes
stay untouched. --check is non-mutating; normal mode updates references/manifest.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parents[2];FRONT=ROOT/'frontend/phase11'
# Literal native module/CSS/HTML/PNG references only, never APIs or external URLs.
# Hash-named JPEG artwork keeps its own generator-managed content version.
REF=re.compile(r'''(?P<quote>["'])(?P<url>(?:/phase11/|\./|\.\./)[^"'<>\s]*?\.(?:js|css|html|png|svg))(?:\?v=[^"'<>\s]*)?(?P=quote)''')

def image_bytes(path):
    if path.suffix.lower() == '.svg':
        return path.read_text(encoding='utf-8').encode('utf-8')
    return path.read_bytes()


def check_reviewed_manifest(manifest, record):
    digest = hashlib.sha256((json.dumps(manifest, indent=2) + '\n').encode('utf-8')).hexdigest()
    if (record.get('schema') != 'reviewed-frontend-asset-evolution-v1'
            or record.get('path') != 'frontend/phase11/asset-manifest.json'
            or record.get('implementationSha256') != digest
            or record.get('version') != manifest['version']
            or record.get('nativeFiles') != manifest['nativeFiles']):
        raise SystemExit('Frontend evolution evidence is stale; review the new release digest without replacing historical migration evidence')


def main():
    p=argparse.ArgumentParser();p.add_argument('--check',action='store_true');a=p.parse_args()
    files=[p for p in FRONT.rglob('*') if p.suffix in ('.html','.js','.css') and 'vendor' not in p.relative_to(FRONT).parts]
    # Match the existing release's component order on both case-sensitive
    # and case-insensitive filesystems. Preserve spelling in the actual hash.
    def asset_order(path):
        parts = path.relative_to(FRONT).parts
        return tuple(part.lower() for part in parts), parts
    files.sort(key=asset_order)
    texts={p:REF.sub(lambda m:m['quote']+m['url']+m['quote'],p.read_text(encoding='utf-8')) for p in files}
    # Ignore the generated version in its own hash; fixed point after a single run.
    payload='\n'.join(p.relative_to(FRONT).as_posix()+':'+hashlib.sha256(s.encode()).hexdigest() for p,s in texts.items())
    # Version images too. SVG shares the text modules' newline normalization.
    images=sorted((p for p in FRONT.rglob('*') if p.suffix.lower() in ('.png','.jpg','.jpeg','.svg') and 'vendor' not in p.relative_to(FRONT).parts),key=asset_order)
    if images:
        payload+='\n'+'\n'.join(p.relative_to(FRONT).as_posix()+':'+hashlib.sha256(image_bytes(p)).hexdigest() for p in images)
    pdfjs=FRONT/'vendor/pdfjs-6.5.438/SOURCE.json'
    vendor='three-r186 (unchanged)'
    if pdfjs.is_file():
        inventory=pdfjs.read_text(encoding='utf-8').encode('utf-8')
        payload+='\n'+pdfjs.relative_to(FRONT).as_posix()+':'+hashlib.sha256(inventory).hexdigest()
        vendor='three-r186, pdfjs-6.5.438'
    version=hashlib.sha256(payload.encode()).hexdigest()[:16];changed=[]
    for path,content in texts.items():
        rendered=REF.sub(lambda m:m['quote']+m['url']+'?v='+version+m['quote'],content)
        if rendered!=path.read_text(encoding='utf-8'):
            changed.append(path.relative_to(ROOT).as_posix())
            if not a.check:path.write_text(rendered,encoding='utf-8')
    manifest={'version':version,'nativeFiles':len(files),'vendor':vendor,'includesDynamicReferences':True,'binaryImages':len(images)}
    output=FRONT/'asset-manifest.json'
    if not a.check:output.write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
    if a.check and (changed or not output.exists() or json.loads(output.read_text())!=manifest):raise SystemExit('Stale frontend release references; run scripts/project/frontend_release.py')
    evolution = ROOT / 'docs/function3/frontend-n1-desktop-evolution.json'
    if a.check and evolution.is_file():
        check_reviewed_manifest(manifest, json.loads(evolution.read_text(encoding='utf-8')))
    print(json.dumps({**manifest,'updatedFiles':len(changed)}))
if __name__=='__main__':main()
