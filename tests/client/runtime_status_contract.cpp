// Disposable process metadata only; no real client profile or credentials.
#include "client/companion/ClientRuntime/ClientRuntime.h"
#include <windows.h>
#include <boost/json.hpp>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <thread>
#include <chrono>
using namespace nebula::client;
struct Reader {
    HANDLE handle=INVALID_HANDLE_VALUE;
    explicit Reader(const std::filesystem::path&path){handle=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);if(handle==INVALID_HANDLE_VALUE)throw std::runtime_error("synthetic reader could not open metadata");}
    ~Reader(){if(handle!=INVALID_HANDLE_VALUE)CloseHandle(handle);}
    void close(){CloseHandle(handle);handle=INVALID_HANDLE_VALUE;}
};
bool running(const std::filesystem::path&path){std::ifstream input(path);return boost::json::parse(std::string(std::istreambuf_iterator<char>(input),{})).as_object().at("running").as_bool();}
void check(bool valid,const char*name){if(!valid)throw std::runtime_error(name);std::cout<<"PASS "<<name<<'\n';}
int wmain(int argc,wchar_t**argv){try{
    if(argc!=2)return 2;const auto root=std::filesystem::path(argv[1]);std::filesystem::create_directories(root);ClientRuntime runtime(root);const auto status=root/L"runtime.json";
    runtime.running(18091);check(running(status),"startup_metadata_is_complete");
    {
        Reader reader(status);std::jthread release([&]{std::this_thread::sleep_for(std::chrono::milliseconds(60));reader.close();});runtime.stopped();release.join();
    }
    check(!running(status),"short_lived_metadata_reader_does_not_fail_shutdown");
    {
        Reader reader(status);bool rejected=false;const auto begin=std::chrono::steady_clock::now();try{runtime.running(18092);}catch(const std::runtime_error&){rejected=true;}
        check(rejected&&std::chrono::steady_clock::now()-begin<std::chrono::seconds(1),"persistent_sharing_conflict_fails_with_a_bounded_wait");
        check(!running(status),"failed_replacement_preserves_the_previous_complete_status");
    }
    runtime.running(18092);check(running(status),"later_explicit_start_recovers_after_reader_release");runtime.stopped();return 0;
}catch(const std::exception&e){std::cerr<<e.what()<<'\n';return 1;}}
