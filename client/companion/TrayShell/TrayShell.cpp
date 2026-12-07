#include "TrayShell.h"
#include "client/companion/ProxyServer/ProxyServer.h"
#include <windows.h>
#include <shellapi.h>
#include <thread>
#include <exception>
#include <stdexcept>
#include <string>
namespace nebula::client {
namespace {
constexpr UINT notify=WM_APP+1,finished=WM_APP+2;
struct Tray {
    ProxyServer& proxy;
    bool opened{};
    void open() {
        auto url=proxy.launchUrl();if(opened) url.resize(url.find('#'));
        const std::wstring wide(url.begin(),url.end());
        const auto result=reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr,L"open",wide.c_str(),nullptr,nullptr,SW_SHOWNORMAL));
        if(result>32) opened=true;
    }
};
LRESULT CALLBACK windowProc(HWND window,UINT message,WPARAM w,LPARAM l) {
    if(message==WM_NCCREATE) SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto* tray=reinterpret_cast<Tray*>(GetWindowLongPtrW(window,GWLP_USERDATA));
    if(!tray) return DefWindowProcW(window,message,w,l);
    if(message==notify && l==WM_LBUTTONDBLCLK) { tray->open();return 0; }
    if(message==notify && (l==WM_RBUTTONUP || l==WM_CONTEXTMENU)) {
        const auto menu=CreatePopupMenu();if(!menu)return 0;
        AppendMenuW(menu,MF_STRING,1,L"打开 NEBULA");AppendMenuW(menu,MF_STRING,2,L"退出");
        POINT point{};GetCursorPos(&point);SetForegroundWindow(window);
        const auto selected=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,point.x,point.y,0,window,nullptr);
        DestroyMenu(menu);if(selected==1)tray->open();if(selected==2)tray->proxy.stop();return 0;
    }
    if(message==finished) { DestroyWindow(window);PostQuitMessage(0);return 0; }
    if(message==WM_CLOSE) { tray->proxy.stop();return 0; }
    return DefWindowProcW(window,message,w,l);
}
}
void runTrayShell(ProxyServer& proxy,bool previousUnclean) {
    const auto instance=GetModuleHandleW(nullptr);
    WNDCLASSW type{};type.lpfnWndProc=windowProc;type.hInstance=instance;type.lpszClassName=L"NebulaCompanionTray";
    if(!RegisterClassW(&type))throw std::runtime_error("无法创建客户端托盘窗口");
    Tray tray{proxy};
    const auto window=CreateWindowExW(0,type.lpszClassName,L"NEBULA",0,0,0,0,0,HWND_MESSAGE,nullptr,instance,&tray);
    if(!window){UnregisterClassW(type.lpszClassName,instance);throw std::runtime_error("无法初始化客户端托盘");}
    NOTIFYICONDATAW icon{};icon.cbSize=sizeof(icon);icon.hWnd=window;icon.uID=1;
    icon.uFlags=NIF_ICON|NIF_TIP|NIF_MESSAGE;icon.uCallbackMessage=notify;icon.hIcon=LoadIconW(nullptr,IDI_APPLICATION);
    lstrcpynW(icon.szTip,L"NEBULA Companion · 开发版",128);
    if(!Shell_NotifyIconW(NIM_ADD,&icon)){DestroyWindow(window);UnregisterClassW(type.lpszClassName,instance);throw std::runtime_error("系统托盘不可用，请使用 --ui console");}
    if(previousUnclean) {icon.uFlags=NIF_INFO;lstrcpynW(icon.szInfoTitle,L"NEBULA",64);lstrcpynW(icon.szInfo,L"上次运行未正常退出。已恢复本机入口。",256);icon.dwInfoFlags=NIIF_WARNING;Shell_NotifyIconW(NIM_MODIFY,&icon);}
    std::exception_ptr failure;
    std::jthread worker([&]{try{proxy.run();}catch(...){failure=std::current_exception();}PostMessageW(window,finished,0,0);});
    MSG message{};while(GetMessageW(&message,nullptr,0,0)>0){TranslateMessage(&message);DispatchMessageW(&message);}
    proxy.stop();worker.join();Shell_NotifyIconW(NIM_DELETE,&icon);UnregisterClassW(type.lpszClassName,instance);
    if(failure)std::rethrow_exception(failure);
}
}
