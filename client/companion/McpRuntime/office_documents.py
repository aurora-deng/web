"""Read selected OOXML parts and generate new, self-contained Office files."""
from io import BytesIO
import math
import posixpath
import re
from xml.etree import ElementTree
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile


WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT = 'http://schemas.openxmlformats.org/package/2006/content-types'
WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
MAX_PART = 2 * 1024 * 1024
MAX_TEXT = 20_000
DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'


def qualified(namespace, name):
    return f'{{{namespace}}}{name}'


def xml_part(archive, name):
    part = archive.getinfo(name)
    if part.file_size > MAX_PART or part.flag_bits & 1:
        raise ValueError('Office 文档内容过大或已加密。')
    with archive.open(part) as stream:
        data = stream.read(MAX_PART + 1)
    if len(data) > MAX_PART:
        raise ValueError('Office 文档内容过大。')
    text = data.decode('utf-8-sig')
    if '\0' in text or re.search(r'<!\s*(?:DOCTYPE|ENTITY)\b', text, re.I):
        raise ValueError('Office 文档含不支持的 XML 声明。')
    return ElementTree.fromstring(text)


def office_text(data, extension):
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.namelist()
        if len(entries) > 1024 or len(entries) != len(set(entries)):
            raise ValueError('Office 文档包含过多或重复部件。')
        if extension == '.docx':
            root = xml_part(archive, 'word/document.xml')
            paragraphs = root.iter(qualified(WORD, 'p'))
            lines = [''.join(child.text or '' for child in node.iter(qualified(WORD, 't'))) for node in paragraphs]
            return '\n'.join(line for line in lines if line)
        return workbook_text(archive)


def workbook_text(archive):
    book = xml_part(archive, 'xl/workbook.xml')
    links = xml_part(archive, 'xl/_rels/workbook.xml.rels')
    targets = {link.get('Id'): link.get('Target', '') for link in links
               if link.get('TargetMode', 'Internal') == 'Internal'
               and link.get('Type') == REL + '/worksheet'}
    shared = []
    if 'xl/sharedStrings.xml' in archive.namelist():
        strings = xml_part(archive, 'xl/sharedStrings.xml')
        shared = [''.join(item.text or '' for item in entry.iter(qualified(SHEET, 't'))) for entry in strings]
    lines = []
    remaining = MAX_TEXT
    for sheet in list(book.iter(qualified(SHEET, 'sheet')))[:6]:
        target = targets.get(sheet.get(qualified(REL, 'id')), '')
        if not target:
            continue
        path = posixpath.normpath(target.lstrip('/') if target.startswith('/') else posixpath.join('xl', target))
        if not re.fullmatch(r'xl/worksheets/[^/\\]+\.xml', path):
            raise ValueError('工作簿包含不支持的工作表引用。')
        lines.append('工作表 ' + sheet.get('name', ''))
        rows = xml_part(archive, path).iter(qualified(SHEET, 'row'))
        for row in rows:
            cells = []
            for cell in list(row)[:32]:
                value = cell.findtext(qualified(SHEET, 'v')) or ''
                if cell.get('t') == 's':
                    value = shared[int(value)] if value.isascii() and value.isdigit() and int(value) < len(shared) else ''
                elif cell.get('t') == 'inlineStr':
                    value = ''.join(term.text or '' for term in cell.iter(qualified(SHEET, 't')))
                cells.append(value[:1000])
            line = ' | '.join(cells)
            lines.append(line)
            remaining -= len(line) + 1
            if remaining <= 0:
                return '\n'.join(lines)
    return '\n'.join(lines)


def text(value, maximum):
    if not isinstance(value, str) or len(value) > maximum or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]', value):
        raise ValueError('Office 文字过长或含不可写入的字符。')
    return escape(value)


def word_parts(arguments):
    title = text(arguments.get('title'), 160)
    paragraphs = arguments.get('paragraphs')
    if not title.strip() or not isinstance(paragraphs, list) or not 1 <= len(paragraphs) <= 64:
        raise ValueError('请填写标题和 1 至 64 段正文。')
    head = f'<w:p><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>{title}</w:t></w:r></w:p>'
    body = []
    for paragraph in paragraphs:
        lines = text(paragraph, 2000).split('\n')
        runs = '<w:br/>'.join(f'<w:t xml:space="preserve">{line}</w:t>' for line in lines)
        body.append(f'<w:p><w:r>{runs}</w:r></w:p>')
    part = f'<w:document xmlns:w="{WORD}"><w:body>{head}{"".join(body)}<w:sectPr/></w:body></w:document>'
    return 'word/document.xml', WORD_TYPE + '.main+xml', {'word/document.xml': part}


def sheet_parts(arguments):
    rows = arguments.get('rows')
    title = arguments.get('title')
    if not isinstance(title, str) or not title.strip() or re.search(r"[\[\]:*?/\\]", title) or title.startswith("'") or title.endswith("'"):
        raise ValueError('请填写有效的工作表名称。')
    title = text(title, 31).replace('"', '&quot;')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        raise ValueError('请填写 1 至 100 行。')
    entries = []
    for row_index, row in enumerate(rows, 1):
        if not isinstance(row, list) or not 1 <= len(row) <= 20:
            raise ValueError('每行需为含 1 至 20 个单元格的数组。')
        cells = []
        for column, value in enumerate(row):
            reference = chr(ord('A') + column) + str(row_index)
            if value is None:
                continue
            if type(value) is int or type(value) is float:
                if abs(value) > 1e15 or not math.isfinite(value):
                    raise ValueError('单元格数字超出范围。')
                cells.append(f'<c r="{reference}"><v>{value}</v></c>')
            elif type(value) is bool:
                cells.append(f'<c r="{reference}" t="b"><v>{int(value)}</v></c>')
            else:
                cells.append(f'<c r="{reference}" t="inlineStr"><is><t xml:space="preserve">{text(value, 1000)}</t></is></c>')
        entries.append(f'<row r="{row_index}">{"".join(cells)}</row>')
    index = f'<workbook xmlns="{SHEET}" xmlns:r="{REL}"><sheets><sheet name="{title}" sheetId="1" r:id="rId1"/></sheets></workbook>'
    link = relationships('worksheets/sheet1.xml', 'worksheet')
    sheet = f'<worksheet xmlns="{SHEET}"><sheetData>{"".join(entries)}</sheetData></worksheet>'
    return 'xl/workbook.xml', SHEET_TYPE + '.main+xml', {
        'xl/workbook.xml': index,
        'xl/_rels/workbook.xml.rels': link,
        'xl/worksheets/sheet1.xml': sheet,
    }


def relationships(target, kind):
    return f'<Relationships xmlns="{PACKAGE_REL}"><Relationship Id="rId1" Type="{REL}/{kind}" Target="{target}"/></Relationships>'


def create_document(extension, arguments):
    writer, expected = (word_parts, {'title', 'paragraphs'}) if extension == '.docx' else (sheet_parts, {'title', 'rows'})
    if set(arguments) != expected:
        raise ValueError('Office 生成参数不符合工具定义。')
    main, kind, parts = writer(arguments)
    overrides = f'<Override PartName="/{main}" ContentType="{kind}"/>'
    if extension == '.xlsx':
        overrides += '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    parts['[Content_Types].xml'] = (f'<Types xmlns="{CONTENT}"><Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>' + overrides + '</Types>')
    parts['_rels/.rels'] = relationships(main, 'officeDocument')
    output = BytesIO()
    with ZipFile(output, 'w', compression=ZIP_DEFLATED) as archive:
        for name, part in parts.items():
            archive.writestr(name, DECLARATION + part)
    return output.getvalue()
