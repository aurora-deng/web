#include "DesktopShell.h"
#include "client/companion/ProxyServer/ProxyServer.h"
#include "client/companion/SingleInstance/SingleInstance.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <windows.h>
#include <shellapi.h>
#include <algorithm>
#include <atomic>
#include <fstream>
#include <memory>
#include <functional>
#include <thread>
#include <stdexcept>
#include <boost/json.hpp>
#ifdef NEBULA_HAS_WEBVIEW2
#include <WebView2.h>
#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
namespace nebula::client {
namespace {
constexpr UINT notify=WM_APP+10,finished=WM_APP+11;
template<class T> struct Com {
    T* value{};~Com(){reset();}T* operator->()const{return value;}
    void reset(){if(value){value->Release();value=nullptr;}}
};
template<class Interface,class... Args> class Callback final:public Interface {
    std::atomic<ULONG> references_{1};GUID id_{};std::function<HRESULT(Args...)> call_;
public:
    Callback(const wchar_t* id,std::function<HRESULT(Args...)> call):call_(std::move(call)){CLSIDFromString(id,&id_);}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** out)override{
        if(!out)return E_POINTER;*out=nullptr;
        if(IsEqualIID(id,IID_IUnknown)||IsEqualIID(id,id_)){*out=static_cast<Interface*>(this);AddRef();return S_OK;}
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return ++references_;}
    ULONG STDMETHODCALLTYPE Release()override{const auto n=--references_;if(!n)delete this;return n;}
    HRESULT STDMETHODCALLTYPE Invoke(Args... args)override{try{return call_(args...);}catch(...){return E_FAIL;}}
};
struct Desktop:std::enable_shared_from_this<Desktop> {
    HWND window{};HMODULE loader{};ProxyServer& proxy;SingleInstance& instance;
    std::filesystem::path data;std::wstring origin;Com<ICoreWebView2Controller> controller;Com<ICoreWebView2Controller3> scaling;Com<ICoreWebView2> view;
    EventRegistrationToken navigation{},completion{},newWindow{},webMessage{};bool closing{},runtimeAvailable{},hasTray{};
    std::unique_ptr<EmbeddedBrowserHost> browser;
    Com<ICoreWebView2Environment> environment;Com<ICoreWebView2Controller>careerController;Com<ICoreWebView2Controller3>careerScaling;Com<ICoreWebView2>careerView;
    EventRegistrationToken careerNavigation{},careerCompletion{},careerMessage{},careerPopup{};bool careerActive{},careerWanted{},careerCreating{};std::wstring careerTarget;BrowserIdentity careerOwner;
    std::wstring error=L"正在加载桌面界面…";
    Desktop(ProxyServer& p,SingleInstance& i,std::filesystem::path d):proxy(p),instance(i),data(std::move(d)){
        const auto url=proxy.launchUrl();origin=std::wstring(url.begin(),url.begin()+url.find('/',7));
    }
    ~Desktop(){close();if(loader)FreeLibrary(loader);}
    void status(const char* state) {
        std::ofstream out(data/L"desktop-status.json",std::ios::binary|std::ios::trunc);
        double raster=1.0,zoom=1.0;
        if(scaling.value)scaling->get_RasterizationScale(&raster);
        if(controller.value)controller->get_ZoomFactor(&zoom);
        const auto aware=GetAwarenessFromDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
        out<<"{\"state\":\""<<state<<"\",\"runtimeAvailable\":"<<(runtimeAvailable?"true":"false")
           <<",\"dpi\":"<<GetDpiForWindow(window)<<",\"dpiAwareness\":"<<aware
           <<",\"rasterizationScale\":"<<raster<<",\"zoomFactor\":"<<zoom<<"}";
    }
    void fail(const wchar_t* message,const char* state){error=message;status(state);InvalidateRect(window,nullptr,TRUE);}
    void show(){ShowWindow(window,SW_RESTORE);SetForegroundWindow(window);auto*active=careerActive?careerController.value:controller.value;if(active)active->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);status("activated");}
    void resize(){RECT r{};GetClientRect(window,&r);if(controller.value)controller->put_Bounds(r);if(careerController.value)careerController->put_Bounds(r);if(browser)browser->resize();}
    void close(){if(closing)return;closing=true;proxy.observeShutdown("desktop-close-begin");browser.reset();releaseCareer();if(view.value){view->remove_NavigationStarting(navigation);view->remove_NavigationCompleted(completion);view->remove_NewWindowRequested(newWindow);view->remove_WebMessageReceived(webMessage);}proxy.observeShutdown("desktop-primary-close");if(controller.value)controller->Close();view.reset();scaling.reset();controller.reset();environment.reset();proxy.observeShutdown("desktop-close-complete");}
    bool local(const std::wstring& uri)const{return uri.starts_with(origin+L"/");}
    #include "CareerWorkspace.ipp"
    void attach(ICoreWebView2Controller* created) {
        if(closing||!IsWindow(window)){created->Close();return;}
        created->AddRef();controller.value=created;
        if(SUCCEEDED(created->QueryInterface(IID_ICoreWebView2Controller3,reinterpret_cast<void**>(&scaling.value)))){
            // Bounds are physical client pixels; WebView tracks each monitor's DPI.
            scaling->put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE_USE_RAW_PIXELS);
            scaling->put_ShouldDetectMonitorScaleChanges(TRUE);
        }
        if(FAILED(controller->get_CoreWebView2(&view.value))||!view.value){fail(L"无法创建桌面页面。","controller_failed");return;}
        resize();
        ICoreWebView2Settings* settings{};if(SUCCEEDED(view->get_Settings(&settings))){settings->put_AreDevToolsEnabled(FALSE);settings->put_AreDefaultContextMenusEnabled(FALSE);settings->Release();}
        const std::weak_ptr<Desktop> weak=shared_from_this();
        wchar_t executable[32768]{};GetModuleFileNameW(nullptr,executable,32768);
        browser=std::make_unique<EmbeddedBrowserHost>(EmbeddedBrowserHost::Options{
            window,loader,data,std::filesystem::path(executable).parent_path()/L"browser-runtime/BossAdapter.js",origin,
            [weak](){if(auto s=weak.lock())return s->proxy.browserIdentity();return BrowserIdentity{};},
            [weak](const std::string&json){if(auto s=weak.lock();s&&!s->closing&&s->view.value){
                const auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,json.data(),static_cast<int>(json.size()),nullptr,0);
                if(n>0){std::wstring text(n,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,json.data(),static_cast<int>(json.size()),text.data(),n);auto*target=s->careerView.value?s->careerView.value:s->view.value;target->PostWebMessageAsJson(text.c_str());}
            }},{},std::filesystem::path(executable).parent_path()/L"browser-runtime/RecruitmentExtension",false,true,{}});
        browser->workspaceVisible(false);
        auto* message=new Callback<ICoreWebView2WebMessageReceivedEventHandler,ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs*>(L"{57213f19-00e6-49fa-8e07-898ea01ecbd2}",[weak](auto* sender,auto* args){
            if(auto s=weak.lock();s&&!s->closing&&sender==s->view.value&&s->browser){
                LPWSTR source{},raw{};args->get_Source(&source);args->get_WebMessageAsJson(&raw);
                if(source&&raw&&s->local(source)&&wcsnlen(raw,4097)<=4096){
                    const auto n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,nullptr,0,nullptr,nullptr);
                    if(n>0&&n<=4097){std::string json(n,'\0');WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,json.data(),n,nullptr,nullptr);json.pop_back();if(!s->workspaceMessage(json))s->browser->receive(source,json);}
                }CoTaskMemFree(source);CoTaskMemFree(raw);
            }return S_OK;});
        view->add_WebMessageReceived(message,&webMessage);message->Release();
        auto* nav=new Callback<ICoreWebView2NavigationStartingEventHandler,ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs*>(L"{9adbe429-f36d-432b-9ddc-f8881fbd76e3}",[weak](auto*,auto* args){
            if(auto s=weak.lock()){LPWSTR uri{};args->get_Uri(&uri);const std::wstring target=uri?uri:L"";CoTaskMemFree(uri);if(!s->local(target))args->put_Cancel(TRUE);else if(s->careerUrl(target)){args->put_Cancel(TRUE);s->openCareer(target);}else{s->careerWanted=false;s->presentCareer(false);}}return S_OK;});
        view->add_NavigationStarting(nav,&navigation);nav->Release();
        auto* done=new Callback<ICoreWebView2NavigationCompletedEventHandler,ICoreWebView2*,ICoreWebView2NavigationCompletedEventArgs*>(L"{d33a35bf-1c49-4f98-93ab-006e0533fe1c}",[weak](auto*,auto* args){
            if(auto s=weak.lock()){BOOL ok{};args->get_IsSuccess(&ok);s->status(ok?"ready":"navigation_failed");}return S_OK;});
        view->add_NavigationCompleted(done,&completion);done->Release();
        auto* popup=new Callback<ICoreWebView2NewWindowRequestedEventHandler,ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs*>(L"{d4c185fe-c81c-4989-97af-2d3fa7ab5651}",[weak](auto*,auto* args){
            args->put_Handled(TRUE);if(auto s=weak.lock()){LPWSTR uri{};args->get_Uri(&uri);BOOL gesture{};args->get_IsUserInitiated(&gesture);
                if(uri&&gesture&&std::wstring_view(uri).starts_with(L"https://"))ShellExecuteW(s->window,L"open",uri,nullptr,nullptr,SW_SHOWNORMAL);CoTaskMemFree(uri);}return S_OK;});
        view->add_NewWindowRequested(popup,&newWindow);popup->Release();
        const auto url=proxy.launchUrl();const std::wstring wide(url.begin(),url.end());view->Navigate(wide.c_str());
    }
    void start() {
        createPrivateDirectory(data/L"webview");
        wchar_t executable[32768]{};GetModuleFileNameW(nullptr,executable,32768);
        loader=LoadLibraryExW((std::filesystem::path(executable).parent_path()/L"WebView2Loader.dll").c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
        if(!loader){fail(L"缺少已登记的 WebView2 Loader，请重新构建桌面版。","loader_missing");return;}
        using Available=HRESULT(STDAPICALLTYPE*)(PCWSTR,LPWSTR*);
        using Create=HRESULT(STDAPICALLTYPE*)(PCWSTR,PCWSTR,ICoreWebView2EnvironmentOptions*,ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*);
        const auto available=reinterpret_cast<Available>(GetProcAddress(loader,"GetAvailableCoreWebView2BrowserVersionString"));
        const auto create=reinterpret_cast<Create>(GetProcAddress(loader,"CreateCoreWebView2EnvironmentWithOptions"));
        LPWSTR version{};runtimeAvailable=available&&SUCCEEDED(available(nullptr,&version));CoTaskMemFree(version);
        if(!runtimeAvailable||!create){fail(L"未检测到 WebView2 Runtime。请按微软官方指引安装后重试；不会自动安装。","runtime_missing");return;}
        const auto self=shared_from_this();
        auto* handler=new Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,HRESULT,ICoreWebView2Environment*>(L"{4e8a3389-c9d8-4bd2-b6b5-124fee6cc14d}",[self](HRESULT hr,auto* environment){
            if(self->closing)return S_OK;if(FAILED(hr)||!environment){self->fail(L"WebView2 环境初始化失败。","environment_failed");return S_OK;}environment->AddRef();self->environment.value=environment;
            auto* next=new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>(L"{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}",[self](HRESULT code,auto* control){
                if(self->closing)return S_OK;
                if(SUCCEEDED(code)&&control)self->attach(control);else self->fail(L"桌面窗口初始化失败。","controller_failed");return S_OK;});
            const auto code=environment->CreateCoreWebView2Controller(self->window,next);next->Release();
            if(FAILED(code))self->fail(L"桌面窗口初始化失败。","controller_failed");return S_OK;
        });
        const auto result=create(nullptr,(data/L"webview").c_str(),nullptr,handler);handler->Release();
        if(FAILED(result))fail(L"无法创建 WebView2 环境。","environment_failed");
    }
};
LRESULT CALLBACK procedure(HWND window,UINT message,WPARAM w,LPARAM l) {
    if(message==WM_NCCREATE)SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto* s=reinterpret_cast<Desktop*>(GetWindowLongPtrW(window,GWLP_USERDATA));if(!s)return DefWindowProcW(window,message,w,l);
    if(message==WM_SIZE){s->resize();return 0;}
    if(message==WM_DPICHANGED){
        const auto* suggested=reinterpret_cast<const RECT*>(l);
        SetWindowPos(window,nullptr,suggested->left,suggested->top,suggested->right-suggested->left,suggested->bottom-suggested->top,SWP_NOZORDER|SWP_NOACTIVATE);
        if(s->controller.value)s->controller->NotifyParentWindowPositionChanged();
        if(s->careerController.value)s->careerController->NotifyParentWindowPositionChanged();
        s->resize();s->status("dpi_changed");return 0;
    }
    if(message==WM_MOVE){if(s->controller.value)s->controller->NotifyParentWindowPositionChanged();if(s->careerController.value)s->careerController->NotifyParentWindowPositionChanged();if(s->browser)s->browser->resize();}
    if(message==WM_CLOSE){if(s->hasTray)ShowWindow(window,SW_HIDE);else s->proxy.stop();return 0;}
    if(message==WM_TIMER){if(s->instance.consumeActivation())s->show();s->checkCareerOwner();if(s->browser)s->browser->tick();return 0;}
    if(message==WM_PAINT){PAINTSTRUCT p{};const auto dc=BeginPaint(window,&p);RECT r{};GetClientRect(window,&r);r.left+=28;r.top+=28;DrawTextW(dc,s->error.c_str(),-1,&r,DT_WORDBREAK);EndPaint(window,&p);return 0;}
    if(message==notify&&l==WM_LBUTTONDBLCLK){s->show();return 0;}
    if(message==notify&&l==WM_RBUTTONUP){const auto menu=CreatePopupMenu();AppendMenuW(menu,MF_STRING,1,L"打开 NEBULA");AppendMenuW(menu,MF_STRING,2,L"设置");AppendMenuW(menu,MF_STRING,3,L"退出");POINT p{};GetCursorPos(&p);SetForegroundWindow(window);const auto chosen=TrackPopupMenu(menu,TPM_RETURNCMD,p.x,p.y,0,window,nullptr);DestroyMenu(menu);if(chosen==1||chosen==2)s->show();if(chosen==2&&s->view.value)s->view->Navigate((s->origin+L"/me/settings").c_str());if(chosen==3)s->proxy.stop();return 0;}
    if(message==finished){s->close();DestroyWindow(window);PostQuitMessage(0);return 0;}
    return DefWindowProcW(window,message,w,l);
}
}
void runDesktopShell(ProxyServer& proxy,const std::filesystem::path& data,SingleInstance& instance) {
    const auto initialized=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
    if(FAILED(initialized))throw std::runtime_error("无法初始化桌面 COM 线程");
    struct Apartment{~Apartment(){CoUninitialize();}} apartment;
    WNDCLASSW type{};type.lpfnWndProc=procedure;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"NebulaDesktopWindow";type.hbrBackground=reinterpret_cast<HBRUSH>(COLOR_WINDOW+1);type.hCursor=LoadCursorW(nullptr,MAKEINTRESOURCEW(32512));
    RegisterClassW(&type);auto state=std::make_shared<Desktop>(proxy,instance,data);
    state->window=CreateWindowExW(0,type.lpszClassName,L"NEBULA",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,CW_USEDEFAULT,CW_USEDEFAULT,1200,820,nullptr,nullptr,type.hInstance,state.get());
    if(!state->window)throw std::runtime_error("无法创建桌面窗口");
    const auto dpi=GetDpiForWindow(state->window);
    MONITORINFO monitor{sizeof(MONITORINFO)};
    if(GetMonitorInfoW(MonitorFromWindow(state->window,MONITOR_DEFAULTTONEAREST),&monitor)){
        const auto margin=MulDiv(24,dpi,96);
        const auto width=std::min<LONG>(MulDiv(1200,dpi,96),monitor.rcWork.right-monitor.rcWork.left-2*margin);
        const auto height=std::min<LONG>(MulDiv(820,dpi,96),monitor.rcWork.bottom-monitor.rcWork.top-2*margin);
        SetWindowPos(state->window,nullptr,monitor.rcWork.left+(monitor.rcWork.right-monitor.rcWork.left-width)/2,
            monitor.rcWork.top+(monitor.rcWork.bottom-monitor.rcWork.top-height)/2,width,height,SWP_NOZORDER|SWP_NOACTIVATE);
    }
    NOTIFYICONDATAW icon{};icon.cbSize=sizeof(icon);icon.hWnd=state->window;icon.uID=1;icon.uFlags=NIF_ICON|NIF_TIP|NIF_MESSAGE;icon.uCallbackMessage=notify;icon.hIcon=LoadIconW(nullptr,MAKEINTRESOURCEW(32512));lstrcpynW(icon.szTip,L"NEBULA",128);
    const bool tray=state->hasTray=Shell_NotifyIconW(NIM_ADD,&icon);ShowWindow(state->window,SW_SHOWNORMAL);SetTimer(state->window,1,200,nullptr);
    state->status("starting");state->start();std::exception_ptr failure;
    std::jthread worker([&]{try{proxy.run();}catch(...){failure=std::current_exception();}PostMessageW(state->window,finished,0,0);});
    MSG message{};while(GetMessageW(&message,nullptr,0,0)>0){TranslateMessage(&message);DispatchMessageW(&message);}
    proxy.stop();worker.join();if(tray)Shell_NotifyIconW(NIM_DELETE,&icon);state->close();UnregisterClassW(type.lpszClassName,type.hInstance);
    if(failure)std::rethrow_exception(failure);
}
}
#else
namespace nebula::client {void runDesktopShell(ProxyServer&,const std::filesystem::path&,SingleInstance&){throw std::runtime_error("桌面窗口需要已批准的 WebView2 SDK，请使用 --ui console 或重新构建");}}
#endif
