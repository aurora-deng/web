#include "client/companion/BrowserProfilePath/BrowserProfilePath.h"
#include <iostream>
#include <fstream>
using namespace nebula::client;
namespace {
void check(bool value,const char*name){if(!value)throw std::runtime_error(name);std::cout<<"PASS "<<name<<'\n';}
void put(const std::filesystem::path&path,const char*value){std::filesystem::create_directories(path.parent_path());std::ofstream(path)<<value;}
std::string read(const std::filesystem::path&path){std::ifstream input(path);return {(std::istreambuf_iterator<char>(input)),{}};}
template<class Work>bool denied(Work work,const char*reason){try{work();return false;}catch(const BrowserProfileError&error){return std::string(error.what())==reason;}}
}
int wmain(int argc,wchar_t**argv){try{
    if(argc!=2)return 2;const auto base=std::filesystem::absolute(argv[1]);
    const std::string first(64,'a'),second(64,'b'),collision=std::string(24,'a')+std::string(40,'c');
    const auto data=base/L"migration",legacy=data/L"embedded-browser"/first;put(legacy/L"synthetic.txt","synthetic-preserved-data");
    const auto migrated=browserProfilePath(data,first);
    check(!std::filesystem::exists(legacy)&&read(migrated/L"synthetic.txt")=="synthetic-preserved-data","atomic owned-directory rename preserves all fixture data");
    check(browserProfilePath(data,first)==migrated,"reopening uses the verified compact profile");
    check(denied([&]{browserProfilePath(data,collision);},"profile_conflict"),"full owner digest prevents compact-name collisions");
    check(browserProfilePath(data,second)!=migrated,"separate owners use separate profiles");
    const auto conflict=base/L"conflict";put(conflict/L"embedded-browser"/first/L"old.txt","old");put(conflict/L"b"/first.substr(0,24)/L"new.txt","new");
    check(denied([&]{browserProfilePath(conflict,first);},"profile_conflict")&&read(conflict/L"embedded-browser"/first/L"old.txt")=="old"&&read(conflict/L"b"/first.substr(0,24)/L"new.txt")=="new","conflicting old and new directories remain untouched");
    const auto locked=base/L"locked",old=locked/L"embedded-browser"/first;put(old/L"held.txt","held");
    const auto handle=CreateFileW((old/L"held.txt").c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(handle==INVALID_HANDLE_VALUE)throw std::runtime_error("fixture lock failed");const auto blocked=denied([&]{browserProfilePath(locked,first);},"profile_in_use");CloseHandle(handle);
    check(blocked&&read(old/L"held.txt")=="held","in-use profile is not copied, overwritten or discarded");
    check(read(browserProfilePath(locked,first)/L"held.txt")=="held","migration can retry after the owner releases the file");
    check(denied([&]{browserProfilePath(base/L"invalid","../outside");},"profile_scope_invalid"),"non-digest owner input cannot become a path");
    auto deep=base;for(int n=0;n<12;++n)deep/=L"long-fixture-component";
    check(denied([&]{browserProfilePath(deep,first);},"profile_path_too_long")&&!std::filesystem::exists(deep),"unsupported path depth is rejected before data is moved");
    return 0;
}catch(const std::exception&error){std::cerr<<error.what()<<'\n';return 1;}}
