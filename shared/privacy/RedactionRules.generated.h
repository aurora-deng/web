// Generated from redaction-rules.json. Do not edit by hand.
#pragma once
#include <array>
#include <string_view>
namespace nebula::privacy {
struct Rule {std::string_view id,pattern,replacement;unsigned prefix;std::string_view transform;};
constexpr std::string_view u8string(std::string_view value){return value;}
inline constexpr std::string_view rulesVersion="2026-12-04.1";
inline constexpr std::string_view rulesSha256="883801671306d6fa98840031e9cf3da8fc55364c4691b50244a022de2c92fe3d";
inline constexpr unsigned maximumInputBytes=32768;
inline constexpr std::array rules{
    Rule{"windows-user",R"RULE(([A-Za-z]:\\Users\\)[^\\\s"<>]{1,128})RULE",u8string("[用户]"),1,""},
    Rule{"absolute-path",R"RULE((?:[A-Za-z]:[\\/]|/(?:home|Users)/)[^\r\n\t "<>]{1,2048})RULE",u8string("[路径]/"),0,"filename"},
    Rule{"url-credential",R"RULE(([?&])(?:token|key|api_key|sig|session|password)=[^&# \t\r\n]{1,1024})RULE",u8string("[已移除]"),1,""},
    Rule{"credential",R"RULE((?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]{8,256}|[A-Za-z0-9_-]{32,128})RULE",u8string("[凭据]"),0,""},
    Rule{"identifier",R"RULE(((?:学号|工号|班级)[：: \t]{0,4})[0-9]{8,12}(?![0-9]))RULE",u8string("[编号]"),1,""},
    Rule{"email",R"RULE([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24})RULE",u8string("[邮箱]"),0,""},
    Rule{"name",R"RULE(@(?:[A-Za-z0-9_]{2,30}|(?:[\xE0-\xEF][\x80-\xBF]{2}){1,10})|(?:赵|钱|孙|李|周|吴|郑|王|张|刘|陈|杨)(?:先生|女士|同学|老师|同事|经理))RULE",u8string("[用户]"),0,""},
    Rule{"mac",R"RULE(\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b)RULE",u8string("[MAC]"),0,""},
    Rule{"ipv4",R"RULE(\b(?:25[0-5]|2[0-4][0-9]|1?[0-9]{1,2})(?:\.(?:25[0-5]|2[0-4][0-9]|1?[0-9]{1,2})){3}\b)RULE",u8string("[IP]"),0,""},
    Rule{"ipv6",R"RULE((^|[^0-9A-Za-z:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-f:]))RULE",u8string("[IP]"),1,"ipv6"},
    Rule{"phone",R"RULE((^|[^0-9])(?:\+?86[ -]?)?1[3-9][0-9]{9}(?![0-9]))RULE",u8string("[手机号]"),1,""},
    Rule{"identity-card",R"RULE((^|[^0-9])[1-9][0-9]{16}[0-9X](?![0-9]))RULE",u8string("[证件]"),1,""},
    Rule{"bank-card",R"RULE((^|[^0-9])[1-9][0-9]{15,18}(?![0-9]))RULE",u8string("[银行卡]"),1,""},
    Rule{"address",R"RULE([\x80-\xFF]{3,60}(?:省|市)[^ \t\r\n]{1,100}[0-9]{1,6}(?:号|栋|室))RULE",u8string("[地址]"),0,""}
};
}
