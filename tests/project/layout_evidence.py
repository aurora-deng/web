"""Migration-test evidence only: allow Git's uniform LF/CRLF conversion.

Do not use this helper for model, dependency, runtime or security checksums.
Historical digests remain unchanged; all non-newline bytes must still match.
"""
import hashlib
import re


def text_variants(data):
    yield data
    if b'\0' in data:
        return
    try:
        data.decode('utf-8')
    except UnicodeDecodeError:
        return
    lf = data.replace(b'\r\n', b'\n')
    if b'\r' in lf or (b'\r\n' in data and b'\n' in data.replace(b'\r\n', b'')):
        return
    if lf != data:
        yield lf
    crlf = lf.replace(b'\n', b'\r\n')
    if crlf != data:
        yield crlf


def matches_text_digest(data, expected, digest=None):
    if not isinstance(expected, str) or not re.fullmatch(r'[0-9a-f]{64}', expected):
        return False
    digest = digest or (lambda value: hashlib.sha256(value).hexdigest())
    return any(digest(candidate) == expected for candidate in text_variants(data))


def reviewed_semantic_digests(manifest, evolution):
    """保留迁移证据，只为明确登记的 ACK 观测变更选择当前摘要。"""
    expected = dict(manifest['semanticSha256'])
    path = 'backend/application/observability/tracing/ChatAckTrace.h'
    old = evolution.get('migrationSemanticSha256')
    current = evolution.get('implementationSemanticSha256')
    if (evolution.get('schema') != 'reviewed-ack-observation-evolution-v1'
            or evolution.get('path') != path or expected.get(path) != old
            or not isinstance(current, str) or not re.fullmatch(r'[0-9a-f]{64}', current)
            or current == old):
        raise ValueError('invalid_reviewed_observability_evolution')
    expected[path] = current
    return expected


def reviewed_frontend_manifest_digest(original, evolution):
    """资源发布允许更新清单，但不能将新版本冒充目录迁移时的原始清单。"""
    current = evolution.get('implementationSha256')
    if (evolution.get('schema') != 'reviewed-frontend-asset-evolution-v1'
            or evolution.get('path') != 'frontend/phase11/asset-manifest.json'
            or evolution.get('migrationSha256') != original
            or not isinstance(current, str) or not re.fullmatch(r'[0-9a-f]{64}', current)
            or current == original):
        raise ValueError('invalid_reviewed_frontend_evolution')
    return current
