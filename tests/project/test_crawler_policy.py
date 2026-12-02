import unittest
from importlib.metadata import PackageNotFoundError
from types import ModuleType
from unittest.mock import patch

from tools.crawler.safe_fetch import CrawlDenied, fetch_public_page, validate_target


PUBLIC = lambda _host: ['1.1.1.1']


class FakeTransport:
    def __init__(self, robots=b'User-agent: *\nAllow: /public\nDisallow: /private\nCrawl-delay: 3\n',
                 page=b'<html><title>Sample</title><body><main>Public text person@example.org 13812345678</main></body></html>',
                 page_status=200):
        self.robots, self.page, self.page_status = robots, page, page_status
        self.paths = []

    def fetch(self, target, path, limit):
        self.paths.append(path)
        if path == '/robots.txt':
            return 200, 'text/plain; charset=utf-8', self.robots
        return self.page_status, 'text/html; charset=utf-8', self.page


class CrawlerPolicyTest(unittest.TestCase):
    def test_public_host_must_be_explicit_and_pinned(self):
        target = validate_target('https://example.org/public#section', {'example.org'}, PUBLIC)
        self.assertEqual((target.host, target.address, target.path), ('example.org', '1.1.1.1', '/public'))
        for url in ('http://example.org/public', 'https://example.org.evil.test/public',
                    'https://127.0.0.1/private', 'https://user:pass@example.org/public',
                    'https://example.org/public?access_token=private',
                    'https://example.org/user/13812345678'):
            with self.subTest(url=url), self.assertRaises(CrawlDenied):
                validate_target(url, {'example.org'}, PUBLIC)
        with self.assertRaises(CrawlDenied):
            validate_target('https://example.org/public', {'example.org'}, lambda _: ['1.1.1.1', '127.0.0.1'])

    def test_robots_and_ack_are_hard_gates(self):
        transport = FakeTransport()
        with self.assertRaises(CrawlDenied):
            fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=False,
                              resolver=PUBLIC, transport=transport, pause=lambda _: None)
        self.assertEqual(transport.paths, [])
        with self.assertRaises(CrawlDenied):
            fetch_public_page('https://example.org/private', {'example.org'}, acknowledged=True,
                              resolver=PUBLIC, transport=transport, pause=lambda _: None)
        self.assertEqual(transport.paths, ['/robots.txt'])

    def test_single_page_extracts_text_and_redacts_contacts_without_persistence(self):
        transport = FakeTransport()
        pauses = []
        result = fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=True,
                                   resolver=PUBLIC, transport=transport, pause=pauses.append)
        self.assertEqual(transport.paths, ['/robots.txt', '/public'])
        self.assertEqual(pauses, [3.0])
        self.assertEqual(result['title'], 'Sample')
        self.assertIn('[邮箱已移除]', result['text'])
        self.assertIn('[手机号已移除]', result['text'])
        self.assertFalse(result['policy']['training_approved'])
        self.assertNotIn('person@example.org', str(result))

    def test_redirect_or_rate_limit_is_not_followed_or_retried(self):
        transport = FakeTransport(page_status=302)
        with self.assertRaises(CrawlDenied):
            fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=True,
                              resolver=PUBLIC, transport=transport, pause=lambda _: None)
        self.assertEqual(transport.paths, ['/robots.txt', '/public'])

    def test_scrapling_is_explicit_and_unavailable_before_network(self):
        transport = FakeTransport()
        for installed in (PackageNotFoundError('scrapling'), '0.5.1'):
            with self.subTest(installed=str(installed)), patch('tools.crawler.safe_fetch.version') as version:
                if isinstance(installed, Exception):
                    version.side_effect = installed
                else:
                    version.return_value = installed
                with self.assertRaises(CrawlDenied):
                    fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=True,
                                      resolver=PUBLIC, transport=transport, engine='scrapling')
        self.assertEqual(transport.paths, [])

    def test_scrapling_receives_only_validated_html_and_shared_redaction(self):
        transport = FakeTransport()
        class Selector:
            def __init__(self, html, **configuration):
                self_case.assertEqual(html, transport.page.decode())
                self_case.assertEqual(configuration, {'adaptive': False, 'huge_tree': False})

            def xpath(self, expression):
                if expression == '//head/title/text()':
                    rows = [' Example ']
                else:
                    self_case.assertIn('ancestor::script', expression)
                    self_case.assertIn('ancestor::form', expression)
                    rows = ['Public', 'person@example.org']
                return type('Rows', (), {'getall': lambda self: rows})()

        self_case = self
        module = ModuleType('scrapling.parser')
        module.Selector = Selector
        with patch.dict('sys.modules', {'scrapling.parser': module}), patch('tools.crawler.safe_fetch.version', return_value='0.5.2'):
            result = fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=True,
                                       resolver=PUBLIC, transport=transport, pause=lambda _: None, engine='scrapling')
            self.assertEqual(transport.paths, ['/robots.txt', '/public'])
            self.assertEqual((result['title'], result['text'], result['policy']['extractor']),
                             ('Example', 'Public\n[邮箱已移除]', 'scrapling'))
            with self.assertRaises(CrawlDenied):
                fetch_public_page('https://example.org/private', {'example.org'}, acknowledged=True,
                                  resolver=PUBLIC, transport=transport, pause=lambda _: None, engine='scrapling')
            self.assertEqual(transport.paths[-1], '/robots.txt')

    def test_contacts_are_removed_before_length_cutoff(self):
        with patch('tools.crawler.safe_fetch.MAX_TEXT_CHARS', 23):
            result = fetch_public_page('https://example.org/public', {'example.org'}, acknowledged=True,
                                       resolver=PUBLIC, transport=FakeTransport(), pause=lambda _: None)
        self.assertNotIn('person@', result['text'])
        self.assertTrue(result['truncated'])


if __name__ == '__main__':
    unittest.main()
