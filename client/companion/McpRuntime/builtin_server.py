'''NEBULA's stdio server for the built-in tools.'''
from __future__ import annotations

import base64
from contextlib import redirect_stdout
from importlib.machinery import PathFinder
import importlib.util
import json
import math
from pathlib import Path
import re
import subprocess
import sys


VERSIONS={'2025-11-25','2025-06-18','2025-03-26'}
MAX_FRAME=65536
MAX_JSON_DEPTH=32
MAX_JSON_NODES=8192
WINDOWS_DOCUMENT_REASON='本机资料库工具仅支持 Windows 桌面，当前运行环境不可用。'


def decode_request(raw):
    def constant(_):
        raise ValueError('Non-finite JSON value')
    def unique(values):
        result={}
        for key,value in values:
            if key in result:
                raise ValueError('Duplicate JSON member')
            result[key]=value
        return result
    value=json.loads(raw.decode('utf-8'),object_pairs_hook=unique,parse_constant=constant)
    pending=[(value,0)]
    remaining=MAX_JSON_NODES
    while pending:
        item,depth=pending.pop()
        remaining-=1
        if depth>MAX_JSON_DEPTH or remaining<0:
            raise ValueError('JSON structure limit')
        if isinstance(item,dict):
            for key,child in item.items():
                key.encode('utf-8')
                pending.append((child,depth+1))
        elif isinstance(item,list):
            pending.extend((child,depth+1) for child in item)
        elif isinstance(item,str):
            item.encode('utf-8')
        elif isinstance(item,float) and not math.isfinite(item):
            raise ValueError('Non-finite JSON value')
    return value


def request_id(value):
    return (type(value) is int and abs(value)<=2**53-1) or (type(value) is str and len(value)<=256)
POLYNOMIAL={
    'name':'polynomial','title':'MATLAB 多项式求根与绘图',
    'description':'使用本机 MATLAB Engine 计算实系数多项式的根与取样点，可返回 PNG 和同参数 .m 文件。',
    'inputSchema': {
        'type':'object','additionalProperties':False,'required':['coefficients'],
        'properties': {
            'coefficients':{'type':'array','minItems':2,'maxItems':8,'items':{'type':'number','minimum':-1000000,'maximum':1000000}},
            'x_min':{'type':'number','default':-5},
            'x_max':{'type':'number','default':5},
            'samples':{'type':'integer','minimum':2,'maximum':501,'default':101},
            'plot':{'type':'boolean','default':True},
        },
    },
}


def sibling_module(name):
    spec=importlib.util.spec_from_file_location('nebula_'+name,Path(__file__).with_name(name+'.py'))
    module=importlib.util.module_from_spec(spec)
    sys.modules[spec.name]=module
    spec.loader.exec_module(module)
    return module


def matlab_engine_available() -> bool:
    # Looking up a dotted name with util.find_spec can import its parent package.
    # Locate the Engine on the parent package's search path without loading either.
    try:
        package = importlib.util.find_spec('matlab')
        locations = package.submodule_search_locations if package is not None else None
        engine = PathFinder.find_spec('engine', locations) if locations else None
        return engine is not None and engine.loader is not None
    except (ImportError, ValueError, AttributeError, OSError):
        return False


def run_matlab(params):
    arguments=params.get('arguments',{})
    if params.get('name')!='polynomial' or not isinstance(arguments,dict):
        raise ValueError('工具或参数无效。')
    spec=dict(arguments)
    plot=spec.pop('plot',True)
    if type(plot) is not bool:
        raise ValueError('绘图参数需要布尔值。')
    worksheet=sibling_module('worksheet')
    validated=worksheet.validate_worksheet(spec)
    try:
        import matlab
        import matlab.engine
    except ImportError:
        raise ValueError('所配置的 Python 未安装兼容的 MATLAB Engine。') from None
    image=Path.cwd()/'matlab-output.png' if plot else None
    engine=matlab.engine.start_matlab()
    try:
        result=worksheet.calculate(spec,engine,matlab.double,png=image)
    finally:
        engine.quit()
    result['plot']=bool(image)
    result['script']=worksheet.matlab_script(validated)
    content=[{'type':'text','text':f'已求出 {len(result["roots"])} 个根，计算了 {len(result["points"])} 个取样点。'}]
    if image:
        with image.open('rb') as file:
            data=file.read(5*1024*1024+1)
        if len(data)>5*1024*1024:
            raise ValueError('MATLAB 绘图超过本机回执上限。')
        content.append({'type':'image','mimeType':'image/png','data':base64.b64encode(data).decode('ascii')})
    return {'content':content,'structuredContent':result,'isError':False}


