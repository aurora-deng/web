"""Package a downloaded resume PDF and render its pages with local Poppler."""

import argparse
from pathlib import Path
import re
import subprocess


MAX_PDF_BYTES = 16 * 1024 * 1024
MAX_PAGES = 10
MAX_PNG_BYTES = 12 * 1024 * 1024
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'


def poppler(arguments, pdf):
    try:
        result = subprocess.run(arguments, input=pdf, capture_output=True, check=True, timeout=15)
    except FileNotFoundError as error:
        raise ValueError(f'找不到已安装的 Poppler 命令 {arguments[0]}') from error
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise ValueError('PDF 处理失败，请核对文件是否可打开且没有密码') from error
    return result.stdout


def export_resume(source, output):
    if source.is_symlink() or not source.is_file() or source.suffix.lower() != '.pdf':
        raise ValueError('请选择下载到本地的 PDF 文件')
    if output.exists() or output.is_symlink() or not output.parent.is_dir():
        raise ValueError('请选择现有目录下一个全新的输出目录')
    with source.open('rb') as stream:
        pdf = stream.read(MAX_PDF_BYTES + 1)
    if not pdf.startswith(b'%PDF-') or len(pdf) > MAX_PDF_BYTES:
        raise ValueError('简历需为可读取的 PDF，大小上限为 16 MiB')

    metadata = poppler(['pdfinfo', '-'], pdf)
    pages = re.search(rb'^Pages:\s*([0-9]+)\s*$', metadata, re.MULTILINE)
    if not pages or not 1 <= int(pages.group(1)) <= MAX_PAGES:
        raise ValueError('简历 PDF 需包含 1 至 10 页')
    rendered = []
    for page in range(1, int(pages.group(1)) + 1):
        png = poppler(['pdftoppm', '-png', '-singlefile', '-scale-to', '1800',
                       '-f', str(page), '-l', str(page), '-'], pdf)
        if not png.startswith(PNG_SIGNATURE) or len(png) > MAX_PNG_BYTES:
            raise ValueError(f'第 {page} 页未生成有效 PNG')
        rendered.append(png)

    output.mkdir()
    (output / 'resume.pdf').write_bytes(pdf)
    for page, data in enumerate(rendered, 1):
        (output / f'resume-{page:02d}.png').write_bytes(data)
    return len(rendered)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        count = export_resume(args.pdf, args.output)
    except (OSError, ValueError) as error:
        parser.exit(1, f'{error}\n')
    print(f'已保存原 PDF 和 {count} 张 PNG')


if __name__ == '__main__':
    main()
