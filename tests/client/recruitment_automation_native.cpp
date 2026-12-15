// Native host -> private installed-extension page -> isolated-world one-click command.
// Every business effect is replaced by a disposable fixture counter.
#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
#include <boost/json.hpp>
#include <objbase.h>
#include <filesystem>
#include <fstream>
using namespace nebula::client;
struct Fixture {
    HWND window{};std::unique_ptr<EmbeddedBrowserHost> host;boost::json::array checks;std::string error;int step=-1;bool finished{};
    void check(bool valid,const char*name){if(!valid)throw std::runtime_error(name);checks.push_back(name);}
    void command(const char*action,const char*id){host->receive(L"http://localhost:18091/career",boost::json::serialize(boost::json::object{{"type","nebula-browser-command"},{"action",action},{"requestId",id}}));}
    void inspect(){command("plugin_status","inspect");}
    void reply(const std::string&raw){try{
        const auto row=boost::json::parse(raw).as_object();const auto id=std::string(row.at("requestId").as_string()),state=std::string(row.at("state").as_string());
        if(state=="ready"&&step==-1){step=0;inspect();return;}
        if(id=="action"){
            check(row.at("ok").as_bool()&&state=="read_complete"&&row.at("value").as_object().at("requested").as_bool(),"native_original_command_is_accepted_by_the_private_extension_channel");
            SetTimer(window,2,100,nullptr);return;
        }
        if(id!="inspect")return;
        check(row.at("ok").as_bool()&&state=="read_complete","status_read_succeeded");
        const auto&hint=row.at("value").as_object().at("pageHint").as_object();if(!hint.at("ready").as_bool()){SetTimer(window,2,100,nullptr);return;}
        const auto effects=hint.at("fixtureEffects").as_int64();
        const int expected=step==4?0:step;
        if(effects!=expected){SetTimer(window,2,100,nullptr);return;}
        const char*names[]={"binding_does_not_start_automation","native_start_reaches_original_automation_hook","native_filtered_start_reaches_original_automation_hook","native_reply_watch_reaches_original_automation_hook","native_pause_revokes_original_automation"};
        check(true,names[step]);
        if(step==4){finished=true;return;}
        const char*actions[]={"plugin_start","plugin_filtered","plugin_watch","plugin_pause"};command(actions[step++],"action");
    }catch(const std::exception&e){error=e.what();finished=true;}}
};
LRESULT CALLBACK procedure(HWND window,UINT message,WPARAM w,LPARAM l){
    if(message==WM_NCCREATE)SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto*f=reinterpret_cast<Fixture*>(GetWindowLongPtrW(window,GWLP_USERDATA));if(!f)return DefWindowProcW(window,message,w,l);
    if(message==WM_TIMER&&w==1){f->host->tick();return 0;}if(message==WM_TIMER&&w==2){KillTimer(window,2);f->inspect();return 0;}return DefWindowProcW(window,message,w,l);
}
int wmain(int argc,wchar_t**argv){
    if(argc!=6)return 2;CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);const auto loader=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);if(!loader)return 3;Fixture f;
    WNDCLASSW type{};type.lpfnWndProc=procedure;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"NebulaSyntheticOriginalAutomation";RegisterClassW(&type);
    f.window=CreateWindowExW(0,type.lpszClassName,L"Synthetic original automation",WS_OVERLAPPEDWINDOW,0,0,1000,800,nullptr,nullptr,type.hInstance,&f);ShowWindow(f.window,SW_SHOWNOACTIVATE);
    f.host=std::make_unique<EmbeddedBrowserHost>(EmbeddedBrowserHost::Options{f.window,loader,argv[2],{},L"http://localhost:18091",[]{return BrowserIdentity{"synthetic","fixture",1};},[&](const std::string&raw){f.reply(raw);},argv[3],argv[4],true});
    f.host->receive(L"http://localhost:18091/career",R"({"type":"nebula-browser-command","action":"bounds","requestId":"bounds","x":0.0,"y":0.0,"width":1.0,"height":1.0})");f.command("open","open");SetTimer(f.window,1,80,nullptr);
    MSG message{};const auto deadline=GetTickCount64()+40000;while(!f.finished&&GetTickCount64()<deadline){while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){TranslateMessage(&message);DispatchMessageW(&message);}Sleep(10);}
    if(!f.finished)f.error="native original automation channel timed out at step "+std::to_string(f.step);
    f.host.reset();DestroyWindow(f.window);FreeLibrary(loader);CoUninitialize();const bool passed=f.finished&&f.error.empty();
    std::ofstream(std::filesystem::path(argv[5]))<<boost::json::serialize(boost::json::object{{"passed",passed},{"checks",f.checks},{"error",f.error},{"realSends",0},{"externalNetwork",false}});return passed?0:1;
}
