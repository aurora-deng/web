// Actual WebView2 + installed extension, disposable synthetic jobs on loopback.
#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
#include <boost/json.hpp>
#include <objbase.h>
#include <filesystem>
#include <fstream>
#include <iostream>
using namespace nebula::client;
struct Fixture {
    HWND window{};std::unique_ptr<EmbeddedBrowserHost> host;std::wstring trusted=L"http://localhost:18091/career";
    boost::json::value batch;boost::json::array events;boost::json::object catalogStates;std::string mode,error;bool finished{},preparing{},confirmed{},cancelled{},catalogRequested{};unsigned idleTicks{};
    void command(const char*action,const char*id,boost::json::object packet={}){packet["type"]="nebula-browser-command";packet["action"]=action;packet["requestId"]=id;host->receive(trusted,boost::json::serialize(packet));}
    void reply(const std::string& raw){try{
        const auto row=boost::json::parse(raw).as_object();const auto state=std::string(row.at("state").as_string()),id=std::string(row.at("requestId").as_string());
        events.push_back(boost::json::object{{"state",state},{"id",id},{"ok",row.at("ok")}});
        if(id=="catalog"){
            if(!row.at("ok").as_bool())throw std::runtime_error("public catalog could not be synchronized after batch");
            const auto& jobs=row.at("value").as_object().at("page").as_object().at("jobs").as_array();
            for(const auto& item:jobs){const auto& job=item.as_object();catalogStates[std::string(job.at("jobId").as_string())]=job.at("status");if(job.at("submission")=="evidenced")throw std::runtime_error("first contact was incorrectly counted as an attachment");}
            if(mode=="existing"&&catalogStates.at("first")!="existing")throw std::runtime_error("existing contact did not persist to public catalog");
            if(mode=="changed"&&catalogStates.at("first")!="excluded")throw std::runtime_error("new ineligible JD did not persist to public catalog");
            if(mode=="on"&&(catalogStates.at("first")!="contacted"||catalogStates.at("second")!="contacted"))throw std::runtime_error("first-contact results did not reach public catalog");
            finished=true;return;
        }
        if(id=="plan"&&!row.at("ok").as_bool())throw std::runtime_error("synthetic plan rejected");
        if(id=="plan"&&state=="application_manual_required")throw std::runtime_error(std::string(row.at("value").as_object().at("note").as_string()));
        if(state=="ready"&&!preparing){preparing=true;command("greeting_prepare","plan",{{"jobIds",boost::json::array{"first","second"}}});}
        if(state!="greeting_batch"||!row.at("value").is_object())return;
        batch=row.at("value").as_object().at("batch");if(batch.is_null())return;const auto& current=batch.as_object();
        const auto phase=std::string(current.at("state").as_string());
        if(phase=="pending"&&!confirmed){SetTimer(window,2,300,nullptr);return;}
        if(phase=="running"&&mode=="cancel"&&!cancelled&&current.at("results").as_array().size()==1){cancelled=true;command("greeting_cancel","cancel");return;}
        if((phase=="completed"||phase=="stopped"||phase=="uncertain")&&!catalogRequested){catalogRequested=true;command("plugin_catalog","catalog",{{"cursor",0}});}
    }catch(const std::exception&e){error=e.what();finished=true;}}
};
LRESULT CALLBACK procedure(HWND window,UINT message,WPARAM w,LPARAM l){
    if(message==WM_NCCREATE)SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto*f=reinterpret_cast<Fixture*>(GetWindowLongPtrW(window,GWLP_USERDATA));if(!f)return DefWindowProcW(window,message,w,l);
    if(message==WM_TIMER&&w==1){f->host->tick();return 0;}
    if(message==WM_TIMER&&w==2){KillTimer(window,2);if(f->confirmed)return 0;f->confirmed=true;const auto row=f->batch.as_object();boost::json::object packet{{"id",row.at("id")},{"digest",row.at("digest")},{"nonce",row.at("nonce")},{"acknowledged",false}};
        f->command("greeting_confirm","noAck",packet);packet["acknowledged"]=true;f->command("greeting_confirm","confirm",packet);f->command("greeting_confirm","repeat",packet);return 0;}
    if(message==WM_CLOSE){if(f->host)f->host->close();DestroyWindow(window);PostQuitMessage(0);return 0;}
    return DefWindowProcW(window,message,w,l);
}
int wmain(int argc,wchar_t**argv){
    if(argc!=7)return 2;Fixture f;f.mode=std::filesystem::path(argv[6]).string();CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
    const auto loader=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);if(!loader)return 3;
    WNDCLASSW type{};type.lpfnWndProc=procedure;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"NebulaSyntheticGreeting";RegisterClassW(&type);
    f.window=CreateWindowExW(0,type.lpszClassName,L"Synthetic greeting test",WS_OVERLAPPEDWINDOW,0,0,1000,800,nullptr,nullptr,type.hInstance,&f);ShowWindow(f.window,SW_SHOWNOACTIVATE);
    f.host=std::make_unique<EmbeddedBrowserHost>(EmbeddedBrowserHost::Options{f.window,loader,argv[2],{},L"http://localhost:18091",[]{return BrowserIdentity{"synthetic","fixture",1};},[&](const std::string&raw){f.reply(raw);},argv[3],argv[4],true});
    f.command("bounds","bounds",{{"x",0.0},{"y",0.0},{"width",1.0},{"height",1.0}});f.command("open","open");SetTimer(f.window,1,80,nullptr);
    MSG message{};const auto expires=GetTickCount64()+60000;
    while(!f.finished&&GetTickCount64()<expires){while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){TranslateMessage(&message);DispatchMessageW(&message);}Sleep(10);}
    if(!f.finished)f.error="synthetic first-contact timeout";
    bool passed=f.error.empty()&&!f.batch.is_null();
    if(passed){const auto&b=f.batch.as_object();const auto phase=b.at("state").as_string();const auto count=b.at("results").as_array().size();passed=(f.mode=="on"||f.mode=="existing"||f.mode=="changed")?phase=="completed"&&count==2:f.mode=="off"?phase=="stopped"&&count==0:f.mode=="uncertain"?phase=="uncertain"&&count==1:phase=="stopped"&&count==1;}
    f.host.reset();if(IsWindow(f.window))DestroyWindow(f.window);FreeLibrary(loader);CoUninitialize();
    std::ofstream(argv[5],std::ios::binary)<<boost::json::serialize(boost::json::object{{"passed",passed},{"mode",f.mode},{"batch",f.batch},{"catalogStates",f.catalogStates},{"events",f.events},{"error",f.error},{"externalNetwork",false}});
    return passed?0:1;
}
