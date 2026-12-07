#include "client/storage/StoragePointer/StoragePointer.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <fstream>
#include <iostream>
#include <stdexcept>
using namespace nebula::client;
void require(bool condition,const char* name){if(!condition)throw std::runtime_error(name);}
int main(){try{
    const auto base=std::filesystem::current_path()/L"synthetic-storage-pointer"/randomToken();
    const auto old=base/L"legacy",control=base/L"control";createPrivateDirectory(old/L"accounts");
    {std::ofstream out(old/L"accounts"/L"shared-existing.sqlite3");out<<"synthetic sentinel, not a database";}
    StoragePointer pointer(control);const auto missing=pointer.read();
    require(missing.readOnly&&!std::filesystem::exists(control),"missing pointer must not create data");
    const auto registered=pointer.registerLegacy(old);
    require(registered.legacy&&!registered.readOnly&&registered.root==old,"register exact legacy root");
    require(registered.locations.size()==5&&!registered.locations.contains("models"),"Ollama owns model files");
    require(registered.locations.at("attachments").path==old/L"accounts","shared SQLite ownership retained");
    require(!std::filesystem::exists(old/L"data"),"legacy registration must not copy or create new data");
    require(pointer.registerLegacy(base/L"other").root==old,"existing pointer must win over command default");
    const auto file=control/StorageDefaults::pointer;
    SetFileAttributesW(file.c_str(),FILE_ATTRIBUTE_READONLY);
    require(pointer.read().readOnly,"read-only pointer must enter read-only state");
    bool rejected=false;try{pointer.switchVerified(registered);}catch(...){rejected=true;}
    require(rejected,"read-only pointer must not be overwritten");SetFileAttributesW(file.c_str(),FILE_ATTRIBUTE_NORMAL);
    const auto moved=base/L"temporarily-unreachable";std::filesystem::rename(old,moved);
    require(pointer.read().readOnly&&!std::filesystem::exists(old),"unavailable drive must not create an empty DB");
    std::filesystem::rename(moved,old);require(!pointer.read().readOnly,"restored path becomes available");
    {std::ofstream out(file,std::ios::trunc);out<<"interrupted pointer";}
    require(pointer.read().readOnly&&pointer.read().root.empty(),"corrupt pointer must require recovery");
    require(!StorageDefaults::allowed(base.root_path()),"disk root is not a storage directory");
    require(StorageDefaults::allowed(base/L"new-data"),"dedicated project directory allowed");
    std::cout<<"PASS storage defaults, legacy registration, atomic metadata and read-only recovery (synthetic only)\n";
    return 0;
}catch(const std::exception&){std::cerr<<"FAIL storage pointer contract\n";return 1;}}