PUBLIC_PAGE={
    'name':'collect_public_page','title':'合规单页采集',
    'description':'读取经用户确认的公开单页，核对域名、HTTPS、robots 和访问间隔后返回脱敏文字。',
    'inputSchema': {
        'type':'object','additionalProperties':False,'required':['url','approvedHost','acknowledged'],
        'properties': {
            'url':{'type':'string','maxLength':2048},
            'approvedHost':{'type':'string','maxLength':253},
            'acknowledged':{'type':'boolean','const':True},
            'engine':{'type':'string','enum':['builtin','scrapling'],'default':'builtin'},
        },
    },
}


def run_crawler(params):
    arguments=params.get('arguments')
    if params.get('name')!='collect_public_page' or not isinstance(arguments,dict) or set(arguments)-{'url','approvedHost','acknowledged','engine'}:
        raise ValueError('采集工具参数无效。')
    host=arguments.get('approvedHost')
    if not isinstance(host,str) or not 1<=len(host)<=253:
        raise ValueError('请填写单个明确批准的域名。')
    collector=sibling_module('safe_fetch')
    value=collector.fetch_public_page(arguments.get('url'),{host},acknowledged=arguments.get('acknowledged') is True,
                                     engine=arguments.get('engine','builtin'))
    text='已读取公开页面 '+value['source_url']
    return {'isError':False,'content':[{'type':'text','text':text}],'structuredContent':value}


def definition(name, title, description, properties):
    return {'name': name, 'title': title, 'description': description, 'inputSchema': {
        'type': 'object', 'additionalProperties': False, 'properties': properties, 'required': list(properties),
    }}


DOCUMENTS = [
    definition('list_documents', '列出已登记目录文档', '查看固定本机目录中的文件名和大小，最多返回 80 项。', {}),
    definition('read_document', '读取本机文档', '读取已登记目录里的单个 TXT、Markdown、DOCX 或 XLSX 文档。', {
        'name': {'type': 'string', 'maxLength': 180},
    }),
]
OFFICE = [
    definition('create_docx', '生成 Word 文档', '生成可下载的 DOCX，可用于周报和学习笔记。', {
        'title': {'type': 'string', 'maxLength': 160},
        'paragraphs': {'type': 'array', 'minItems': 1, 'maxItems': 64, 'items': {'type': 'string', 'maxLength': 2000}},
    }),
    definition('create_xlsx', '生成 Excel 工作簿', '从批准的表格内容生成可下载的 XLSX。', {
        'title': {'type': 'string', 'maxLength': 31},
        'rows': {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'type': 'array', 'minItems': 1, 'maxItems': 20}},
    }),
]
BROWSER = [
    definition('inspect_page', '本机页面结构检查', '在隔离浏览器中读取当前客户端页面的标题与可访问结构；不共享日常登录资料。', {
        'path': {'type': 'string', 'maxLength': 200, 'description': '相对根路径，例如 /phase11/。'},
    }),
]


def inspection_origin(value):
    match=re.fullmatch(r'http://localhost:([1-9][0-9]{3,4})',value) if isinstance(value,str) else None
    return bool(match and 1024<=int(match[1])<=65535)


