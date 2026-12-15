#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
#include <boost/json.hpp>
#include <objbase.h>
#include <filesystem>
#include <fstream>
using namespace nebula::client;
struct Fixture {
    HWND window{};std::unique_ptr<EmbeddedBrowserHost>host;BrowserIdentity owner{"synthetic","one",1};std::string id,error,sessionA,sessionB;boost::json::array checks,events;int phase=0;bool finished{};
    void check(bool valid,const char*name){if(!valid)throw std::runtime_error(name);checks.push_back(name);}
    std::pair<unsigned,unsigned> containers()const{unsigned total{},visible{};for(auto child=GetWindow(window,GW_CHILD);child;child=GetWindow(child,GW_HWNDNEXT)){wchar_t name[80]{};GetClassNameW(child,name,80);if(std::wstring_view(name)==L"NebulaEmbeddedBrowserContainer"){++total;if(IsWindowVisible(child))++visible;}}return {total,visible};}
    void command(const char*action,const char*request,boost::json::object args={}){args["type"]="nebula-browser-command";args["action"]=action;args["requestId"]=request;host->receive(L"http://localhost:18091/career",boost::json::serialize(args));}
    void reply(const std::string&raw){try{
        const auto row=boost::json::parse(raw).as_object();const auto state=std::string(row.at("state").as_string()),request=std::string(row.at("requestId").as_string());events.push_back(boost::json::object{{"state",state},{"request",request}});
        if(state=="ready"&&phase==0){sessionA=std::string(row.at("browserSessionId").as_string());phase=1;command("plugin_status","first");}
        else if((request=="first"||request=="second"||request=="primaryAgain"||request=="secondReopened")&&state=="read_complete"){
            const auto&hint=row.at("value").as_object().at("pageHint").as_object();if(!hint.at("ready").as_bool()||!hint.at("fixtureWritten").as_bool()){SetTimer(window,2,100,nullptr);return;}
            if(request=="first"){check(!hint.at("fixtureWitness").as_bool(),"default_profile_starts_with_a_synthetic_extension_marker_only");phase=2;command("environment_add","add",{{"fields",boost::json::object{{"name","Synthetic second"},{"notes","isolated"},{"tags",boost::json::array{"test"}},{"startUrl","https://www.zhipin.com/"}}}});}
            else if(request=="second"){check(!hint.at("fixtureWitness").as_bool(),"second_environment_cannot_see_default_extension_storage");check(containers()==std::pair<unsigned,unsigned>{2,1},"two_open_environments_keep_exactly_one_visible_native_surface");phase=5;command("environment_activate","returnDefault",{{"id","default"}});}
            else if(request=="primaryAgain"){check(!hint.at("fixtureWitness").as_bool(),"return_to_default_preserves_its_original_document_without_reload");check(row.at("browserSessionId").as_string()==sessionA,"return_to_default_preserves_browser_session_identity");check(containers()==std::pair<unsigned,unsigned>{2,1},"return_to_default_preserves_both_controllers_and_only_shows_the_selected_one");phase=7;command("environment_close","closeSecond",{{"id",id}});}
            else{check(hint.at("fixtureWitness").as_bool(),"explicit_close_and_reopen_preserve_secondary_extension_storage");phase=9;command("environment_add","third",{{"fields",boost::json::object{{"name","Synthetic third"},{"notes","limit test"},{"tags",boost::json::array{}},{"startUrl","https://www.zhipin.com/"}}}});}
        }
        else if(state=="browser_environments"){
            const auto&value=row.at("value").as_object();const auto&rows=value.at("environments").as_array();
            if(request=="add"){check(rows.size()==2,"native_environment_manifest_is_persisted");id=std::string(rows[1].as_object().at("id").as_string());phase=3;command("environment_activate","activateSecond",{{"id",id}});}
            else if(request=="activateSecond"){check(value.at("activeId").as_string()==id,"explicit_selection_switches_only_to_the_chosen_environment");sessionB=std::string(row.at("browserSessionId").as_string());check(sessionA!=sessionB,"independent_environment_has_an_independent_browser_lifetime");phase=4;}
            else if(request=="returnDefault"){check(value.at("activeReady").as_bool(),"already_open_default_is_immediately_ready");phase=6;command("plugin_status","primaryAgain");}
            else if(request=="closeSecond"){check(!rows[1].as_object().at("opened").as_bool()&&rows[0].as_object().at("opened").as_bool(),"closing_an_inactive_environment_preserves_the_active_browser");phase=8;command("environment_activate","reopenSecond",{{"id",id}});}
            else if(request=="third"){phase=10;command("environment_activate","limit",{{"id",rows[2].as_object().at("id")}});}
            else if(request=="otherOwner"){check(rows.size()==1&&value.at("activeId")=="default"&&!value.at("activeOpen").as_bool(),"account_change_releases_all_profiles_and_hides_other_accounts_environments");check(containers().first==0,"account_change_releases_every_owned_native_container");finished=true;}
        }
        else if(state=="ready"&&phase==4)command("plugin_status","second");
        else if(state=="ready"&&phase==8)command("plugin_status","secondReopened");
        else if(request=="limit"){check(state=="environment_limit","third_live_environment_is_rejected_without_closing_existing_browsers");owner={"synthetic","two",2};host->tick();command("environment_list","otherOwner");}
    }catch(const std::exception&e){error=e.what();finished=true;}}
};
LRESULT CALLBACK procedure(HWND window,UINT message,WPARAM w,LPARAM l){
    if(message==WM_NCCREATE)SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));auto*f=reinterpret_cast<Fixture*>(GetWindowLongPtrW(window,GWLP_USERDATA));if(!f)return DefWindowProcW(window,message,w,l);
    if(message==WM_TIMER&&w==1){f->host->tick();return 0;}if(message==WM_TIMER&&w==2){KillTimer(window,2);f->command("plugin_status",f->phase==1?"first":f->phase==4?"second":f->phase==6?"primaryAgain":"secondReopened");return 0;}return DefWindowProcW(window,message,w,l);
}
int wmain(int argc,wchar_t**argv){if(argc!=6)return 2;CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);const auto loader=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);if(!loader)return 3;Fixture f;WNDCLASSW c{};c.lpfnWndProc=procedure;c.hInstance=GetModuleHandleW(nullptr);c.lpszClassName=L"NebulaSyntheticEnvironmentPool";RegisterClassW(&c);f.window=CreateWindowExW(0,c.lpszClassName,L"Synthetic environments",WS_OVERLAPPEDWINDOW,0,0,1000,800,nullptr,nullptr,c.hInstance,&f);ShowWindow(f.window,SW_SHOWNOACTIVATE);
    f.host=std::make_unique<EmbeddedBrowserHost>(EmbeddedBrowserHost::Options{f.window,loader,argv[2],{},L"http://localhost:18091",[&]{return f.owner;},[&](const std::string&raw){f.reply(raw);},argv[3],argv[4],true});f.command("bounds","bounds",{{"x",0.0},{"y",0.0},{"width",1.0},{"height",1.0}});f.command("open","open");SetTimer(f.window,1,80,nullptr);const auto deadline=GetTickCount64()+50000;MSG message{};while(!f.finished&&GetTickCount64()<deadline){while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){TranslateMessage(&message);DispatchMessageW(&message);}Sleep(10);}if(!f.finished)f.error="native environment test timed out";f.host.reset();DestroyWindow(f.window);FreeLibrary(loader);CoUninitialize();const bool passed=f.finished&&f.error.empty();std::ofstream(std::filesystem::path(argv[5]))<<boost::json::serialize(boost::json::object{{"passed",passed},{"checks",f.checks},{"events",f.events},{"error",f.error},{"externalNetwork",false}});return passed?0:1;}
