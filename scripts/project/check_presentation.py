"""Enforce one semantic UI palette, without changing files or installing tools.

WebGL material colours belong to the artwork and are deliberately outside this
CSS/HTML rule. Meta theme-color is browser chrome, not a component palette.
"""
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parents[2]
FRONT=ROOT/'frontend/phase11'


def luminance(color):
    def linear(channel):
        value = int(channel, 16) / 255
        return value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4

    return sum(weight * linear(color[index:index + 2])
               for index, weight in zip((0, 2, 4), (.2126, .7152, .0722)))


def check_palette(tokens):
    dark, light = tokens.split(':root[data-theme=light]', 1)
    literals = re.compile(r'(--[\w-]+):\s*#([0-9A-Fa-f]{6});')
    base = dict(literals.findall(dark))
    for theme, colors in (('dark', base), ('light', {**base, **dict(literals.findall(light))})):
        for foreground, background, minimum in (
            ('--text', '--bg', 7), ('--text', '--surface', 7),
            ('--text-muted', '--surface-2', 4.5), ('--text-faint', '--surface-2', 4.5),
            ('--on-accent', '--accent-solid', 4.5), ('--accent', '--surface-2', 4.5),
            ('--control-border', '--surface-2', 3),
        ):
            low, high = sorted((luminance(colors[foreground]), luminance(colors[background])))
            ratio = (high + .05) / (low + .05)
            assert ratio >= minimum, f'{theme} {foreground} on {background}: {ratio:.2f} < {minimum}'

def check(text, path):
    text=re.sub(r'/\*[\s\S]*?\*/','',text)
    assert not re.search(r'#[\da-fA-F]{3,8}\b|\brgba?\(\s*[\d.]|\bhsla?\(\s*[\d.]',text),f'Component owns a literal palette: {path}'
    assert not re.search(r'(?<![\w-])(?:white|black|red|blue|green)(?![\w-])',text),f'Named component colour: {path}'
    for name,value in re.findall(r'(--[\w-]+)\s*:\s*([^;{}]+)',text):
        assert not re.search(r'var\(\s*'+re.escape(name)+r'\s*[,)]',value),f'Self-referencing colour variable: {path}: {name}'

def main():
    check_palette((FRONT/'shared/DesignSystem/tokens.css').read_text(encoding='utf-8'))
    count=0
    for p in FRONT.rglob('*.css'):
        if 'vendor' in p.parts or p.name=='tokens.css':continue
        check(p.read_text(encoding='utf-8'),p.relative_to(ROOT));count+=1
    for p in FRONT.rglob('*.html'):
        for style in re.findall(r'<style[^>]*>([\s\S]*?)</style>',p.read_text(encoding='utf-8')):check(style,p.relative_to(ROOT))
    print(f'PASS {count} component stylesheets, HTML style blocks and dark/light contrast requirements')

if __name__=='__main__':main()