def browser_preconditions():
    # Discovery checks only registered files. It never imports the SDK, starts a
    # browser, reads a profile or attempts to install a missing dependency.
    reason = '页面检查需要可访问的 Node、Playwright 模块和浏览器程序，请核对登记路径。'
    if len(sys.argv)!=6 or not inspection_origin(sys.argv[-1]):
        return False, '当前客户端页面入口未绑定，请从配套桌面客户端启动此工具。'
    paths = sys.argv[2:5]
    if len(paths) != 3:
        return False, reason
    try:
        ready = True
        for value in paths:
            path = Path(value)
            if value.startswith(('\\\\', '//')) or not path.is_absolute():
                ready = False
                break
            if sys.platform == 'win32':
                import ctypes
                drive_type = ctypes.WinDLL('kernel32', use_last_error=True).GetDriveTypeW
                drive_type.argtypes = (ctypes.c_wchar_p,)
                drive_type.restype = ctypes.c_uint
                if drive_type(str(path.anchor)) not in (3, 6):  # Fixed disk or RAM disk.
                    ready = False
                    break
            if not path.is_file():
                ready = False
                break
    except (OSError, ValueError):
        ready = False
    return ready, '' if ready else reason


def run_browser(params):
    arguments = params.get('arguments')
    if params.get('name') != 'inspect_page' or not isinstance(arguments, dict) or set(arguments) != {'path'}:
        raise ValueError('页面验收工具参数无效。')
    pathname = arguments['path']
    pages = r'/phase11/(?:[A-Za-z0-9_-]+/)*(?:[A-Za-z0-9_-]+\.html)?|/(?:chat|study|career|community|search|read|tools|tasks|agent|me|settings/mcp)'
    if not isinstance(pathname, str) or len(pathname) > 200 or not re.fullmatch(pages, pathname):
        raise ValueError('请输入本机页面的相对根路径。')
    ready, reason = browser_preconditions()
    if not ready:
        raise ValueError(reason)
    node, library, browser, origin = sys.argv[2:]
    script = Path(__file__).with_name('browser_inspect.cjs')
    try:
        result = subprocess.run([node, str(script), library, browser, pathname, origin], stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=40, check=True)
    except (OSError, subprocess.SubprocessError):
        raise ValueError('无法完成本机页面验收，请检查登记的浏览器、Playwright 和当前客户端入口。') from None
    result = json.loads(result.stdout)
    return {'isError': False, 'content': [{'type': 'text', 'text': '已读取本机页面标题与可访问结构。'}],
            'structuredContent': result}


def run_documents(params):
    if sys.platform!='win32':
        raise ValueError(WINDOWS_DOCUMENT_REASON)
    library = sibling_module('approved_documents')
    root = library.directory(sys.argv[2])
    arguments = params.get('arguments', {})
    if params['name'] == 'list_documents' and arguments == {}:
        files = library.available_files(root)
        summary = f'已列出 {len(files)} 个本机资料。'
        return {'isError': False, 'content': [{'type': 'text', 'text': summary}], 'structuredContent': {'files': files}}
    if params['name'] != 'read_document' or not isinstance(arguments, dict) or set(arguments) != {'name'}:
        raise ValueError('资料库工具参数无效。')
    name = library.file_name(arguments['name'])
    data = library.read_document(root, name)
    extension = Path(name).suffix.lower()
    if extension in {'.docx', '.xlsx'}:
        office = sibling_module('office_documents')
        message = office.office_text(data, extension)
    else:
        encoding = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
        message = data.decode(encoding)
        if '\0' in message:
            raise ValueError('请选择内容为 UTF-8 或带标记的 UTF-16 文字文件。')
    text = message[:20000]
    return {'isError': False, 'content': [{'type': 'text', 'text': text}],
            'structuredContent': {'name': name, 'truncated': len(message) > len(text)}}


def run_office(params):
    arguments = params.get('arguments')
    name = params.get('name')
    if not isinstance(arguments, dict) or name not in {'create_docx', 'create_xlsx'}:
        raise ValueError('Office 工具参数无效。')
    office = sibling_module('office_documents')
    extension, mime = ('.docx', office.WORD_TYPE) if name == 'create_docx' else ('.xlsx', office.SHEET_TYPE)
    file_name = 'nebula-document' + extension
    data = office.create_document(extension, arguments)
    resource = {'uri': 'artifact://office/' + file_name, 'mimeType': mime, 'blob': base64.b64encode(data).decode('ascii')}
    return {'isError': False, 'content': [{'type': 'text', 'text': 'Office 文件已生成，可以下载。'},
            {'type': 'resource', 'resource': resource}], 'structuredContent': {'name': file_name, 'size': len(data)}}


