#include "client/companion/EmbeddedBrowser/BrowserPolicy.h"
#include <stdexcept>
#include <iostream>
using namespace nebula::client;
int main(){
    auto check=[](bool pass){if(!pass)throw std::runtime_error("browser policy contract failed");};
    check(browserNavigationAllowed(L"https://www.zhipin.com/web/geek/job?city=1"));
    for(auto uri:{L"http://www.zhipin.com/",L"https://www.zhipin.com.evil/",L"https://www.zhipin.com@evil/",L"https://www.zhipin.com:443/",L"file:///C:/test",L"javascript:alert(1)",L"http://127.0.0.1:1234/"})check(!browserNavigationAllowed(uri));
    check(browserNavigationAllowed(L"http://127.0.0.1:1234/fixture",L"http://127.0.0.1:1234"));
    check(!browserNavigationAllowed(L"http://127.0.0.1:12345/fixture",L"http://127.0.0.1:1234"));
    check(!browserNavigationAllowed(L"http://127.0.0.1:1234/fixture",L"http://127.0.0.1:1234/"));
    check(!browserNavigationAllowed(L"http://127.0.0.1:99999/fixture",L"http://127.0.0.1:99999"));
    check(browserCommandAllowed("collect_jobs")&&!browserCommandAllowed("submit_application")&&!browserCommandAllowed("executeScript"));
    check(browserRequestIdValid("read_1-Ab")&&!browserRequestIdValid("x/y")&&!browserRequestIdValid(std::string(65,'a')));
    BrowserIdentity a{"site","1",1},b{"site","2",1},c{"site","1",2};check(a.signedIn()&&a!=b&&a!=c&&!BrowserIdentity{}.signedIn());
    std::cout<<"browser navigation, typed commands and account ownership passed\n";
}
