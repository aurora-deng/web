"""Conservative single-URL collector; no login, proxy, anti-bot or recursion.

This is a local CLI/library, not a public server-side URL-fetch endpoint. The
caller must review site terms and obtain permission where required. robots.txt
is a technical gate, not a substitute for legal or privacy review.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
from http.client import HTTPSConnection
from importlib.metadata import PackageNotFoundError, version
from ipaddress import ip_address
import json
from pathlib import Path
import re
import socket
import ssl
import time
from urllib.parse import parse_qsl, unquote, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser


USER_AGENT = 'NebulaPublicResearch/0.1'
MAX_ROBOTS_BYTES = 512_000
MAX_PAGE_BYTES = 2_000_000
MAX_TEXT_CHARS = 20_000
SENSITIVE_QUERY = re.compile(r'(?:token|auth|session|cookie|password|secret|api[_-]?key|code)', re.I)
EMAIL = re.compile(r'(?<![\w.+-])[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}')
CN_MOBILE = re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)')
SCRAPLING_VERSION = '0.5.2'
HIDDEN_TAGS = ('script', 'style', 'noscript', 'svg', 'form', 'iframe', 'template')


class CrawlDenied(ValueError):
    """A safe or policy prerequisite has not been met."""


@dataclass(frozen=True)
class Target:
    url: str
    host: str
    address: str
    path: str


def public_addresses(host: str) -> list[str]:
    """Resolve once; the selected address is pinned for both HTTPS requests."""
    try:
        values = sorted({item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)})
    except OSError as error:
        raise CrawlDenied('域名解析失败，未采集') from error
    if not values or any(not ip_address(value).is_global for value in values):
        raise CrawlDenied('目标解析到非公网地址，未采集')
    return values


def validate_target(url: str, allow_hosts: set[str] | list[str], resolver=public_addresses) -> Target:
    if not isinstance(url, str) or len(url) > 2048:
        raise CrawlDenied('网址长度无效')
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').encode('idna').decode('ascii').lower().rstrip('.')
        port = parts.port
    except (UnicodeError, ValueError) as error:
        raise CrawlDenied('网址格式无效') from error
    allowed = {str(item).encode('idna').decode('ascii').lower().rstrip('.') for item in allow_hosts}
    if (parts.scheme != 'https' or not host or '.' not in host or port not in (None, 443)
            or parts.username or parts.password or host not in allowed):
        raise CrawlDenied('仅允许显式批准的 HTTPS 公网域名（443 端口）')
    try:
        ip_address(host)
    except ValueError:
        pass
    else:
        raise CrawlDenied('不允许直接使用 IP 地址')
    if any(SENSITIVE_QUERY.search(key) for key, _ in parse_qsl(parts.query, keep_blank_values=True)):
        raise CrawlDenied('网址含疑似凭据参数，未采集')
    path = parts.path or '/'
    if re.search(r'[\x00-\x1f\\]', path + parts.query):
        raise CrawlDenied('网址包含不安全字符')
    decoded_path = unquote(path + '?' + parts.query)
    if EMAIL.search(decoded_path) or CN_MOBILE.search(decoded_path):
        raise CrawlDenied('网址含个人联系方式，未采集')
    canonical = urlunsplit(('https', host, path, parts.query, ''))
    addresses = resolver(host)
    if not addresses or any(not ip_address(value).is_global for value in addresses):
        raise CrawlDenied('目标解析到非公网地址，未采集')
    return Target(canonical, host, addresses[0], path + (f'?{parts.query}' if parts.query else ''))


class _PinnedHTTPS(HTTPSConnection):
    def __init__(self, host: str, address: str):
        super().__init__(host, 443, timeout=8, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, 443), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


class PinnedTransport:
    def fetch(self, target: Target, path: str, limit: int) -> tuple[int, str, bytes]:
        connection = _PinnedHTTPS(target.host, target.address)
        try:
            connection.request('GET', path, headers={
                'Host': target.host, 'User-Agent': USER_AGENT,
                'Accept': 'text/html,text/plain;q=0.9', 'Accept-Encoding': 'identity',
            })
            response = connection.getresponse()
            content_type = response.getheader('Content-Type', '')
            if response.getheader('Content-Encoding', 'identity').lower() != 'identity':
                raise CrawlDenied('服务器返回压缩内容，保守停止')
            data = response.read(limit + 1)
            if len(data) > limit:
                raise CrawlDenied('响应超过大小上限，未保存')
            return response.status, content_type, data
        finally:
            connection.close()


class _TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = []
        self.body = []
        self.blocked = []
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag in HIDDEN_TAGS:
            self.blocked.append(tag)
        if tag == 'title' and not self.blocked:
            self.in_title = True

    def handle_endtag(self, tag):
        if self.blocked and tag == self.blocked[-1]:
            self.blocked.pop()
        if tag == 'title':
            self.in_title = False

    def handle_data(self, data):
        if self.blocked:
            return
        value = data.strip()
        if not value:
            return
        if self.in_title:
            self.title.append(value)
        else:
            self.body.append(value)


def _redact(value: str) -> str:
    return CN_MOBILE.sub('[手机号已移除]', EMAIL.sub('[邮箱已移除]', value))


def _extract_builtin(html: str) -> tuple[str, str]:
    parser = _TextExtractor()
    parser.feed(html)
    parser.close()
    return ' '.join(parser.title), '\n'.join(parser.body)


def _html_extractor(engine: str):
    if engine == 'builtin':
        return _extract_builtin
    if engine != 'scrapling':
        raise CrawlDenied('未知 HTML 解析器')
    try:
        if version('scrapling') != SCRAPLING_VERSION:
            raise CrawlDenied(f'Scrapling 需要已审核的版本 {SCRAPLING_VERSION}')
        from scrapling.parser import Selector
    except (PackageNotFoundError, ImportError) as error:
        raise CrawlDenied('当前环境没有可用的 Scrapling 解析器，请先安装获准的版本，或改用标准解析器') from error

    def extract(html: str) -> tuple[str, str]:
        if not html.strip():
            return '', ''
        page = Selector(html, adaptive=False, huge_tree=False)
        excluded = ' or '.join(f'ancestor::{tag}' for tag in (*HIDDEN_TAGS, 'title'))
        title = ' '.join(part for text in page.xpath('//head/title/text()').getall() if (part := text.strip()))
        body = '\n'.join(part for text in page.xpath(f'//text()[not({excluded})]').getall() if (part := text.strip()))
        return title, body

    return extract


def _crawl_delay(robots: str) -> float:
    # Honor the most restrictive declared delay, including decimal values.
    values = [float(item) for item in re.findall(r'^\s*Crawl-delay\s*:\s*(\d+(?:\.\d+)?)', robots, re.I | re.M)]
    return max([2.0, *values])


def fetch_public_page(url: str, allow_hosts: set[str] | list[str], *, acknowledged: bool,
                      resolver=public_addresses, transport=None, pause=time.sleep, engine='builtin') -> dict:
    if not acknowledged:
        raise CrawlDenied('请先核对站点条款和采集授权，并显式确认')
    extractor = _html_extractor(engine)
    target = validate_target(url, allow_hosts, resolver)
    transport = transport or PinnedTransport()
    robots_status, robots_type, robots_bytes = transport.fetch(target, '/robots.txt', MAX_ROBOTS_BYTES)
    if robots_status != 200 or not robots_type.lower().startswith('text/plain'):
        raise CrawlDenied('无法确认 robots.txt 规则，保守停止')
    robots = robots_bytes.decode('utf-8-sig', errors='replace')
    parser = RobotFileParser()
    parser.set_url(f'https://{target.host}/robots.txt')
    parser.parse(robots.splitlines())
    if not parser.can_fetch(USER_AGENT, target.url):
        raise CrawlDenied('robots.txt 不允许此路径，未采集')
    delay = _crawl_delay(robots)
    if delay > 60:
        raise CrawlDenied('站点要求超过 60 秒的间隔，本工具不执行')
    pause(delay)
    status, content_type, body = transport.fetch(target, target.path, MAX_PAGE_BYTES)
    if status != 200:  # No redirects, retries, captcha or anti-bot bypass.
        raise CrawlDenied(f'页面状态 {status}，未采集或重试')
    kind = content_type.split(';', 1)[0].strip().lower()
    if kind not in {'text/html', 'application/xhtml+xml', 'text/plain'}:
        raise CrawlDenied('只接受公开 HTML 或纯文本页面')
    charset = re.search(r'charset\s*=\s*([\w-]+)', content_type, re.I)
    encoding = charset.group(1) if charset else 'utf-8'
    try:
        decoded = body.decode(encoding, errors='replace')
    except LookupError as error:
        raise CrawlDenied('页面字符集不受支持') from error
    if kind == 'text/plain':
        title = ''
        content = decoded
    else:
        try:
            title, content = extractor(decoded)
        except (ValueError, RuntimeError) as error:
            raise CrawlDenied('HTML 解析失败，未保存页面内容') from error
    content = _redact(content)
    truncated = len(content) > MAX_TEXT_CHARS
    return {'source_url': target.url, 'retrieved_at': datetime.now(timezone.utc).isoformat(),
            'title': _redact(title)[:300], 'text': content[:MAX_TEXT_CHARS], 'truncated': truncated,
            'sha256': sha256(body).hexdigest(), 'robots_url': f'https://{target.host}/robots.txt',
            'policy': {'allowed_host': target.host, 'robots_checked': True, 'delay_seconds': delay,
                       'license_reviewed_by_user': True, 'training_approved': False,
                       'extractor': 'plain-text' if kind == 'text/plain' else engine}}


def main() -> None:
    cli = argparse.ArgumentParser(description='显式授权的单网址公开页面采集；不绕过登录/验证码/robots')
    cli.add_argument('url', help='待采集的公开 HTTPS 网址')
    cli.add_argument('--allow-host', required=True, action='append', help='逐一批准的精确域名，可重复填写')
    cli.add_argument('--ack-policy', action='store_true', help='确认已核对站点条款、许可和采集权限')
    cli.add_argument('--engine', choices=('builtin', 'scrapling'), default='builtin', help='HTML 解析器')
    cli.add_argument('--output', type=Path, help='可选 JSON 输出文件；已存在时拒绝覆盖')
    args = cli.parse_args()
    try:
        result = fetch_public_page(args.url, args.allow_host, acknowledged=args.ack_policy, engine=args.engine)
    except (CrawlDenied, OSError) as error:
        cli.exit(2, f'已停止：{error}\n')
    content = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.output:
        with args.output.open('x', encoding='utf-8') as file:
            file.write(content)
    else:
        print(content, end='')


if __name__ == '__main__':
    main()