def respond(identifier,result=None,error=None):
    value={'jsonrpc':'2.0','id':identifier}
    value.update({'result':result} if error is None else {'error':error})
    sys.stdout.buffer.write(json.dumps(value,ensure_ascii=False,allow_nan=False).encode('utf-8')+b'\n')
    sys.stdout.buffer.flush()


def main():
    adapters = {
        'matlab': ([POLYNOMIAL], run_matlab, 2),
        'public-page': ([PUBLIC_PAGE], run_crawler, 2),
        'documents': (DOCUMENTS, run_documents, 3),
        'office': (OFFICE, run_office, 2),
        'browser-inspection': (BROWSER, run_browser, 6),
    }
    if len(sys.argv)<2 or sys.argv[1] not in adapters:
        return
    definitions, run_tool, count = adapters[sys.argv[1]]
    if len(sys.argv)!=count:
        return
    negotiated=False
    initialized=False
    while raw:=sys.stdin.buffer.readline(MAX_FRAME+1):
        if len(raw)>MAX_FRAME or not raw.endswith(b'\n'):
            return
        try:
            request=decode_request(raw)
        except (ValueError,UnicodeError,RecursionError):
            respond(None,error={'code':-32700,'message':'Parse error'})
            continue
        if (not isinstance(request,dict) or request.get('jsonrpc')!='2.0' or
                not isinstance(request.get('method'),str) or not request['method'] or
                ('id' in request and not request_id(request['id']))):
            respond(None,error={'code':-32600,'message':'Invalid request'})
            continue
        method=request.get('method')
        identifier=request.get('id')
        params=request.get('params',{})
        # Notifications never dispatch a request-only method or receive a reply.
        if 'id' not in request:
            if method=='notifications/initialized' and negotiated and isinstance(params,dict):
                initialized=True
            continue
        if not isinstance(params,dict):
            respond(identifier,error={'code':-32602,'message':'Invalid params'})
        elif method=='initialize' and identifier is not None and not negotiated:
            version=params.get('protocolVersion')
            negotiated=True
            respond(identifier,{'protocolVersion':version if isinstance(version,str) and version in VERSIONS else '2025-11-25',
                'capabilities':{'tools':{'listChanged':False}},
                'serverInfo':{'name':'nebula-'+sys.argv[1],'version':'1.0.0'}})
        elif method=='ping' and identifier is not None:
            respond(identifier,{})
        elif not initialized:
            respond(identifier,error={'code':-32002,'message':'Not initialized'})
        elif method=='tools/list':
            advertised=[]
            for item in definitions:
                if item['name'] == 'inspect_page':
                    ready, reason = browser_preconditions()
                elif item['name'] in {'list_documents','read_document'} and sys.platform!='win32':
                    ready, reason = False, WINDOWS_DOCUMENT_REASON
                elif item['name'] == 'polynomial':
                    ready = matlab_engine_available()
                    reason = '' if ready else '未检测到本机 MATLAB Engine 模块'
                else:
                    ready, reason = True, ''
                advertised.append(dict(item,_meta={'nebula':{'available':ready,
                    'unavailableReason':reason}}))
            # Availability checks inspect the configured interpreter's modules only.
            # They neither launch MATLAB nor install a component.
            respond(identifier,{'tools':advertised})
        elif method=='tools/call':
            try:
                with redirect_stdout(sys.stderr):
                    result=run_tool(params)
                respond(identifier,result)
            except ValueError as error:
                respond(identifier,{'isError':True,'content':[{'type':'text','text':str(error)[:150]}]})
            except Exception:
                respond(identifier,{'isError':True,'content':[{'type':'text','text':'本机工具执行失败，请检查运行环境和目标授权。'}]})
        elif identifier is not None:
            respond(identifier,error={'code':-32601,'message':'Method not found'})


if __name__=='__main__':
    main()
