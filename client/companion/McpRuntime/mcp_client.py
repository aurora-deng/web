'''MCP transport for Companion. Only Companion launches this file with a reviewed server record.'''
from __future__ import annotations

import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import queue
import re
import ssl
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit, urljoin


VERSIONS = ('2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05')
MAX_REPLY = 8 * 1024 * 1024
MAX_RESULT = 1024 * 1024
MAX_TOOLS = 128
TIMEOUT = 30
RECOVERABLE_STREAM_ERRORS = (
    ConnectionError, TimeoutError, ssl.SSLEOFError, http.client.IncompleteRead,
)


class McpError(Exception):
    pass


class LegacyTransportRequired(McpError):
    pass


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')


def decode_message(raw):
    def constant(_):
        raise ValueError('Non-finite JSON value')
    def unique(values):
        result={}
        for key,value in values:
            if key in result:raise ValueError('Duplicate JSON member')
            result[key]=value
        return result
    try:
        encoded=raw.encode('utf-8') if isinstance(raw,str) else raw
        if not isinstance(encoded,bytes) or len(encoded)>MAX_REPLY:
            raise ValueError('JSON size limit')
        value=json.loads(encoded.decode('utf-8'),object_pairs_hook=unique,parse_constant=constant)
        pending=[(value,0)];remaining=131072
        while pending:
            item,depth=pending.pop();remaining-=1
            if depth>64 or remaining<0:raise ValueError('JSON structure limit')
            if isinstance(item,dict):
                for key,child in item.items():
                    key.encode('utf-8');pending.append((child,depth+1))
            elif isinstance(item,list):pending.extend((child,depth+1) for child in item)
            elif isinstance(item,str):item.encode('utf-8')
            elif isinstance(item,float) and not math.isfinite(item):raise ValueError('Non-finite JSON value')
        return value
    except (ValueError,TypeError,UnicodeError,RecursionError):
        raise McpError('MCP JSON 消息无效或超出结构限制。') from None


def bounded_result(value):
    """Keep a valid MCP result instead of returning a broken JSON prefix."""
    size=len(encode({'result':value}))
    if size<=MAX_RESULT:
        return value
    result={'content':[], 'isError':value.get('isError') is True,
        '_meta':{'nebula':{'truncated':True,'originalBytes':size}}}
    chunks=value.get('content',[])
    for item in chunks[:128] if isinstance(chunks,list) else []:
        if not isinstance(item,dict) or item.get('type')!='text' or not isinstance(item.get('text'),str):
            continue
        text=item['text'];low,high=0,len(text)
        result['content'].append({'type':'text','text':''})
        while low<high:
            middle=(low+high+1)//2
            result['content'][-1]['text']=text[:middle]
            if len(encode({'result':result}))<=MAX_RESULT:low=middle
            else:high=middle-1
        result['content'][-1]['text']=text[:low]
        if low<len(text):break
    if not result['content']:
        result['content']=[{'type':'text','text':'工具已返回结果，内容超过回执上限，结构化或二进制部分已省略。'}]
    # Reserve metadata even when several empty text chunks would exceed the cap.
    while len(encode({'result':result}))>MAX_RESULT and result['content']:
        result['content'].pop()
    return result


def response(message, request_id):
    if not isinstance(message, dict) or message.get('jsonrpc') != '2.0':
        raise McpError('MCP 服务返回了格式无效的消息。')
    if 'method' in message:
        # Keep server requests out of roots, sampling and the browser UI.
        return None
    if type(message.get('id')) is not int or message['id'] != request_id:
        return None
    if 'error' in message:
        code = message['error'].get('code') if isinstance(message['error'], dict) else None
        raise McpError(f'MCP 服务拒绝了请求（{code if type(code) is int else "未知错误"}）。')
    if not isinstance(message.get('result'), dict):
        raise McpError('MCP 服务未返回结构化结果。')
    return message['result']


