#include "client/companion/ProxyServer/ProxyServer.h"
#include "client/assistant/LocalAssistantService/LocalAssistantService.h"
#include "client/storage/CredentialVault/CredentialVault.h"
#include "client/companion/ClientOptions/ClientOptions.h"
#include "client/companion/ClientRuntime/ClientRuntime.h"
#include "client/companion/ClientVersion/ClientVersion.h"
#include "client/companion/TrayShell/TrayShell.h"
#include "client/companion/DesktopShell/DesktopShell.h"
#include "client/companion/SingleInstance/SingleInstance.h"
#include <windows.h>
#include <array>
#include <iostream>
#include <mutex>
#include <memory>
#include <thread>
#include <fstream>
#include "client/storage/WindowsProtection/WindowsProtection.h"
using namespace nebula::client;
namespace {
std::mutex runningMutex;ProxyServer* running{};
BOOL WINAPI interrupt(DWORD event) {
    if(event!=CTRL_C_EVENT && event!=CTRL_BREAK_EVENT && event!=CTRL_CLOSE_EVENT)return FALSE;
    std::lock_guard lock(runningMutex);if(running)running->stop();return TRUE;
}
struct ConsoleHandler {
    explicit ConsoleHandler(ProxyServer& proxy) { std::lock_guard lock(runningMutex);running=&proxy;SetConsoleCtrlHandler(interrupt,TRUE); }
    ~ConsoleHandler() { std::lock_guard lock(runningMutex);running=nullptr;SetConsoleCtrlHandler(interrupt,FALSE); }
};
}
int wmain(int argc,wchar_t**argv){SetConsoleOutputCP(CP_UTF8);try{
    const ClientOptions args(argc,argv);
    if(args.version()){std::cout<<clientVersion<<'\n';return 0;}
    if(args.help()){std::cout<<"NEBULA Companion "<<clientVersion<<"\n--data-dir <absolute directory> --frontend <directory>\n"
        "--port <1024..65535> fixes the port; omitted: 18091..18100\n--ui console|tray|desktop (default console)\n"
        "--desktop-scope user|profile (desktop only; default user, explicit isolated private profiles)\n"
        "--python <existing absolute Python.exe> enables the packaged MCP runtime\n--mcp-config <approved absolute registry.json> adds optional registered services\n"
        "Use the packaged run_desktop.py to validate the runtime and forward Python.\n"
        "--server <host> --tls-port <port> --certificate-sha256 <fingerprint>\nNo model downloads, registration or automatic startup.\n";return 0;}
    auto ascii=[&](const wchar_t*key,std::string fallback={}){return args.ascii(key,std::move(fallback));};
    const bool desktop=args.contains(L"--ui")&&args.at(L"--ui")==L"desktop";
    const bool isolated=desktop&&args.contains(L"--desktop-scope")&&args.at(L"--desktop-scope")==L"profile";
    std::unique_ptr<SingleInstance> instance;
    if(desktop&&!isolated){instance=std::make_unique<SingleInstance>();if(instance->existing())return 0;}
    if(!args.contains(L"--data-dir")||!args.contains(L"--frontend"))throw std::runtime_error("请指定 --data-dir 私人资料绝对目录 与 --frontend 前端目录；不会自动选择系统安装位置");
    auto port=[&](const wchar_t*key,unsigned short fallback){return args.port(key,fallback);};
    const auto localPort=port(L"--port",18091);
    ServerTrust trust{ascii(L"--server","localhost"),port(L"--tls-port",18443),ascii(L"--certificate-sha256")};trust.connectHost=ascii(L"--connect-host");
    if(!trust.connectHost.empty()&&trust.connectHost!="127.0.0.1")throw std::runtime_error("SSH转发连接地址仅接受127.0.0.1");
    if(!trust.certificateSha256.empty()&&(trust.certificateSha256.size()!=64||trust.certificateSha256.find_first_not_of("0123456789abcdef")!=std::string::npos))throw std::runtime_error("证书指纹需要64位小写SHA-256，首次使用前须自行确认");
    const auto root=std::filesystem::path(args.at(L"--data-dir"));if(!root.is_absolute())throw std::runtime_error("私人资料位置必须是绝对路径");
    const auto marker=root/L"NEBULA_PRIVATE_ROOT";constexpr const char*format="nebula-private-root-v1\n";
    if(root.lexically_normal()==root.root_path())throw std::runtime_error("请为私人资料选择专用子目录，不能使用磁盘根目录");
    if(std::filesystem::exists(root)&&!std::filesystem::is_empty(root)){
        if(!std::filesystem::is_regular_file(marker)||std::filesystem::file_size(marker)>64)throw std::runtime_error("该目录已有其他文件且不是本客户端的私人目录；请选择新的专用目录");
        std::ifstream input(marker,std::ios::binary);if(std::string(std::istreambuf_iterator<char>(input),{})!=format)throw std::runtime_error("私人目录标记不匹配，未修改目录权限");
    }
    createPrivateDirectory(root);if(!std::filesystem::exists(marker)){std::ofstream out(marker,std::ios::binary);out<<format;if(!out)throw std::runtime_error("无法建立私人目录标记");}
    if(isolated){instance=std::make_unique<SingleInstance>(root);if(instance->existing())return 0;}
    ClientRuntime runtime(root);
    UpstreamTransport upstream(trust);CredentialVault vault(root/L"credentials",upstream.origin());
    try{const auto cookie=vault.load();if(!cookie.empty()){upstream.restoreCookie(cookie);ProxyRequest me{client_http::verb::get,"/api/me",11};upstream.request(std::move(me));}}catch(...){upstream.clearCookie();std::cout<<"原会话未恢复，请在网页重新登录。\n";}
    upstream.setCredentialSink([&](const auto&session){vault.save(session);});
    DocumentImport importer(args.contains(L"--python")?std::filesystem::path(args.at(L"--python")):std::filesystem::path{},args.contains(L"--parser")?std::filesystem::path(args.at(L"--parser")):std::filesystem::path{});
    std::array<wchar_t,32768> executable{};
    const auto length=GetModuleFileNameW(nullptr,executable.data(),static_cast<DWORD>(executable.size()));
    const auto ocrScript=length&&length<executable.size() ?
        std::filesystem::path(std::wstring(executable.data(),length)).parent_path()/L"ocr_attachment.ps1" :
        std::filesystem::path{};
    McpConfiguration mcp;
    if(args.contains(L"--python")) mcp.python=args.at(L"--python");
    if(args.contains(L"--mcp-config")) mcp.registry=args.at(L"--mcp-config");
    if(!ocrScript.empty()) mcp.runtimeDirectory=ocrScript.parent_path()/L"mcp-runtime";
    // 先绑定实际端口，再装配工具目标；assistant 比 proxy 后析构，回调不会悬空。
    std::unique_ptr<LocalAssistantService> assistant;
    ProxyServerConfig config{localPort,std::filesystem::path(args.at(L"--frontend"))};config.autoPort=!args.contains(L"--port");
    config.deviceId=runtime.deviceId();
    ProxyServer proxy(config,upstream,[&](const auto&request,const auto&identity){return assistant?assistant->handle(request,identity):localJson(503,{{"message","本机助手尚未就绪。"}});});
    mcp.inspectionOrigin="http://localhost:"+std::to_string(proxy.port());
    assistant=std::make_unique<LocalAssistantService>(root/L"accounts",upstream,std::move(importer),ocrScript,std::move(mcp));
    if(args.contains(L"--stop-file")){
        const auto mutex=std::make_shared<std::mutex>();const auto sequence=std::make_shared<unsigned>(0);
        const auto path=root/L"shutdown-status.json";
        proxy.setShutdownObserver([mutex,sequence,path](const char* phase){
            const std::string value(phase);
            if(value.empty()||value.size()>48||value.find_first_not_of("abcdefghijklmnopqrstuvwxyz-")!=std::string::npos)return;
            std::lock_guard lock(*mutex);std::ofstream out(path,std::ios::binary|std::ios::trunc);
            out<<"{\"schema\":1,\"pid\":"<<GetCurrentProcessId()<<",\"sequence\":"<<++*sequence<<",\"phase\":\""<<value<<"\"}";
        });
    }
    ConsoleHandler handler(proxy);runtime.running(proxy.port());
    if(runtime.previousUncleanExit())std::cout<<"上次运行未正常退出，已恢复本机入口。\n";
    // 引导凭据只写入启动终端，浏览器读取后从地址栏移除；不写日志文件。
    const bool tray=args.contains(L"--ui")&&args.at(L"--ui")==L"tray";
    if(!tray&&!desktop)std::cout<<"Nebula 本机入口（仅监听127.0.0.1和::1）：\n"<<proxy.launchUrl()<<std::endl;
    std::jthread stopWatcher;if(args.contains(L"--stop-file")){const std::filesystem::path file(args.at(L"--stop-file"));stopWatcher=std::jthread([&proxy,file](std::stop_token stop){while(!stop.stop_requested()){if(std::filesystem::exists(file)){proxy.observeShutdown("stop-requested");proxy.stop();return;}std::this_thread::sleep_for(std::chrono::milliseconds(200));}});}
    if(desktop)runDesktopShell(proxy,root,*instance);
    else if(tray)runTrayShell(proxy,runtime.previousUncleanExit());else proxy.run();
    proxy.observeShutdown("desktop-loop-returned");stopWatcher.request_stop();proxy.observeShutdown("assistant-drain");assistant->stop();runtime.stopped();proxy.observeShutdown("runtime-stopped");std::cout<<"本机入口已安全退出。\n";return 0;
}catch(const std::exception&e){std::cerr<<"客户端启动失败："<<e.what()<<'\n';return 1;}}
