#include "client/companion/BrowserEnvironment/BrowserEnvironmentRegistry.h"
#include <iostream>
#include <fstream>
using namespace nebula::client;
void check(bool value){if(!value)throw std::runtime_error("Synthetic browser environment contract failed");}
template<class Work>bool rejects(Work work){try{work();return false;}catch(...){return true;}}
int wmain(int argc,wchar_t**argv){try{
    if(argc!=2)return 2;const auto root=std::filesystem::path(argv[1]);createPrivateDirectory(root);BrowserEnvironmentRegistry registry(root,std::string(64,'a'));
    check(registry.read().size()==1&&registry.read()[0].as_object().at("id")=="default");
    boost::json::object fields{{"name","Synthetic isolated environment"},{"notes","Synthetic notes"},{"tags",boost::json::array{"test"}},{"startUrl","https://www.liepin.com/"}};
    auto rows=registry.add(fields);check(rows.size()==2);const auto id=std::string(rows[1].as_object().at("id").as_string());check(id.size()==64);
    fields["name"]="Synthetic renamed";registry.update(id,fields);check(registry.read()[1].as_object().at("name")=="Synthetic renamed");
    check(BrowserEnvironmentRegistry(root,std::string(64,'b')).read().size()==1);
    for(const auto*url:{"javascript:alert(1)","file:///C:/test","https://user:pass@example.invalid/"}){auto invalid=fields;invalid["startUrl"]=url;check(rejects([&]{registry.add(invalid);}));}
    auto extra=fields;extra["directory"]="unapproved";check(rejects([&]{registry.add(extra);}));check(rejects([&]{registry.update("missing",fields);}));
    while(registry.read().size()<8)registry.add(fields);check(rejects([&]{registry.add(fields);}));check(registry.read().size()==8);
    const auto path=root/L"e"/(std::string(24,'a')+".bin");std::ifstream input(path,std::ios::binary);const std::string raw((std::istreambuf_iterator<char>(input)),{});input.close();check(raw.find("Synthetic")==std::string::npos);std::ofstream(path,std::ios::binary|std::ios::trunc)<<"synthetic-corrupted-record";check(rejects([&]{registry.read();}));std::ifstream after(path);const std::string preserved((std::istreambuf_iterator<char>(after)),{});check(preserved=="synthetic-corrupted-record");
    std::cout<<"PASS 14 encrypted browser environment checks\n";return 0;
}catch(const std::exception&e){std::cerr<<e.what()<<'\n';return 1;}}
