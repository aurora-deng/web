#pragma once
#include "shared/privacy/RedactionRules.generated.h"
#include <algorithm>
#include <map>
#include <regex>
#include <stdexcept>
#include <string>
#include <vector>
namespace nebula::privacy {
struct Redacted {std::string text;std::map<std::string,unsigned> counts;bool changed{};};
/** Local, bounded text processing. Counts are diagnostic summaries, not proof. */
class Redactor final {
    struct Compiled {Rule rule;std::regex expression;};
    static bool ipv6(const std::string& value){
        const auto colons=std::count(value.begin(),value.end(),':');
        const auto compressed=value.find("::");
        return (compressed!=std::string::npos&&colons>=2&&colons<=7&&value.find("::",compressed+2)==std::string::npos)
            ||(compressed==std::string::npos&&colons==7);
    }
    static const std::vector<Compiled>& compiled(){
        static const auto list=[] {std::vector<Compiled> result;for(const auto& rule:rules)
            result.push_back({rule,std::regex(std::string(rule.pattern),std::regex::ECMAScript|std::regex::icase|std::regex::optimize)});return result;}();return list;
    }
public:
    static Redacted apply(std::string_view input){
        if(input.size()>maximumInputBytes)throw std::invalid_argument("Text exceeds the redaction limit");
        Redacted result{std::string(input),{},false};
        for(const auto& item:compiled()){
            const auto& text=result.text;std::string replaced;std::size_t offset=0;unsigned hits=0;
            for(std::sregex_iterator at(text.begin(),text.end(),item.expression),end;at!=end;++at){
                const auto& match=*at;const auto value=match.str();
                if(item.rule.transform=="ipv6"&&!ipv6(value))continue;
                replaced.append(text,offset,match.position()-offset);
                if(item.rule.prefix)replaced+=match[item.rule.prefix].str();
                replaced+=item.rule.replacement;
                if(item.rule.transform=="filename"){
                    const auto slash=value.find_last_of("/\\");if(slash!=std::string::npos)replaced+=value.substr(slash+1);
                }
                offset=match.position()+match.length();++hits;
            }
            if(hits){
                replaced.append(text,offset,std::string::npos);
                if(replaced.size()>maximumInputBytes)throw std::invalid_argument("Redacted text exceeds the output limit");
                result.text=std::move(replaced);result.counts[std::string(item.rule.id)]=hits;
            }
        }
        result.changed=result.text!=input;return result;
    }
};
}
