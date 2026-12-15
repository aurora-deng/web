#include "client/companion/RecruitmentSnapshot/CommonJobCatalog.h"
#include "client/companion/EmbeddedBrowser/BrowserPolicy.h"
#include <iostream>
#include <stdexcept>
using namespace nebula::client;
int main(){
    int checks=0;const auto check=[&](bool ok){if(!ok)throw std::runtime_error("Catalog or browser boundary failed");++checks;};
    boost::json::object job{{"jobId","synthetic"},{"url","https://www.zhipin.com/job_detail/synthetic.html"},{"title","Synthetic"},{"company","Synthetic"},{"city",""},{"salary",""},{"education",""},{"experience",""},{"industry",""},{"tags",""},{"description",""},{"score",nullptr},{"status","ready"},{"complete",true},{"updatedAt",""},{"contactedAt",""},{"submittedAt",""},{"submission","none"}};
    boost::json::object page{{"version",1},{"revision","abc_1"},{"total",1},{"cursor",0},{"next",nullptr},{"jobs",boost::json::array{job}}};check(commonJobCatalogValid(page));
    auto invalid=page;invalid["total"]=2;check(!commonJobCatalogValid(invalid));invalid=page;invalid["next"]=1;check(!commonJobCatalogValid(invalid));invalid=page;invalid.at("jobs").as_array()[0].as_object()["privateChat"]="synthetic";check(!commonJobCatalogValid(invalid));invalid=page;invalid.at("jobs").as_array()[0].as_object()["description"]=std::string(48001,'a');check(!commonJobCatalogValid(invalid));
    for(const auto uri:{L"https://www.liepin.com/",L"http://example.org/path?a=1#b",L"https://example.org:8443/",L"http://[::1]:8080/"})check(browserNavigationAllowed(uri,{},true)&&!browserAutomationAllowed(uri));
    for(const auto uri:{L"javascript:alert(1)",L"file:///C:/test",L"https://name:password@example.org/",L"https://www.zhipin.com\\@example.org/",L"https://www.zhipin.com.evil.invalid/",L"chrome://settings/",L"https://example.org:0/",L"https://example.org:65536/"}){check(!browserAutomationAllowed(uri));if(std::wstring_view(uri)!=L"https://www.zhipin.com.evil.invalid/")check(!browserNavigationAllowed(uri,{},true));}
    check(browserAutomationAllowed(L"https://www.zhipin.com/job_detail/one.html"));check(!browserNavigationAllowed(L"https://www.liepin.com/"));
    check(browserNavigationAllowed(L"http://127.0.0.1:1234/",L"http://127.0.0.1:1234",true,L"http://127.0.0.1:4321"));check(browserNavigationAllowed(L"http://127.0.0.1:4321/",L"http://127.0.0.1:1234",true,L"http://127.0.0.1:4321"));check(!browserAutomationAllowed(L"http://127.0.0.1:4321/",L"http://127.0.0.1:1234"));check(!browserNavigationAllowed(L"https://www.zhipin.com/",L"http://127.0.0.1:1234",true));
    std::cout<<"{\"passed\":true,\"checks\":"<<checks<<",\"externalNetwork\":false}\n";
}
