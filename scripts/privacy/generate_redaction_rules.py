"""Generate the same dependency-free C++ rule table for client and server."""
import argparse
import hashlib
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]


def render():
    raw=(ROOT/'shared/privacy/redaction-rules.json').read_bytes().replace(b'\r\n',b'\n')
    data=json.loads(raw);rows=[];seen=set()
    for rule in data['rules']:
        assert rule['id'] not in seen;seen.add(rule['id'])
        pattern=rule['pattern'];assert ')RULE"' not in pattern
        rows.append('    Rule{"%s",R"RULE(%s)RULE",u8string(%s),%d,"%s"}' % (
            rule['id'],pattern,json.dumps(rule['replacement'],ensure_ascii=False),rule.get('prefix',0),rule.get('transform','')))
    return ('// Generated from redaction-rules.json. Do not edit by hand.\n#pragma once\n'
        '#include <array>\n#include <string_view>\nnamespace nebula::privacy {\n'
        'struct Rule {std::string_view id,pattern,replacement;unsigned prefix;std::string_view transform;};\n'
        'constexpr std::string_view u8string(std::string_view value){return value;}\n'
        f'inline constexpr std::string_view rulesVersion="{data["version"]}";\n'
        f'inline constexpr std::string_view rulesSha256="{hashlib.sha256(raw).hexdigest()}";\n'
        f'inline constexpr unsigned maximumInputBytes={data["maximumInputBytes"]};\n'
        'inline constexpr std::array rules{\n'+',\n'.join(rows)+'\n};\n}\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
    text=render();path=ROOT/'shared/privacy/RedactionRules.generated.h'
    if args.check:
        if not path.is_file() or path.read_text(encoding='utf-8')!=text:raise SystemExit('Shared redaction rule table is stale')
    else:path.write_text(text,encoding='utf-8')
    print('PASS shared redaction rule table')