class Stdio:
    def __init__(self, server):
        executable = Path(server['program'])
        if not executable.is_absolute() or executable.suffix.lower() != '.exe' or not executable.is_file():
            raise McpError('审核登记的 MCP 程序不可用。')
        environment = {key: os.environ[key] for key in ('SystemRoot','WINDIR','PATH','PATHEXT') if key in os.environ}
        environment.update(TEMP=os.getcwd(), TMP=os.getcwd(), PYTHONUTF8='1')
        self.process = subprocess.Popen(
            [str(executable), *server.get('args', [])], env=environment,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        self.lines = queue.Queue(maxsize=8)
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        try:
            while True:
                line = self.process.stdout.readline(MAX_REPLY + 1)
                self.lines.put(line)
                if not line or len(line) > MAX_REPLY:
                    return
        except (OSError, ValueError):
            self.lines.put(b'')

    def transfer(self, message):
        try:
            self.process.stdin.write(encode(message) + b'\n')
            self.process.stdin.flush()
        except (BrokenPipeError, OSError):
            raise McpError('本机 MCP 服务已退出。') from None
        if 'id' not in message:
            return None
        deadline=time.monotonic()+TIMEOUT
        for _ in range(64):
            remaining=deadline-time.monotonic()
            if remaining<=0:
                raise McpError('等待本机 MCP 服务超时。')
            try:
                line = self.lines.get(timeout=remaining)
            except queue.Empty:
                raise McpError('等待本机 MCP 服务超时。') from None
            if not line or len(line) > MAX_REPLY:
                raise McpError('MCP 通道中断或消息过大。')
            value = decode_message(line)
            if isinstance(value, dict) and 'method' in value and 'id' in value:
                self.process.stdin.write(encode({'jsonrpc':'2.0','id':value['id'],
                    'error':{'code':-32601,'message':'Client capability unavailable'}})+b'\n')
                self.process.stdin.flush()
                continue
            result = response(value,message['id'])
            if result is not None:
                return result
        raise McpError('MCP 服务发送了过多无关消息。')

    def close(self):
        try:
            self.process.stdin.close()
        except OSError:
            pass
        try:
            self.process.wait(timeout=0.25)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            try:
                self.process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.process.kill()
        self.process.stdout.close()


class EventStream:
    def __init__(self):
        self.cursor = ''
        self.retry_seconds = 0.75
        self.remaining = MAX_REPLY
        self.deadline = time.monotonic() + TIMEOUT

    def read(self, source, request_id):
        event_id = self.cursor
        data = []
        while time.monotonic() < self.deadline:
            line = source.readline(self.remaining + 1)
            if not line:
                return None
            self.remaining -= len(line)
            if self.remaining < 0:
                raise McpError('远程 MCP 的流式结果过大。')
            # A broken connection can leave half an event at EOF.
            if not line.endswith((b'\r', b'\n')):
                return None
            line = line.rstrip(b'\r\n')
            if not line:
                payload = b'\n'.join(data)
                data.clear()
                if payload.strip():
                    result = response(decode_message(payload), request_id)
                    if result is not None:
                        return result
                self.cursor = event_id
                continue
            field, _, value = line.partition(b':')
            value = value.removeprefix(b' ')
            if field == b'data':
                data.append(value)
            elif field == b'id' and re.fullmatch(rb'[!-~]{0,512}', value):
                event_id = value.decode('ascii')
            elif field == b'retry' and len(value) <= 10 and value.isdigit():
                self.retry_seconds = int(value) / 1000
        return None

    def pause_for_resume(self):
        delay = max(0.25, self.retry_seconds)
        if not self.cursor or time.monotonic() + delay >= self.deadline:
            return False
        time.sleep(delay)
        return True


class Https:
    def __init__(self, server):
        parsed = urlsplit(server['url'])
        if (parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password
                or parsed.query or parsed.fragment or not parsed.path.startswith('/')):
            raise McpError('远程 MCP 只接受已登记的 HTTPS 端点。')
        self.host = parsed.hostname
        self.port = parsed.port or 443
        self.path = parsed.path
        self.session = None
        self.version = None
        self.tls = ssl.create_default_context()

    def _headers(self):
        headers={'Accept':'application/json, text/event-stream'}
        if self.session:
            headers['Mcp-Session-Id']=self.session
        if self.version:
            headers['MCP-Protocol-Version']=self.version
        return headers

    def _connect(self, timeout=10):
        return http.client.HTTPSConnection(self.host,self.port,timeout=timeout,context=self.tls)

    def _check_response(self, result):
        if result.status in (401,403):
            raise McpError('远程 MCP 拒绝访问，请核对已登记端点的授权。')
        if result.status == 404 and self.session:
            self.session = None
            raise McpError('远程 MCP 会话已失效，原请求状态待核对。')
        if not 200 <= result.status < 300:
            raise McpError(f'远程 MCP 拒绝请求（HTTP {result.status}）。')
        session = result.getheader('Mcp-Session-Id')
        if session:
            if not re.fullmatch(r'[!-~]{1,512}',session) or (self.session and session != self.session):
                raise McpError('远程 MCP 返回了无效会话编号。')
            self.session = session

    @staticmethod
    def _content_type(result):
        return result.getheader('Content-Type','').split(';',1)[0].strip().lower()

    def _resume(self, stream, request_id):
        for _ in range(3):
            if not stream.pause_for_resume():
                break
            timeout = min(10, max(0.1, stream.deadline - time.monotonic()))
            conn = self._connect(timeout)
            try:
                headers = {**self._headers(), 'Accept':'text/event-stream', 'Last-Event-ID':stream.cursor}
                conn.request('GET', self.path, headers=headers)
                result = conn.getresponse()
                self._check_response(result)
                if self._content_type(result) != 'text/event-stream':
                    raise McpError('远程 MCP 未提供原结果流的续接响应。')
                value = stream.read(result, request_id)
                if value is not None:
                    return value
            except RECOVERABLE_STREAM_ERRORS:
                continue
            finally:
                conn.close()
        raise McpError('远程 MCP 结果流中断，未取得对应回执。')

    def transfer(self, message):
        stream = None
        conn = self._connect()
        try:
            conn.request('POST',self.path,body=encode(message),headers={**self._headers(),'Content-Type':'application/json'})
            res = conn.getresponse()
            if message.get('method')=='initialize' and not self.session and res.status in (400,404,405):
                raise LegacyTransportRequired('服务需要旧 SSE 握手。')
            self._check_response(res)
            if getattr(conn,'sock',None):conn.sock.settimeout(TIMEOUT)
            if 'id' not in message:
                return None
            content_type = self._content_type(res)
            if content_type=='application/json':
                data=res.read(MAX_REPLY+1)
                if len(data)>MAX_REPLY:
                    raise McpError('远程 MCP 返回的数据过大。')
                result=response(decode_message(data),message['id'])
                if result is not None:
                    return result
            elif content_type=='text/event-stream':
                stream = EventStream()
                try:
                    result = stream.read(res, message['id'])
                except RECOVERABLE_STREAM_ERRORS:
                    result = None
                if result is not None:
                    return result
        finally:
            conn.close()
        if stream is not None:
            return self._resume(stream, message['id'])
        raise McpError('远程 MCP 连接结束，尚未收到对应回执。')

    def close(self):
        if not self.session:
            return
        conn = self._connect()
        try:
            conn.request('DELETE', self.path, headers=self._headers())
            conn.getresponse()
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()


class LegacyHttps(Https):
    """Deprecated HTTP+SSE, restricted to the registered HTTPS origin."""
    def __init__(self,server):
        super().__init__(server)
        self.messages=queue.Queue(maxsize=8);self.stopped=threading.Event()
        self.connection=self._connect()
        try:
            self.connection.request('GET',self.path,headers={'Accept':'text/event-stream'})
            self.stream=self.connection.getresponse();self._check_response(self.stream)
            if getattr(self.connection,'sock',None):self.connection.sock.settimeout(TIMEOUT)
            if self._content_type(self.stream)!='text/event-stream':
                raise McpError('旧 MCP 服务未返回 SSE 通道。')
            self.events=self._events()
            for kind,data in self.events:
                if kind!='endpoint':continue
                endpoint=urlsplit(urljoin(server['url'],data))
                if endpoint.scheme!='https' or endpoint.hostname!=self.host or (endpoint.port or 443)!=self.port or endpoint.username or endpoint.password or endpoint.fragment:
                    raise McpError('旧 MCP 消息端点超出了已登记服务。')
                if not endpoint.path.startswith('/') or any(c in endpoint.path+endpoint.query for c in '\r\n\\') or len(data)>2048:
                    raise McpError('旧 MCP 消息端点格式无效。')
                self.post_path=endpoint.path+('?' + endpoint.query if endpoint.query else '')
                break
            else:raise McpError('旧 MCP 服务没有公布消息端点。')
            self.reader=threading.Thread(target=self._read,daemon=True);self.reader.start()
        except BaseException:
            self.connection.close();raise

    def _events(self):
        kind='message';data=[];size=0;remaining=MAX_REPLY*2
        while not self.stopped.is_set():
            line=self.stream.readline(MAX_REPLY+1)
            if not line:raise McpError('旧 MCP SSE 通道已断开，原请求状态待核对。')
            size+=len(line);remaining-=len(line)
            if size>MAX_REPLY or remaining<0:raise McpError('旧 MCP SSE 数据超过上限。')
            text=line.decode('utf-8').rstrip('\r\n')
            if not text:
                if data:yield kind,'\n'.join(data)
                kind='message';data=[];size=0;continue
            if text.startswith(':'):continue
            field,_,value=text.partition(':');value=value[1:] if value.startswith(' ') else value
            if field=='event':kind=value
            elif field=='data':data.append(value)

    def _read(self):
        try:
            for kind,data in self.events:
                if kind=='message':
                    message=decode_message(data)
                    while not self.stopped.is_set():
                        try:self.messages.put(message,timeout=.1);break
                        except queue.Full:continue
        except (McpError,OSError,ValueError,http.client.HTTPException):
            try:self.messages.put_nowait(None)
            except queue.Full:pass

    def _post(self,message):
        connection=self._connect()
        try:
            connection.request('POST',self.post_path,body=encode(message),headers={'Content-Type':'application/json','Accept':'application/json, text/event-stream'})
            result=connection.getresponse();self._check_response(result)
            if result.status not in (200,202,204):raise McpError('旧 MCP 消息未被接收。')
        finally:connection.close()

    def transfer(self,message):
        self._post(message)
        if 'id' not in message:return None
        deadline=time.monotonic()+TIMEOUT
        while time.monotonic()<deadline:
            try:value=self.messages.get(timeout=max(.01,deadline-time.monotonic()))
            except queue.Empty:raise McpError('等待旧 MCP 回执超时。') from None
            if value is None:raise McpError('旧 MCP SSE 中断，原请求状态待核对。')
            if isinstance(value,dict) and 'method' in value and 'id' in value:
                self._post({'jsonrpc':'2.0','id':value['id'],'error':{'code':-32601,'message':'Client capability unavailable'}})
                continue
            found=response(value,message['id'])
            if found is not None:return found
        raise McpError('等待旧 MCP 回执超时。')

    def close(self):
        self.stopped.set();self.connection.close()
        if hasattr(self,'reader'):self.reader.join(timeout=.3)


class NegotiatingHttps(Https):
    def __init__(self,server):
        super().__init__(server);self.server=server;self.legacy=None
    def transfer(self,message):
        if self.legacy:return self.legacy.transfer(message)
        try:return super().transfer(message)
        except LegacyTransportRequired:
            # Only initialization may fall back. A tools/call is never replayed.
            if message.get('method')!='initialize':raise
            self.legacy=LegacyHttps(self.server)
            return self.legacy.transfer(message)
    def close(self):
        if self.legacy:self.legacy.close()
        else:super().close()


def rpc(wire, request_id, method, params):
    return wire.transfer({'jsonrpc':'2.0','id':request_id,'method':method,'params':params})


def tools(wire, authorized):
    cursor=None
    verified={}
    count=0
    visited=set()
    request_id=2
    while True:
        page=rpc(wire,request_id,'tools/list',{'cursor':cursor} if cursor else {})
        request_id+=1
        items=page.get('tools')
        if not isinstance(items,list):
            raise McpError('MCP 工具目录格式无效。')
        count+=len(items)
        if count>MAX_TOOLS:
            raise McpError('MCP 工具目录超过本机读取上限。')
        for tool in items:
            if not isinstance(tool,dict) or not isinstance(tool.get('name'),str):
                raise McpError('MCP 工具清单项格式无效。')
            name=tool['name']
            if name in authorized:
                schema=tool.get('inputSchema')
                if name in verified or not isinstance(schema,dict) or schema.get('type')!='object':
                    raise McpError('登记的工具返回了重复名称或不支持的参数结构。')
                definition=json.dumps(schema,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf-8')
                if len(definition)>16384:
                    raise McpError('MCP 参数说明过大。')
                label=tool.get('title')
                description=tool.get('description')
                verified[name]={'name':name,'title':label[:100] if isinstance(label,str) else name,
                    'description':description[:800] if isinstance(description,str) else '',
                    'inputSchema':schema,'schemaDigest':hashlib.sha256(definition).hexdigest(),
                    'effect':authorized[name]}
                metadata=tool.get('_meta',{}).get('nebula',{}) if isinstance(tool.get('_meta'),dict) else {}
                if isinstance(metadata,dict) and metadata.get('available') is False:
                    reason=metadata.get('unavailableReason')
                    verified[name].update(available=False,unavailableReason=reason[:160] if isinstance(reason,str) else '工具依赖未就绪。')
        cursor=page.get('nextCursor')
        if cursor is None:
            return verified,request_id
        if not isinstance(cursor,str) or not 1<=len(cursor)<=512 or cursor in visited or len(visited)>=7:
            raise McpError('MCP 分页游标不合法。')
        visited.add(cursor)


def operate(request):
    global TIMEOUT
    duration=request.get('timeoutSeconds',30)
    if type(duration) is not int or duration not in (30,120):
        raise McpError('MCP 超时设置无效。')
    TIMEOUT=duration
    server=request['server']
    registered={item['name']:item['effect'] for item in server['tools']}
    wire=Stdio(server) if server['transport']=='stdio' else NegotiatingHttps(server)
    try:
        started=rpc(wire,1,'initialize',{'protocolVersion':VERSIONS[0],'capabilities':{},
            'clientInfo':{'name':'NEBULA Companion','version':'2.6.1'}})
        version=started.get('protocolVersion')
        if version not in VERSIONS or not isinstance(started.get('capabilities',{}).get('tools'),dict):
            raise McpError('MCP 服务未协商到兼容的工具协议。')
        if isinstance(wire,Https):
            wire.version=version
        wire.transfer({'jsonrpc':'2.0','method':'notifications/initialized'})
        catalog,next_id=tools(wire,registered)
        if request['operation']=='discover':
            return {'protocolVersion':version,'tools':list(catalog.values())}
        target=catalog.get(request['tool'])
        if target is None or target['schemaDigest']!=request['schemaDigest']:
            raise McpError('MCP 工具或参数定义已变更，请刷新目录后重新确认。')
        if target.get('available') is False:
            raise McpError(target['unavailableReason'])
        value=rpc(wire,next_id,'tools/call',{'name':target['name'],'arguments':request['arguments']})
        return {'result':bounded_result(value)}
    finally:
        wire.close()


def main():
    source,target=map(Path,sys.argv[1:])
    try:
        if source.stat().st_size>128*1024:
            raise McpError('MCP 请求过大。')
        result=operate(decode_message(source.read_bytes()))
        encoded=encode(result)
        if len(encoded)>MAX_RESULT:
            raise McpError('MCP 回执超过本机存储上限。')
    except McpError as error:
        encoded=encode({'error':str(error)})
    except (OSError, ValueError, KeyError, TypeError, AttributeError, http.client.HTTPException):
        encoded=encode({'error':'无法完成 MCP 请求，请检查已登记服务和网络状态。'})
    with target.open('xb') as output:
        output.write(encoded)


if __name__=='__main__':
    main()
