#include "BrowserPolicy.h"
#include <algorithm>
#include <array>
namespace nebula::client {
bool browserNavigationAllowed(std::wstring_view uri,std::wstring_view fixtureOrigin){
    if(uri.size()>4096)return false;
    if(uri.starts_with(L"https://www.zhipin.com/"))return true;
    // Only the native test harness supplies a loopback fixture. The app does not.
    if(fixtureOrigin.empty()||!fixtureOrigin.starts_with(L"http://127.0.0.1:"))return false;
    const auto port=fixtureOrigin.substr(17);
    if(port.empty()||port.size()>5||!std::all_of(port.begin(),port.end(),[](wchar_t c){return c>=L'0'&&c<=L'9';}))return false;
    unsigned number{};for(const auto c:port)number=number*10+unsigned(c-L'0');if(!number||number>65535)return false;
    return uri.starts_with(std::wstring(fixtureOrigin)+L"/");
}
bool browserCommandAllowed(std::string_view action){
    constexpr std::array names={"open","close","bounds","back","reload","login_status","collect_jobs","read_job","plugin_status","plugin_channel","plugin_snapshot","plugin_preview","plugin_search","plugin_messages","plugin_pause","application_propose","application_confirm","application_cancel","application_inspect"};
    return std::find(names.begin(),names.end(),action)!=names.end();
}
bool browserRequestIdValid(std::string_view id){
    return !id.empty()&&id.size()<=64&&std::all_of(id.begin(),id.end(),[](unsigned char c){return c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='_'||c=='-';});
}
}
