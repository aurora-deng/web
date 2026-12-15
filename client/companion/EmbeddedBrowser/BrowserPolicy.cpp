#include "BrowserPolicy.h"
#include <algorithm>
#include <array>
namespace nebula::client {
namespace {
bool httpUrl(std::wstring_view uri){
    if(uri.size()>4096||std::any_of(uri.begin(),uri.end(),[](wchar_t c){return c<=32||c==127||c==L'\\';}))return false;
    const auto offset=uri.starts_with(L"https://")?8:uri.starts_with(L"http://")?7:0;if(!offset)return false;
    const auto end=uri.find_first_of(L"/?#",offset);auto authority=uri.substr(offset,end==uri.npos?uri.npos:end-offset);
    if(authority.empty()||authority.find(L'@')!=authority.npos)return false;
    std::wstring_view host,port;
    if(authority.front()==L'['){const auto close=authority.find(L']');if(close==authority.npos)return false;host=authority.substr(1,close-1);
        if(host.empty()||host.find(L':')==host.npos||!std::all_of(host.begin(),host.end(),[](wchar_t c){return c==L':'||c==L'.'||c>=L'0'&&c<=L'9'||c>=L'a'&&c<=L'f'||c>=L'A'&&c<=L'F';}))return false;
        if(close+1<authority.size()){if(authority[close+1]!=L':')return false;port=authority.substr(close+2);if(port.empty())return false;}
    }else{const auto colon=authority.find(L':');host=authority.substr(0,colon);if(host.empty()||host.size()>253||!std::all_of(host.begin(),host.end(),[](wchar_t c){return c>=L'a'&&c<=L'z'||c>=L'A'&&c<=L'Z'||c>=L'0'&&c<=L'9'||c==L'-'||c==L'.';}))return false;
        if(colon!=authority.npos){port=authority.substr(colon+1);if(port.empty())return false;}
    }
    if(!port.empty()){unsigned n{};if(port.size()>5)return false;for(const auto c:port){if(c<L'0'||c>L'9')return false;n=n*10+unsigned(c-L'0');}if(!n||n>65535)return false;}
    return true;
}
bool fixtureUrl(std::wstring_view uri,std::wstring_view fixtureOrigin){
    // Only the native test harness supplies a loopback fixture. The app does not.
    if(fixtureOrigin.empty()||!fixtureOrigin.starts_with(L"http://127.0.0.1:"))return false;
    const auto port=fixtureOrigin.substr(17);
    if(port.empty()||port.size()>5||!std::all_of(port.begin(),port.end(),[](wchar_t c){return c>=L'0'&&c<=L'9';}))return false;
    unsigned number{};for(const auto c:port)number=number*10+unsigned(c-L'0');if(!number||number>65535)return false;
    return uri.starts_with(std::wstring(fixtureOrigin)+L"/");
}
}
bool browserAutomationAllowed(std::wstring_view uri,std::wstring_view fixtureOrigin){
    return httpUrl(uri)&&(fixtureOrigin.empty()?uri.starts_with(L"https://www.zhipin.com/"):fixtureUrl(uri,fixtureOrigin));
}
bool browserNavigationAllowed(std::wstring_view uri,std::wstring_view fixtureOrigin,bool general,std::wstring_view fixtureBrowseOrigin){
    if(!httpUrl(uri))return false;
    if(!fixtureOrigin.empty())return fixtureUrl(uri,fixtureOrigin)||(general&&!fixtureBrowseOrigin.empty()&&fixtureUrl(uri,fixtureBrowseOrigin));
    return general||browserAutomationAllowed(uri);
}
bool browserCommandAllowed(std::string_view action){
    constexpr std::array environments={"environment_list","environment_add","environment_update","environment_activate","environment_close"};
    if(std::find(environments.begin(),environments.end(),action)!=environments.end())return true;
    constexpr std::array names={"open","close","bounds","navigate","back","forward","reload","stop","browser_info","login_status","collect_jobs","read_job","plugin_enable","plugin_disable","plugin_status","plugin_channel","plugin_catalog","plugin_snapshot","plugin_start","plugin_filtered","plugin_watch","plugin_validate","plugin_preview","plugin_search","plugin_messages","plugin_pause","application_propose","application_confirm","application_cancel","application_inspect","greeting_prepare","greeting_confirm","greeting_cancel","greeting_status"};
    return std::find(names.begin(),names.end(),action)!=names.end();
}
bool browserRequestIdValid(std::string_view id){
    return !id.empty()&&id.size()<=64&&std::all_of(id.begin(),id.end(),[](unsigned char c){return c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='_'||c=='-';});
}
}
