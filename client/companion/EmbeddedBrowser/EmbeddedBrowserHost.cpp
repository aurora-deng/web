#include "EmbeddedBrowserHost.h"
#include "WebViewCallbacks.h"
#include "client/companion/BrowserExtensionOptions/BrowserExtensionOptions.h"
#include "client/companion/BrowserProfilePath/BrowserProfilePath.h"
#include "client/companion/RecruitmentSnapshot/RecruitmentSnapshot.h"
#include "client/companion/RecruitmentSnapshot/CommonJobCatalog.h"
#include "client/companion/ExtensionChannel/ExtensionChannel.h"
#include "client/companion/RecruitmentApproval/RecruitmentApproval.h"
#include "client/companion/RecruitmentApproval/GreetingBatch.h"
#include "client/companion/BrowserEnvironment/BrowserEnvironmentRegistry.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <boost/json.hpp>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <optional>
#include <regex>
#include <utility>
#include <map>
namespace nebula::client {
namespace {
using namespace webview;
std::wstring wide(std::string_view text){
    if(text.empty())return {};const auto count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),nullptr,0);
    if(!count)throw std::runtime_error("invalid UTF-8");std::wstring out(count,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),out.data(),count);return out;
}
std::string narrow(std::wstring_view text){
    if(text.empty())return {};const auto count=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),nullptr,0,nullptr,nullptr);
    if(!count)throw std::runtime_error("invalid UTF-16");std::string out(count,'\0');WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),out.data(),count,nullptr,nullptr);return out;
}
std::string string(const boost::json::object&object,const char*key){const auto*value=object.if_contains(key);return value&&value->is_string()?std::string(value->as_string()):std::string{};}
bool boundedText(const boost::json::object&object,const char*key,std::size_t limit){const auto*p=object.if_contains(key);return p&&p->is_string()&&p->as_string().size()<=limit;}
const char* routeKind(std::wstring_view uri){
    if(uri.starts_with(L"http://127.0.0.1:"))return "fixture";
    if(!uri.starts_with(L"https://www.zhipin.com/"))return "other-origin";
    const auto path=uri.substr(22,uri.find_first_of(L"?#",22)-22);
    if(path==L"/")return "home";
    if(path.starts_with(L"/job_detail/"))return "job-detail";
    if(path.starts_with(L"/web/geek/chat"))return "chat";
    if(path.starts_with(L"/web/geek/job"))return "jobs";
    if(path.starts_with(L"/web/user/"))return "login";
    if(path.find(L"security")!=std::wstring_view::npos||path.find(L"captcha")!=std::wstring_view::npos)return "verification";
    return "other-boss-route";
}
bool readResultValid(const std::string&action,const boost::json::value&value){
    if(!value.is_object())return false;const auto&o=value.as_object();const auto login=string(o,"login");
    if(action=="plugin_snapshot")return recruitmentSnapshotValid(value);
    if(action=="plugin_start"||action=="plugin_filtered"||action=="plugin_watch"||action=="plugin_validate"||action=="plugin_preview"||action=="plugin_search"||action=="plugin_messages"||action=="plugin_pause"){
        const auto*p=o.if_contains("requested");if(!p||!p->is_bool())return false;if(o.size()==1)return true;
        const auto code=o.if_contains("error")?string(o,"error"):string(o,"check");
        return o.size()==2&&!p->as_bool()&&(code=="ready"||code=="resume_missing"||code=="no_eligible_jobs"||code=="minimum_invalid"||code=="ai_key_unavailable"||code=="ai_model_missing"||code=="patrol_keywords_missing"||code=="site_verification"||code=="locks_unavailable"||code=="task_paused"||code=="storage_failed"||code=="not_ready"||code=="start_failed");
    }
    if(action=="plugin_status"){
        if(o.size()!=4&&o.size()!=6&&o.size()!=7)return false;
        for(const auto*name:{"panel","ready","failed"}){const auto*p=o.if_contains(name);if(!p||!p->is_bool())return false;}
        const auto stage=string(o,"stage");if(stage!="storage"&&stage!="compatibility"&&stage!="legacy"&&stage!="ready"&&stage!="absent")return false;
        if(o.size()>=6)for(const auto*name:{"fixtureWitness","fixtureWritten"}){const auto*p=o.if_contains(name);if(!p||!p->is_bool())return false;}
        if(o.size()==7){const auto*p=o.if_contains("fixtureEffects");if(!p||!p->is_int64()||p->as_int64()<0||p->as_int64()>10)return false;}
        return true;
    }
    if(login!="unknown"&&login!="login_required"&&login!="verification_required"&&login!="logged_in_hint")return false;
    if(action=="login_status")return o.size()==2&&string(o,"evidence")=="visible_dom_only";
    if(const auto*p=o.if_contains("blocked"))return o.size()==2&&p->is_bool()&&p->as_bool()&&(login=="login_required"||login=="verification_required");
    const auto job=[](const boost::json::object&row){const auto id=string(row,"jobId");return std::regex_match(id,std::regex("[A-Za-z0-9_-]{1,128}"))&&string(row,"url")=="https://www.zhipin.com/job_detail/"+id+".html";};
    if(action=="collect_jobs"){
        const auto*rows=o.if_contains("jobs"),*limit=o.if_contains("limit"),*truncated=o.if_contains("truncated");
        if(o.size()!=4||!rows||!rows->is_array()||rows->as_array().size()>20||!limit||!limit->is_int64()||limit->as_int64()!=20||!truncated||!truncated->is_bool())return false;
        for(const auto&value:rows->as_array()){
            if(!value.is_object())return false;const auto&r=value.as_object();
            if(r.size()!=6||!job(r)||!boundedText(r,"title",640)||!boundedText(r,"company",640)||!boundedText(r,"salary",320)||!boundedText(r,"location",480))return false;
        }return true;
    }
    const auto*available=o.if_contains("available");if(!available||!available->is_bool())return false;
    if(!available->as_bool())return o.size()==3&&string(o,"reason")=="not_job_detail";
    return o.size()==7&&job(o)&&boundedText(o,"title",640)&&boundedText(o,"company",640)&&boundedText(o,"description",48000);
}
}
struct EmbeddedBrowserHost::State:std::enable_shared_from_this<State>{
    std::optional<GreetingBatch> greetings;
    Options options;RecruitmentApproval approvals;std::string writeId;RecruitmentBinding writeBinding;BrowserIdentity owner;HWND container{};Com<ICoreWebView2Controller> controller;Com<ICoreWebView2> view;
    Com<ICoreWebView2Environment> environment;Com<ICoreWebView2_4> downloads;
    std::unique_ptr<ExtensionChannel> channel;Com<ICoreWebView2Profile7> profile;Com<ICoreWebView2BrowserExtension> extension;
    EventRegistrationToken navigation{},completion{},popup{},permission{},download{},sourceChanged{},historyChanged{},titleChanged{};
    std::wstring initialUrl;std::string session,automationEpoch,pending,openRequest;std::uint64_t generation{};UINT64 navigationId{};bool opening{},ready{},show{},navigating{},painted{},placed{},surfaceVisible{};RECT placement{};
    double x{},y{},width{},height{};std::chrono::steady_clock::time_point deadline;
    bool extensionBound{},bindingExtension{},awaitingReady{};unsigned bindingAttempts{};
    bool originKnown{},workspaceShown=true;POINT parentOrigin{};
    std::string deferredRequest,deferredAction;boost::json::object deferredPacket;
    std::chrono::steady_clock::time_point bindRetry{},bindResponseDue{};
    std::chrono::steady_clock::time_point started=std::chrono::steady_clock::now();
    void record(std::string_view event,boost::json::object detail={})const noexcept{
        // Bounded local lifecycle evidence only: never URLs, accounts, browser
        // session identifiers, page text, messages or attachment names.
        try{
            if(!std::filesystem::is_directory(options.data))return;
            const auto path=options.data/("browser-diagnostics-"+std::to_string(GetCurrentProcessId())+".jsonl");
            if(std::filesystem::is_symlink(path)||(std::filesystem::exists(path)&&(!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>=65536)))return;
            detail["event"]=event;detail["elapsedMs"]=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now()-started).count();
            detail["requestedVisible"]=show;detail["surfaceVisible"]=surfaceVisible;detail["loading"]=navigating;
            std::ofstream out(path,std::ios::binary|std::ios::app);out<<boost::json::serialize(detail)<<'\n';
        }catch(...){}
    }
    explicit State(Options value):options(std::move(value)),approvals(options.data){}
    ~State(){close(false);}
    bool current()const{return owner.signedIn()&&owner==options.identity();}
    void reply(std::string_view request,bool ok,std::string_view state,boost::json::value value={}){
        boost::json::object result{{"type","nebula-browser-result"},{"requestId",request},{"ok",ok},{"state",state},{"browserSessionId",session},{"value",std::move(value)}};
        options.reply(boost::json::serialize(result));
    }
    void invalidate(std::string_view reason){if(!writeId.empty()){try{approvals.finish(writeId,writeBinding,"uncertain","浏览器或账号已变化，需人工核对；不会自动重试。");}catch(...){}writeId.clear();}++generation;extensionBound=false;bindingExtension=false;awaitingReady=false;bindingAttempts=0;bindRetry={};deferredRequest.clear();deferredAction.clear();deferredPacket.clear();if(!pending.empty()){const auto request=std::exchange(pending,{});reply(request,false,reason);}}
    void close(bool notify=true){
        stopGreetings("浏览器已关闭，本批已停止；不会在下次启动时自动恢复。",greetings&&!greetings->receipt.empty());
        if(controller.value)record("closed");
        invalidate("cancelled");openRequest.clear();opening=false;ready=false;show=false;navigating=false;painted=false;placed=false;surfaceVisible=false;originKnown=false;
        if(view.value){view->remove_NavigationStarting(navigation);view->remove_NavigationCompleted(completion);view->remove_NewWindowRequested(popup);view->remove_PermissionRequested(permission);view->remove_SourceChanged(sourceChanged);view->remove_HistoryChanged(historyChanged);view->remove_DocumentTitleChanged(titleChanged);}
        if(downloads.value)downloads->remove_DownloadStarting(download);
        channel.reset();if(controller.value)controller->Close();extension.reset();profile.reset();downloads.reset();view.reset();controller.reset();environment.reset();
        if(container){DestroyWindow(container);container=nullptr;}
        if(notify&&!session.empty())reply({},true,"closed");session.clear();owner={};greetings.reset();
    }
    bool createContainer(){
        WNDCLASSW type{};type.lpfnWndProc=DefWindowProcW;type.hInstance=GetModuleHandleW(nullptr);
        type.lpszClassName=L"NebulaEmbeddedBrowserContainer";
        if(!RegisterClassW(&type)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)return false;
        container=CreateWindowExW(0,type.lpszClassName,L"",WS_CHILD|WS_CLIPSIBLINGS|WS_CLIPCHILDREN,
            0,0,0,0,options.window,nullptr,type.hInstance,nullptr);
        return container!=nullptr;
    }
    void resize(){
        if(!container)return;RECT r{};GetClientRect(options.window,&r);
        RECT area{LONG(std::lround(x*r.right)),LONG(std::lround(y*r.bottom)),LONG(std::lround((x+width)*r.right)),LONG(std::lround((y+height)*r.bottom))};
        const auto w=std::max<LONG>(0,area.right-area.left),h=std::max<LONG>(0,area.bottom-area.top);
        const bool visible=workspaceShown&&show&&painted&&controller.value&&w>0&&h>0;
        const bool moved=!placed||!EqualRect(&area,&placement),visibilityChanged=visible!=surfaceVisible;
        POINT origin{};ClientToScreen(options.window,&origin);const bool parentMoved=!originKnown||origin.x!=parentOrigin.x||origin.y!=parentOrigin.y;
        if(controller.value){
            if(moved){const RECT local{0,0,w,h};controller->put_Bounds(local);}
            if(visibilityChanged||!placed)controller->put_IsVisible(visible);
        }
        // WebView2 owns its internal HWND ordering. Keep a separate sibling
        // container above the main UI, without changing focus or global Z-order.
        const bool raise=visible&&GetWindow(options.window,GW_CHILD)!=container;
        if(moved||visibilityChanged||raise)SetWindowPos(container,HWND_TOP,area.left,area.top,w,h,SWP_NOACTIVATE|(raise?0:SWP_NOZORDER)|(visible?SWP_SHOWWINDOW:SWP_HIDEWINDOW));
        placement=area;placed=true;surfaceVisible=visible;
        if(moved||visibilityChanged)record("surface",{{"boundsEmpty",w==0||h==0},{"width",w},{"height",h},{"windowVisible",IsWindowVisible(options.window)!=FALSE},{"minimized",IsIconic(options.window)!=FALSE}});
        if(controller.value&&(moved||parentMoved))controller->NotifyParentWindowPositionChanged();
        parentOrigin=origin;originKnown=true;
    }
    void bindExtension(){
        // A stored runner is history until this browser lifetime is bound in the
        // engine-identified extension world. Binding never starts a task.
        if(!awaitingReady||extensionBound||!ready||!current())return;
        const auto now=std::chrono::steady_clock::now();
        if(bindingExtension){if(now<bindResponseDue)return;bindingExtension=false;}
        if(now<bindRetry)return;
        bindRetry=now+std::chrono::milliseconds(500);
        if(++bindingAttempts>20){awaitingReady=false;record("plugin_bind_failed");if(!deferredRequest.empty()){const auto request=std::exchange(deferredRequest,{});deferredAction.clear();deferredPacket.clear();pending.clear();reply(request,false,"plugin_bind_failed");}else{reply(std::exchange(openRequest,{}),true,"ready");reply({},false,"plugin_bind_failed");}return;}
        if(!channel||!channel->available())return;
        bindingExtension=true;bindResponseDue=now+std::chrono::seconds(1);const auto ticket=generation;const auto attempt=bindingAttempts;const std::weak_ptr<State>weak=shared_from_this();
        channel->invoke("bind",boost::json::object{{"id",session},{"epoch",automationEpoch}},[weak,ticket,attempt](bool ok,boost::json::value value){
            const auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||s->bindingAttempts!=attempt)return;s->bindingExtension=false;
            const auto*bound=ok&&value.is_object()?value.as_object().if_contains("bound"):nullptr;
            if(!bound||!bound->is_bool()||!bound->as_bool())return;
            s->extensionBound=true;s->awaitingReady=false;s->record("plugin_bound");if(!s->deferredRequest.empty())s->resumeDeferred();else s->reply(std::exchange(s->openRequest,{}),true,"ready");
        });
    }
    void fail(std::string_view request,std::string_view reason,HRESULT code=S_OK){
        // Keep the failed session on the event so the UI can discard stale events.
        const std::string correlated=request.empty()?openRequest:std::string(request);
        reply(correlated,false,reason,FAILED(code)?boost::json::value(boost::json::object{{"code",static_cast<std::int64_t>(code)}}):boost::json::value{});close(false);
    }
    #include "BrowserNavigation.ipp"
    void navigate(const std::string&request){
        resize();const auto destination=initialUrl.empty()?(options.fixtureOrigin.empty()?L"https://www.zhipin.com/":options.fixtureOrigin+L"/"):initialUrl;
        if(FAILED(view->Navigate(destination.c_str())))fail(request,"navigation_failed");
    }
    boost::json::value extensionStatus()const{
        BOOL enabled=FALSE;if(extension.value)extension->get_IsEnabled(&enabled);
        return boost::json::object{{"nativeExtension",true},{"installed",extension.value!=nullptr},{"enabled",enabled!=FALSE},{"version","3.28.1"},{"name","NEBULA 招聘助手"},{"mode","original-pipeline"}};
    }
    #include "ExtensionLifecycle.ipp"
    void loadExtension(const std::string&request,std::uint64_t ticket){
        if(options.extension.empty()){navigate(request);return;}
        for(const auto*name:{L"manifest.json",L"bootstrap.js",L"legacy.js",L"native-channel.html",L"native-channel.js",L"catalog.js"}){
            const auto path=options.extension/name;
            if(std::filesystem::is_symlink(path)||!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>1024*1024){fail(request,"extension_missing");return;}
        }
        Com<ICoreWebView2_13> current;Com<ICoreWebView2Profile> base;
        if(FAILED(view->QueryInterface(IID_ICoreWebView2_13,reinterpret_cast<void**>(&current.value)))||
           FAILED(current->get_Profile(&base.value))||FAILED(base->QueryInterface(IID_ICoreWebView2Profile7,reinterpret_cast<void**>(&profile.value)))){fail(request,"extension_unavailable");return;}
        const std::weak_ptr<State> weak=shared_from_this();
        auto*callback=new Callback<ICoreWebView2ProfileAddBrowserExtensionCompletedHandler,HRESULT,ICoreWebView2BrowserExtension*>(IID_ICoreWebView2ProfileAddBrowserExtensionCompletedHandler,[weak,request,ticket](HRESULT hr,auto*installed){
            if(auto s=weak.lock();s&&s->opening&&s->generation==ticket&&s->current()){
                if(FAILED(hr)||!installed){s->fail(request,"extension_failed");return S_OK;}
                installed->AddRef();s->extension.value=installed;
                if(!s->options.activateExtension){
                    auto*disabled=new Callback<ICoreWebView2BrowserExtensionEnableCompletedHandler,HRESULT>(IID_ICoreWebView2BrowserExtensionEnableCompletedHandler,[weak,request,ticket](HRESULT code){
                        if(const auto current=weak.lock();current&&current->opening&&current->generation==ticket&&current->current()){
                            if(FAILED(code)){current->fail(request,"extension_failed",code);return S_OK;}
                            current->record("plugin_disabled");current->reply({},true,"plugin_installed",current->extensionStatus());current->navigate(request);
                        }return S_OK;
                    });
                    const auto code=installed->Enable(FALSE,disabled);disabled->Release();if(FAILED(code))s->fail(request,"extension_failed",code);return S_OK;
                }
                s->ensureExtensionBridge();
                s->reply({},true,"plugin_installed",s->extensionStatus());s->navigate(request);
            }return S_OK;});
        const auto hr=profile->AddBrowserExtension(options.extension.c_str(),callback);callback->Release();if(FAILED(hr))fail(request,"extension_failed");
    }
    void attach(ICoreWebView2Controller* created,const std::string&request,std::uint64_t ticket){
        if(!opening||ticket!=generation||!current()||!IsWindow(options.window)||!IsWindow(container)){created->Close();return;}
        created->AddRef();controller.value=created;
        if(FAILED(created->get_CoreWebView2(&view.value))||!view.value){fail(request,"controller_failed");return;}
        Com<ICoreWebView2Controller3> scaling;
        if(SUCCEEDED(controller->QueryInterface(IID_ICoreWebView2Controller3,reinterpret_cast<void**>(&scaling.value)))){
            scaling->put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE_USE_RAW_PIXELS);scaling->put_ShouldDetectMonitorScaleChanges(TRUE);
        }
        Com<ICoreWebView2Settings> settings;
        if(FAILED(view->get_Settings(&settings.value))||!settings.value||
           FAILED(settings->put_IsWebMessageEnabled(FALSE))||FAILED(settings->put_AreHostObjectsAllowed(FALSE))||
           FAILED(settings->put_AreDevToolsEnabled(FALSE))||FAILED(settings->put_AreDefaultContextMenusEnabled(FALSE))||FAILED(settings->put_AreDefaultScriptDialogsEnabled(FALSE))){fail(request,"security_settings_failed");return;}
        Com<ICoreWebView2Settings4> forms;
        if(FAILED(settings->QueryInterface(IID_ICoreWebView2Settings4,reinterpret_cast<void**>(&forms.value)))||
           FAILED(forms->put_IsPasswordAutosaveEnabled(FALSE))||FAILED(forms->put_IsGeneralAutofillEnabled(FALSE))){fail(request,"security_settings_failed");return;}
        const std::weak_ptr<State> weak=shared_from_this();
        auto*nav=new Callback<ICoreWebView2NavigationStartingEventHandler,ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs*>(IID_ICoreWebView2NavigationStartingEventHandler,[weak](auto*,auto*args){
            if(auto s=weak.lock()){
                LPWSTR uri{};args->get_Uri(&uri);const bool allowed=s->current()&&uri&&s->navigationAllowed(uri);const auto*route=uri?routeKind(uri):"missing";if(allowed)s->greetingNavigation(uri);CoTaskMemFree(uri);
                if(!allowed){args->put_Cancel(TRUE);s->record("navigation_blocked",{{"routeKind",route}});s->reply({},false,"navigation_blocked");}
                else {BOOL user{},redirect{};args->get_IsUserInitiated(&user);args->get_IsRedirected(&redirect);s->record("navigation_start",{{"routeKind",route},{"userInitiated",user!=FALSE},{"redirect",redirect!=FALSE}});s->invalidate("navigation_changed");if(s->channel)s->channel->navigate();args->get_NavigationId(&s->navigationId);s->navigating=true;s->ready=false;s->deadline=std::chrono::steady_clock::now()+std::chrono::seconds(30);s->resize();s->reply({},true,"loading");}
            }return S_OK;});
        const auto navCode=view->add_NavigationStarting(nav,&navigation);nav->Release();if(FAILED(navCode)){fail(request,"security_settings_failed");return;}
        auto*done=new Callback<ICoreWebView2NavigationCompletedEventHandler,ICoreWebView2*,ICoreWebView2NavigationCompletedEventArgs*>(IID_ICoreWebView2NavigationCompletedEventHandler,[weak](auto*,auto*args){
            if(auto s=weak.lock();s&&s->current()&&s->navigating){
                UINT64 completedId{};args->get_NavigationId(&completedId);if(completedId!=s->navigationId)return S_OK;
                BOOL ok{};args->get_IsSuccess(&ok);s->navigating=false;s->opening=false;s->ready=ok;if(ok){s->painted=true;s->ensureExtensionBridge();}if(ok&&s->channel)s->channel->documentReady();s->show=true;s->resize();
                COREWEBVIEW2_WEB_ERROR_STATUS error{};args->get_WebErrorStatus(&error);s->record("navigation_completed",{{"ok",ok!=FALSE},{"webErrorStatus",static_cast<int>(error)}});
                s->publishBrowserInfo();if(ok&&s->channel&&s->automationPage()){s->awaitingReady=true;s->bindExtension();}
                else s->reply(std::exchange(s->openRequest,{}),ok,ok?"ready":"navigation_failed");
            }return S_OK;});
        view->add_NavigationCompleted(done,&completion);done->Release();
        auto*sourceEvent=new Callback<ICoreWebView2SourceChangedEventHandler,ICoreWebView2*,ICoreWebView2SourceChangedEventArgs*>(IID_ICoreWebView2SourceChangedEventHandler,[weak](auto*,auto*){if(const auto s=weak.lock())s->publishBrowserInfo();return S_OK;});view->add_SourceChanged(sourceEvent,&sourceChanged);sourceEvent->Release();
        auto*historyEvent=new Callback<ICoreWebView2HistoryChangedEventHandler,ICoreWebView2*,IUnknown*>(IID_ICoreWebView2HistoryChangedEventHandler,[weak](auto*,auto*){if(const auto s=weak.lock())s->publishBrowserInfo();return S_OK;});view->add_HistoryChanged(historyEvent,&historyChanged);historyEvent->Release();
        auto*titleEvent=new Callback<ICoreWebView2DocumentTitleChangedEventHandler,ICoreWebView2*,IUnknown*>(IID_ICoreWebView2DocumentTitleChangedEventHandler,[weak](auto*,auto*){if(const auto s=weak.lock())s->publishBrowserInfo();return S_OK;});view->add_DocumentTitleChanged(titleEvent,&titleChanged);titleEvent->Release();
        auto*pop=new Callback<ICoreWebView2NewWindowRequestedEventHandler,ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs*>(IID_ICoreWebView2NewWindowRequestedEventHandler,[weak](auto*,auto*args){
            args->put_Handled(TRUE);if(auto s=weak.lock();s&&s->current()){
                LPWSTR uri{};args->get_Uri(&uri);BOOL gesture{};args->get_IsUserInitiated(&gesture);
                s->record("popup",{{"userInitiated",gesture!=FALSE},{"routeKind",uri?routeKind(uri):"missing"}});
                if(gesture&&uri&&s->navigationAllowed(uri))s->view->Navigate(uri);else s->reply({},false,"popup_blocked");CoTaskMemFree(uri);
            }return S_OK;});
        view->add_NewWindowRequested(pop,&popup);pop->Release();
        auto*permit=new Callback<ICoreWebView2PermissionRequestedEventHandler,ICoreWebView2*,ICoreWebView2PermissionRequestedEventArgs*>(IID_ICoreWebView2PermissionRequestedEventHandler,[](auto*,auto*args){args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);return S_OK;});
        const auto permitCode=view->add_PermissionRequested(permit,&permission);permit->Release();if(FAILED(permitCode)){fail(request,"security_settings_failed");return;}
        if(SUCCEEDED(view->QueryInterface(IID_ICoreWebView2_4,reinterpret_cast<void**>(&downloads.value)))){
            auto*handler=new Callback<ICoreWebView2DownloadStartingEventHandler,ICoreWebView2*,ICoreWebView2DownloadStartingEventArgs*>(IID_ICoreWebView2DownloadStartingEventHandler,[](auto*,auto*args){args->put_Cancel(TRUE);args->put_Handled(TRUE);return S_OK;});
            const auto code=downloads->add_DownloadStarting(handler,&download);handler->Release();if(FAILED(code)){fail(request,"security_settings_failed");return;}
        }else {fail(request,"runtime_update_required");return;}
        loadExtension(request,ticket);
    }
    void open(const std::string&request,std::wstring target={}){
        const auto identity=options.identity();if(!identity.signedIn()){reply(request,false,"sign_in_required");return;}
        if(opening||view.value){reply(request,false,"already_open");return;}
        initialUrl=std::move(target);if(!initialUrl.empty()&&!navigationAllowed(initialUrl)){reply(request,false,"navigation_blocked");return;}
        owner=identity;session=randomToken();automationEpoch=randomToken();openRequest=request;opening=true;const auto ticket=++generation;
        deadline=std::chrono::steady_clock::now()+std::chrono::seconds(30);
        using Create=HRESULT(STDAPICALLTYPE*)(PCWSTR,PCWSTR,ICoreWebView2EnvironmentOptions*,ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*);
        const auto create=reinterpret_cast<Create>(GetProcAddress(options.loader,"CreateCoreWebView2EnvironmentWithOptions"));
        if(!create){fail(request,"runtime_missing");return;}
        if(!createContainer()){fail(request,"controller_failed");return;}
        std::filesystem::path profile;
        try{const auto accountKey=sha256(owner.site+"\n"+owner.account);profile=browserProfilePath(options.data,options.environmentId.empty()||options.environmentId=="default"?accountKey:sha256("browser-environment-v1\n"+accountKey+"\n"+options.environmentId));}
        catch(const BrowserProfileError&error){fail(request,error.what());return;}
        catch(...){fail(request,"profile_prepare_failed");return;}
        const std::weak_ptr<State> weak=shared_from_this();
        auto*handler=new Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,HRESULT,ICoreWebView2Environment*>(IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,[weak,request,ticket](HRESULT hr,auto*environment){
            if(auto s=weak.lock();s&&s->opening&&s->generation==ticket&&s->current()){
                if(FAILED(hr)||!environment){s->fail(request,"environment_failed",hr);return S_OK;}
                environment->AddRef();s->environment.value=environment;
                auto*next=new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>(IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,[weak,request,ticket](HRESULT code,auto*control){
                    if(auto state=weak.lock()){
                        if(SUCCEEDED(code)&&control)state->attach(control,request,ticket);else if(state->generation==ticket)state->fail(request,"controller_failed");
                    }else if(control)control->Close();return S_OK;});
                const auto code=environment->CreateCoreWebView2Controller(s->container,next);next->Release();if(FAILED(code))s->fail(request,"controller_failed");
            }return S_OK;});
        BrowserExtensionOptions*extensionOptions=nullptr;
        if(!options.extension.empty()){
            using Version=HRESULT(STDAPICALLTYPE*)(PCWSTR,LPWSTR*);
            const auto version=reinterpret_cast<Version>(GetProcAddress(options.loader,"GetAvailableCoreWebView2BrowserVersionString"));LPWSTR installed{};
            const auto code=version?version(nullptr,&installed):E_NOINTERFACE;
            if(FAILED(code)||!installed){CoTaskMemFree(installed);handler->Release();fail(request,"runtime_missing",code);return;}
            extensionOptions=new BrowserExtensionOptions(installed);CoTaskMemFree(installed);
        }
        const auto hr=create(nullptr,profile.c_str(),extensionOptions,handler);handler->Release();if(extensionOptions)extensionOptions->Release();
        if(FAILED(hr))fail(request,"environment_failed",hr);else reply(request,true,"opening");
    }
    void read(const std::string&request,const std::string&action,const boost::json::object&packet={}){
        if(!view.value||!ready||!current()){reply(request,false,"not_ready");return;}
        if(greetings&&greetings->active()&&action!="plugin_snapshot"&&action!="plugin_status"){reply(request,false,"busy");return;}
        if(action=="plugin_catalog"){
            const auto*cursor=packet.if_contains("cursor");if(!cursor||!cursor->is_int64()||cursor->as_int64()<0||cursor->as_int64()>20000){reply(request,false,"invalid_catalog_cursor");return;}
            if(!channel||!channel->available()){reply(request,false,"not_ready");return;}if(!pending.empty()||!writeId.empty()||!channel->idle()){reply(request,false,"busy");return;}
            pending=request;const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();deadline=std::chrono::steady_clock::now()+std::chrono::seconds(15);
            channel->invoke("catalog",boost::json::object{{"cursor",*cursor}},[weak,request,ticket](bool ok,boost::json::value value){if(const auto s=weak.lock();s&&s->current()&&s->generation==ticket&&s->pending==request){s->pending.clear();if(ok&&commonJobCatalogValid(value))s->reply(request,true,"read_complete",boost::json::object{{"nativeJobCatalog",true},{"ownerKey",sha256(s->owner.site+"\n"+s->owner.account)},{"page",std::move(value)}});else s->reply(request,false,"catalog_read_failed");}});return;
        }
        if(action=="plugin_channel"){
            if(!channel){reply(request,true,"read_complete",boost::json::object{{"nativeExtensionChannel",true},{"available",false}});return;}
            if(!pending.empty()){reply(request,false,"busy");return;}pending=request;const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);
            channel->identify([weak,request,ticket](bool ok,boost::json::value value){if(auto s=weak.lock();s&&s->current()&&s->generation==ticket&&s->pending==request){s->pending.clear();s->reply(request,true,"read_complete",boost::json::object{{"nativeExtensionChannel",true},{"available",ok},{"idle",s->channel&&s->channel->idle()},{"identity",std::move(value)}});}});return;
        }
        if(action=="plugin_status"&&!extension.value){reply(request,true,"read_complete",extensionStatus());return;}
        if(!pending.empty()){reply(request,false,"busy");return;}
        LPWSTR uri{};view->get_Source(&uri);const bool allowed=uri&&browserAutomationAllowed(uri,options.fixtureOrigin);CoTaskMemFree(uri);
        if(!allowed){reply(request,false,"navigation_blocked");return;}
        std::wstring script;
        if(action=="plugin_snapshot"){
            script=L"(()=>{const text=document.getElementById('nebula-recruitment-snapshot')?.textContent;if(!text||text.length>40000)return {available:false};try{return JSON.parse(text)}catch{return {available:false}}})()";
        }else if(action=="plugin_start"||action=="plugin_filtered"||action=="plugin_watch"||action=="plugin_validate"||action=="plugin_preview"||action=="plugin_search"||action=="plugin_messages"||action=="plugin_pause"){
            if(!extension.value){reply(request,false,"extension_unavailable");return;}
            if(!extensionBound){reply(request,false,"application_not_ready");return;}
            pending=request;const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);
            const bool original=action=="plugin_start"||action=="plugin_filtered"||action=="plugin_watch"||action=="plugin_validate";
            channel->invoke(original?"automation":"preview",boost::json::object{{"mode",action.substr(7)}},[weak,request,ticket,action](bool ok,boost::json::value value){
                if(const auto s=weak.lock();s&&s->current()&&s->generation==ticket&&s->pending==request){s->pending.clear();if(ok&&readResultValid(action,value))s->reply(request,true,"read_complete",std::move(value));else s->reply(request,false,"read_failed");}
            });return;
        }else if(action=="plugin_status"){
            script=L"(()=>({panel:!!document.getElementById('cpp-helper-root'),ready:document.getElementById('nebula-recruitment-state')?.dataset.ready==='true',failed:document.getElementById('nebula-recruitment-state')?.dataset.ready==='false',stage:document.getElementById('nebula-recruitment-state')?.dataset.stage||'absent'";
            if(!options.fixtureOrigin.empty())script+=L",fixtureWitness:document.getElementById('nebula-fixture-witness')?.dataset.reused==='true',fixtureWritten:document.getElementById('nebula-fixture-witness')?.dataset.written==='true',fixtureEffects:Number(document.getElementById('fixture-effects')?.dataset.sends||0)";
            script+=L"}))()";
        }else{
        std::ifstream input(options.adapter,std::ios::binary);
        if(!input||std::filesystem::file_size(options.adapter)>65536){reply(request,false,"adapter_missing");return;}
        const std::string adapter((std::istreambuf_iterator<char>(input)),{});
        script=wide("(()=>{\n"+adapter+"\nreturn globalThis.NebulaBossAdapter.read("+boost::json::serialize(boost::json::value(action))+");})()");
        }
        pending=request;const auto ticket=generation;deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);
        const std::weak_ptr<State> weak=shared_from_this();
        auto*handler=new Callback<ICoreWebView2ExecuteScriptCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2ExecuteScriptCompletedHandler,[weak,ticket,request,action](HRESULT hr,LPCWSTR result){
            if(auto s=weak.lock();s&&s->generation==ticket&&s->pending==request){
                s->pending.clear();
                if(!s->current()){s->close();return S_OK;}
                if(FAILED(hr)||!result||wcsnlen(result,65537)>65536){s->reply(request,false,"read_failed");return S_OK;}
                const auto encoded=narrow(result);if(encoded.size()>65536){s->reply(request,false,"read_failed");return S_OK;}
                boost::system::error_code error;auto value=boost::json::parse(encoded,error);
                if(error||!readResultValid(action,value))s->reply(request,false,"read_failed");
                else if(action=="plugin_snapshot")s->reply(request,true,"read_complete",boost::json::object{{"nativePluginSnapshot",true},{"ownerKey",sha256(s->owner.site+"\n"+s->owner.account)},{"snapshot",std::move(value)}});
                else if(action=="plugin_status"){auto status=s->extensionStatus();status.as_object()["pageHint"]=std::move(value);s->reply(request,true,"read_complete",std::move(status));}
                else s->reply(request,true,"read_complete",std::move(value));
            }return S_OK;});
        const auto hr=view->ExecuteScript(script.c_str(),handler);handler->Release();
        if(FAILED(hr)){pending.clear();reply(request,false,"read_failed");}
    }
    RecruitmentBinding binding()const{return {sha256(owner.site+"\n"+owner.account),session,generation};}
    static std::int64_t seconds(){return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();}
    #include "GreetingWorkflow.ipp"
    void applicationReply(const std::string&request,const char*state,boost::json::value proposal={},std::string note={}){
        auto visible=proposal.is_null()?proposal:RecruitmentApproval::publicView(proposal);
        if(!proposal.is_null()&&string(proposal.as_object(),"state")=="pending"){
            const auto&row=proposal.as_object();const auto*epoch=row.if_contains("epoch"),*expires=row.if_contains("expires");
            if(string(row,"session")!=session||!epoch||!epoch->is_number()||epoch->to_number<std::uint64_t>()!=generation||!expires||!expires->is_int64()||expires->as_int64()<seconds()){visible.as_object()["state"]="stale";visible.as_object().erase("nonce");}
        }
        reply(request,true,state,boost::json::object{{"nativeRecruitment",true},{"ownerKey",sha256(owner.site+"\n"+owner.account)},{"proposal",std::move(visible)},{"note",std::move(note)}});
    }
    void application(const std::string&request,const std::string&action,const boost::json::object&packet){
        if(greetings&&greetings->active()){reply(request,false,"busy");return;}
        if(!view.value||!ready||!current()||!automationPage()||!channel||!channel->available()||!extensionBound){reply(request,false,"application_not_ready");return;}
        const auto scope=binding();const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();
        if(action=="application_cancel"){
            const auto id=string(packet,"id");std::string execution;try{execution=string(approvals.inspect(id,scope).as_object(),"nonce");approvals.cancel(id,scope);}catch(...){reply(request,false,"application_error");return;}
            channel->invoke("cancel",boost::json::object{{"id",execution}},[](bool,boost::json::value){});
            try{applicationReply(request,"application_cancelled",approvals.inspect(id,scope),"已停止后续动作；若已点击发送，请核对网站记录。");}catch(...){reply(request,false,"application_storage_error");}return;
        }
        if(!pending.empty()||!writeId.empty()){reply(request,false,"busy");return;}
        if(action=="application_inspect"){try{applicationReply(request,"application_result",approvals.inspect(string(packet,"id"),scope));}catch(...){reply(request,false,"application_error");}return;}
        pending=request;deadline=std::chrono::steady_clock::now()+std::chrono::seconds(15);
        if(action=="application_propose"){
            boost::json::object arguments;try{const auto*a=packet.if_contains("arguments");if(!a||!a->is_object())throw std::runtime_error("Missing proposal");arguments=RecruitmentApproval::validateDraft(a->as_object());if(string(arguments,"kind")=="greeting")throw std::runtime_error("Use batch confirmation");}catch(...){pending.clear();reply(request,false,"application_invalid");return;}
            channel->invoke("prepare",arguments,[weak,request,ticket,scope,arguments](bool ok,boost::json::value result)mutable{
                auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||s->pending!=request)return;s->pending.clear();
                if(!ok||!result.is_object()){s->reply(request,false,"application_error");return;}const auto&o=result.as_object();const auto*r=o.if_contains("ready");
                if(!r||!r->is_bool()||!r->as_bool()){s->applicationReply(request,"application_manual_required",{},string(o,"note").substr(0,640));return;}
                const auto digest=string(o,"contextDigest");if(digest.size()!=64||digest.find_first_not_of("0123456789abcdef")!=std::string::npos){s->reply(request,false,"application_error");return;}
                arguments["contextDigest"]=digest;try{s->applicationReply(request,"application_proposed",s->approvals.propose(arguments,scope,seconds()));}catch(...){s->reply(request,false,"application_storage_error");}
            });return;
        }
        if(action!="application_confirm"){pending.clear();reply(request,false,"unsupported_action");return;}
        const auto id=string(packet,"id"),digest=string(packet,"digest"),nonce=string(packet,"nonce");boost::json::value proposal;
        try{proposal=approvals.inspect(id,scope);}catch(...){pending.clear();reply(request,false,"application_invalid");return;}
        if(string(proposal.as_object(),"state")!="pending"){pending.clear();applicationReply(request,"application_result",proposal,"该动作已有记录，不会自动重试。");return;}
        const auto arguments=proposal.as_object().at("arguments").as_object();
        if(string(arguments,"kind")=="greeting"){pending.clear();reply(request,false,"application_invalid");return;}
        channel->invoke("prepare",arguments,[weak,request,ticket,scope,id,digest,nonce,arguments](bool ok,boost::json::value check){
            auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||s->pending!=request)return;
            const auto*r=check.is_object()?check.as_object().if_contains("ready"):nullptr;
            if(!ok||!r||!r->is_bool()||!r->as_bool()){s->pending.clear();s->applicationReply(request,"application_manual_required",{},check.is_object()?string(check.as_object(),"note").substr(0,640):"重新核对失败，未执行。");return;}
            try{
                const auto claim=s->approvals.claim(id,digest,nonce,scope,seconds()).as_object();if(!claim.at("claimed").as_bool()){s->pending.clear();s->applicationReply(request,"application_result",claim.at("proposal"));return;}
                s->writeId=id;s->writeBinding=scope;
            }catch(...){s->pending.clear();s->reply(request,false,"application_confirmation_rejected");return;}
            s->channel->invoke("execute",boost::json::object{{"id",nonce},{"arguments",arguments}},[weak,request,ticket,scope,id](bool ok,boost::json::value result){
                auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||s->pending!=request)return;s->pending.clear();
                const auto*clicked=ok&&result.is_object()?result.as_object().if_contains("clicked"):nullptr;
                const auto outcome=ok&&result.is_object()&&string(result.as_object(),"state")=="observed"?"observed":clicked&&clicked->is_bool()&&!clicked->as_bool()&&string(result.as_object(),"state")=="blocked"?"not_sent":"uncertain";
                const auto note=ok&&result.is_object()?string(result.as_object(),"note").substr(0,640):"网站执行结果未知，需人工核对；不会自动重试。";
                try{s->approvals.finish(id,scope,outcome,note);}catch(...){}s->writeId.clear();
                try{s->applicationReply(request,"application_finished",s->approvals.inspect(id,scope));}catch(...){s->reply(request,false,"application_storage_error");}
            });
        });
    }
    void receive(std::wstring_view source,std::string_view message){
        if(!source.starts_with(options.trustedOrigin+L"/")||message.size()>16384)return;
        boost::system::error_code error;const auto packet=boost::json::parse(message,error);
        if(error||!packet.is_object())return;const auto&object=packet.as_object();
        if(string(object,"type")!="nebula-browser-command")return;
        const auto request=string(object,"requestId"),action=string(object,"action");
        if(!browserRequestIdValid(request))return;
        if(!browserCommandAllowed(action)){reply(request,false,"unsupported_action");return;}
        if(action!="bounds"&&action!="plugin_snapshot"&&action!="plugin_status"&&action!="plugin_catalog")record("command",{{"action",action}});
        if(!session.empty()&&!current())close();
        if(action.starts_with("greeting_")){if(action=="greeting_prepare"&&deferExecution(request,action,object))return;greetingCommand(request,action,object);return;}
        if(action=="navigate"||action=="back"||action=="forward"||action=="reload"||action=="stop"||action=="plugin_disable"||action=="plugin_enable")stopGreetings("手动浏览或助手切换已停止本批后续首联；已处理记录保留。");
        if(greetings&&greetings->active()&&(action=="plugin_start"||action=="plugin_filtered"||action=="plugin_watch"||action=="plugin_validate"||action=="plugin_search"||action=="plugin_preview"||action=="plugin_messages"||action=="plugin_pause")){reply(request,false,"busy");return;}
        if(action=="plugin_enable"||action=="plugin_disable"){toggleExtension(request,action=="plugin_enable");return;}
        if(action.starts_with("application_")){if(!deferExecution(request,action,object))application(request,action,object);return;}
        if(action=="plugin_start"||action=="plugin_filtered"||action=="plugin_watch"||action=="plugin_validate"||action=="plugin_search"||action=="plugin_preview"||action=="plugin_messages"||action=="plugin_pause"){if(deferExecution(request,action,object))return;}
        if(action=="open"){std::wstring target;try{target=wide(string(object,"url"));}catch(...){reply(request,false,"navigation_blocked");return;}open(request,std::move(target));return;}
        if(action=="close"){close();reply(request,true,"closed");return;}
        if(action=="bounds"){
            double values[4];const char*names[]={"x","y","width","height"};
            for(int i=0;i<4;++i){const auto*p=object.if_contains(names[i]);if(!p||!p->is_number()){reply(request,false,"invalid_bounds");return;}values[i]=p->to_number<double>();if(!std::isfinite(values[i])||values[i]<0||values[i]>1){reply(request,false,"invalid_bounds");return;}}
            if(values[0]+values[2]>1.001||values[1]+values[3]>1.001){reply(request,false,"invalid_bounds");return;}
            x=values[0];y=values[1];width=values[2];height=values[3];show=width>0&&height>0;resize();reply(request,true,"bounds_updated");return;
        }
        if(!view.value||!current()){reply(request,false,"not_ready");return;}
        if(action=="navigate"){navigateCommand(request,object);return;}
        if(action=="browser_info"){reply(request,true,"browser_info",browserInfo());return;}
        if(action=="stop"){if(!writeId.empty()){reply(request,false,"busy");return;}view->Stop();invalidate("cancelled");if(channel)channel->navigate();navigating=false;opening=false;ready=painted;reply(request,true,"navigation_stopped");publishBrowserInfo();return;}
        if(action=="back"||action=="forward"){if(!writeId.empty()){reply(request,false,"busy");return;}BOOL can{};if(action=="back")view->get_CanGoBack(&can);else view->get_CanGoForward(&can);if(can){if(action=="back")view->GoBack();else view->GoForward();}reply(request,true,can?"navigating":"ready");}
        else if(action=="reload"){if(!writeId.empty()){reply(request,false,"busy");return;}view->Reload();reply(request,true,"navigating");}
        else read(request,action,object);
    }
    void tick(){
        if(!session.empty()&&!current()){close();return;}
        if(channel)channel->tick();
        bindExtension();
        greetingTick();
        if((opening||navigating||!pending.empty())&&std::chrono::steady_clock::now()>deadline){
            if(!writeId.empty())fail({},"application_uncertain");else if(opening||!ready)fail({},"navigation_timeout");else invalidate("read_timeout");
        }
    }
};
#include "BrowserEnvironments.ipp"
EmbeddedBrowserHost::EmbeddedBrowserHost(Options options):pool_(std::make_shared<Pool>(std::move(options))){pool_->createState("default");}
EmbeddedBrowserHost::~EmbeddedBrowserHost(){close();}
void EmbeddedBrowserHost::receive(std::wstring_view source,std::string_view message){pool_->receive(source,message);}
void EmbeddedBrowserHost::tick(){pool_->tick();}
void EmbeddedBrowserHost::resize(){pool_->resize();}
void EmbeddedBrowserHost::close(){pool_->close();}
void EmbeddedBrowserHost::workspaceVisible(bool visible){pool_->workspaceVisible(visible);}
}
