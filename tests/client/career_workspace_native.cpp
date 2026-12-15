// Actual DesktopShell and WebView2 lifetime, with only synthetic loopback services.
#include "client/companion/ProxyServer/ProxyServer.h"
#include "client/companion/SingleInstance/SingleInstance.h"
#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
#include <atomic>
#include <fstream>
namespace nebula::client {
struct CareerFixtureProxy{
    std::string url;BrowserIdentity identity{"synthetic-site","synthetic-owner",1};
    std::string launchUrl()const{return url;}
    BrowserIdentity browserIdentity()const{return identity;}
    void run(){}void stop(){}
};
struct CareerFixtureInstance{bool consumeActivation(){return false;}};
static std::wstring fixtureSite;static std::filesystem::path fixtureAdapter;
struct CareerFixtureBrowser{
    using Options=EmbeddedBrowserHost::Options;std::unique_ptr<EmbeddedBrowserHost>host;
    explicit CareerFixtureBrowser(Options options){options.fixtureOrigin=fixtureSite;options.fixtureBrowseOrigin=options.trustedOrigin;options.adapter=fixtureAdapter;options.extension.clear();host=std::make_unique<EmbeddedBrowserHost>(std::move(options));}
    void receive(std::wstring_view source,std::string_view message){host->receive(source,message);}
    void tick(){host->tick();}void resize(){host->resize();}void close(){host->close();}void workspaceVisible(bool v){host->workspaceVisible(v);}
};
}
#define ProxyServer CareerFixtureProxy
#define SingleInstance CareerFixtureInstance
#define EmbeddedBrowserHost CareerFixtureBrowser
#include "client/companion/DesktopShell/DesktopShell.cpp"
#undef ProxyServer
#undef SingleInstance
#undef EmbeddedBrowserHost
int wmain(int argc,wchar_t**argv){
    using namespace nebula::client;if(argc!=6)return 2;
    fixtureSite=argv[2];fixtureAdapter=argv[3];const std::filesystem::path data=argv[4];createPrivateDirectory(data);
    const std::wstring start=argv[1];CareerFixtureProxy proxy{std::string(start.begin(),start.end())};CareerFixtureInstance instance;
    if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)))return 3;
    WNDCLASSW type{};type.lpfnWndProc=procedure;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"NebulaCareerFixture";RegisterClassW(&type);
    auto shell=std::make_shared<Desktop>(proxy,instance,data);shell->window=CreateWindowExW(0,type.lpszClassName,L"Synthetic career persistence",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,0,0,1050,760,nullptr,nullptr,type.hInstance,shell.get());
    ShowWindow(shell->window,SW_SHOWNOACTIVATE);SetTimer(shell->window,1,100,nullptr);shell->start();
    const auto expires=GetTickCount64()+30000;MSG msg{};const auto stop=data/L"fixture-finished";
    while(!std::filesystem::exists(stop)&&GetTickCount64()<expires){while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}Sleep(10);}
    const bool completed=std::filesystem::exists(stop),resident=shell->careerView.value&&shell->careerActive;
    proxy.identity.epoch++;shell->checkCareerOwner();const bool discarded=!shell->careerView.value&&!shell->careerActive;
    boost::json::object result{{"passed",completed&&resident&&discarded},{"residentCareer",resident},{"accountChangeDiscarded",discarded},{"externalNetwork",false}};
    shell->close();DestroyWindow(shell->window);shell.reset();UnregisterClassW(type.lpszClassName,type.hInstance);CoUninitialize();std::ofstream(argv[5])<<boost::json::serialize(result);
    return result.at("passed").as_bool()?0:1;
}
