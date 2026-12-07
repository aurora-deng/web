#include "client/assistant/LocalAssistantService/LocalAssistantService.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <boost/json.hpp>
#include <iostream>
#include <stdexcept>
using namespace nebula::client;
int main(){try{
    const auto root=std::filesystem::current_path()/L"synthetic-storage-view"/randomToken()/L"accounts";
    UpstreamTransport upstream({"localhost",65432,{}});
    LocalAssistantService service(root,upstream,DocumentImport({},{}));
    const auto key=sha256(upstream.origin()+"/42");
    ProxyRequest request{client_http::verb::get,"/api/local/assistant/storage",11};
    const auto denied=service.handle(request,{});if(denied.result_int()!=401)throw std::runtime_error("identity required");
    const auto result=service.handle(request,{"42",{},{},0});
    const auto data=boost::json::parse(result.body()).as_object();
    if(result.result_int()!=200||data.at("readOnly").as_bool()||data.at("locations").as_array().size()!=4||std::filesystem::exists(root/key))
        throw std::runtime_error("storage view must not create an account database");
    const auto other=service.handle(request,{"43",{},{},0});
    if(other.body()==result.body())throw std::runtime_error("account paths must be isolated");
    std::cout<<"PASS authenticated local storage metadata, account isolation and no empty account database on inspection\n";return 0;
}catch(const std::exception&){std::cerr<<"FAIL local storage view contract\n";return 1;}}
