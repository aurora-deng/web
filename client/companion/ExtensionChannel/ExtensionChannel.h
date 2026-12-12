#pragma once
#include "client/companion/EmbeddedBrowser/WebViewCallbacks.h"
#include <boost/json.hpp>
#include <array>
#include <map>
#include <memory>
#include <string>
#include <functional>
namespace nebula::client {
// Only the native host calls this channel. No debugging port or website bridge.
class ExtensionChannel final {
    struct State:std::enable_shared_from_this<State>{
        using Result=std::function<void(bool,boost::json::value)>;
        ICoreWebView2*view{};std::string extension,frame;std::uint64_t epoch{};bool alive=true;
        std::function<bool()>current;
        std::map<std::int64_t,std::string>contexts;
        std::array<webview::Com<ICoreWebView2DevToolsProtocolEventReceiver>,3>receivers;
        std::array<EventRegistrationToken,3>tokens{};
        State(ICoreWebView2*v,std::string id,std::function<bool()>scope):view(v),extension(std::move(id)),current(std::move(scope)){}
        bool valid()const{return alive&&view&&current();}
        static std::string text(const boost::json::object&o,const char*key){const auto*p=o.if_contains(key);return p&&p->is_string()?std::string(p->as_string()):std::string{};}
        static boost::json::value parse(LPCWSTR raw){
            if(!raw||wcsnlen(raw,16385)>16384)return {};
            const auto length=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,nullptr,0,nullptr,nullptr);if(length<=1||length>32768)return {};
            std::string text(length,'\0');if(!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,text.data(),length,nullptr,nullptr))return {};text.pop_back();
            boost::system::error_code error;auto value=boost::json::parse(text,error);return error?boost::json::value{}:value;
        }
        void close(){if(!alive)return;alive=false;for(std::size_t n=0;n<receivers.size();++n){if(receivers[n].value)receivers[n]->remove_DevToolsProtocolEventReceived(tokens[n]);receivers[n].reset();}contexts.clear();frame.clear();view=nullptr;}
        bool subscribe(){
            const wchar_t*names[]={L"Runtime.executionContextCreated",L"Runtime.executionContextDestroyed",L"Runtime.executionContextsCleared"};const std::weak_ptr<State>weak=shared_from_this();
            for(std::size_t n=0;n<receivers.size();++n){
                if(FAILED(view->GetDevToolsProtocolEventReceiver(names[n],&receivers[n].value)))return false;
                auto*handler=new webview::Callback<ICoreWebView2DevToolsProtocolEventReceivedEventHandler,ICoreWebView2*,ICoreWebView2DevToolsProtocolEventReceivedEventArgs*>(IID_ICoreWebView2DevToolsProtocolEventReceivedEventHandler,[weak,n](auto*sender,auto*args){
                    const auto s=weak.lock();if(!s||!s->valid()||s->view!=sender)return S_OK;
                    LPWSTR raw{};args->get_ParameterObjectAsJson(&raw);auto packet=parse(raw);CoTaskMemFree(raw);if(!packet.is_object())return S_OK;const auto&o=packet.as_object();
                    if(n==2){s->contexts.clear();return S_OK;}
                    if(n==1){const auto*p=o.if_contains("executionContextId");if(p&&p->is_int64())s->contexts.erase(p->as_int64());return S_OK;}
                    const auto*context=o.if_contains("context");if(!context||!context->is_object())return S_OK;const auto&c=context->as_object();
                    const auto*id=c.if_contains("id"),*aux=c.if_contains("auxData");if(!id||!id->is_int64()||id->as_int64()<=0||!aux||!aux->is_object())return S_OK;
                    const auto&a=aux->as_object();const auto*isDefault=a.if_contains("isDefault");const auto origin=text(c,"origin"),frame=text(a,"frameId");
                    if(!isDefault||!isDefault->is_bool()||isDefault->as_bool()||frame.empty()||frame.size()>128||
                       (origin!="chrome-extension://"+s->extension&&origin!="chrome-extension://"+s->extension+"/"))return S_OK;
                    if(s->contexts.size()<16)s->contexts[id->as_int64()]=frame;
                    return S_OK;
                });
                const auto code=receivers[n]->add_DevToolsProtocolEventReceived(handler,&tokens[n]);handler->Release();if(FAILED(code))return false;
            }
            auto*handler=new webview::Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,[](HRESULT,LPCWSTR){return S_OK;});
            const auto code=view->CallDevToolsProtocolMethod(L"Runtime.enable",L"{}",handler);handler->Release();return SUCCEEDED(code);
        }
        void navigate(){++epoch;frame.clear();contexts.clear();}
        void documentReady(){
            if(!valid())return;const auto ticket=epoch;const std::weak_ptr<State>weak=shared_from_this();
            auto*handler=new webview::Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,[weak,ticket](HRESULT hr,LPCWSTR raw){
                if(const auto s=weak.lock();s&&s->valid()&&s->epoch==ticket&&SUCCEEDED(hr)){
                    const auto packet=parse(raw);if(!packet.is_object())return S_OK;const auto*tree=packet.as_object().if_contains("frameTree");if(!tree||!tree->is_object())return S_OK;
                    const auto*f=tree->as_object().if_contains("frame");if(!f||!f->is_object())return S_OK;const auto id=text(f->as_object(),"id");if(!id.empty()&&id.size()<=128)s->frame=id;
                }return S_OK;
            });
            view->CallDevToolsProtocolMethod(L"Page.getFrameTree",L"{}",handler);handler->Release();
        }
        bool available()const{if(!valid()||frame.empty())return false;for(const auto&[id,parent]:contexts)if(parent==frame)return true;return false;}
        void invoke(const std::string&method,const boost::json::object&arguments,Result result){
            if((method!="prepare"&&method!="execute"&&method!="cancel")||!available()){result(false,{});return;}
            std::int64_t context{};for(const auto&[id,parent]:contexts)if(parent==frame){if(context){result(false,{});return;}context=id;}
            const auto ticket=epoch;const std::weak_ptr<State>weak=shared_from_this();
            const auto expression="globalThis.NebulaManagedRecruitment.nativeDispatch("+boost::json::serialize(boost::json::value(method))+","+boost::json::serialize(arguments)+")";
            const auto parameters=boost::json::serialize(boost::json::object{{"expression",expression},{"contextId",context},{"returnByValue",true},{"awaitPromise",true}});
            const int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,parameters.data(),static_cast<int>(parameters.size()),nullptr,0);if(count<=0){result(false,{});return;}std::wstring wide(count,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,parameters.data(),static_cast<int>(parameters.size()),wide.data(),count);
            auto*handler=new webview::Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,[weak,ticket,context,result](HRESULT hr,LPCWSTR raw){
                const auto s=weak.lock();if(!s||!s->valid()||s->epoch!=ticket||!s->contexts.contains(context)){result(false,{});return S_OK;}
                auto packet=parse(raw);if(FAILED(hr)||!packet.is_object()||packet.as_object().contains("exceptionDetails")){result(false,{});return S_OK;}
                const auto*r=packet.as_object().if_contains("result");const auto*v=r&&r->is_object()?r->as_object().if_contains("value"):nullptr;
                if(!v||!v->is_object()){result(false,{});return S_OK;}result(true,*v);return S_OK;
            });
            const auto code=view->CallDevToolsProtocolMethod(L"Runtime.evaluate",wide.c_str(),handler);handler->Release();if(FAILED(code))result(false,{});
        }
        void identify(Result result){
            if(!available()){result(false,{});return;}
            std::int64_t context{};for(const auto&[id,parent]:contexts)if(parent==frame){if(context){result(false,{});return;}context=id;}
            const auto ticket=epoch;const std::weak_ptr<State>weak=shared_from_this();
            const auto parameters=boost::json::serialize(boost::json::object{{"expression","globalThis.NebulaManagedRecruitment?.nativeIdentify()"},{"contextId",context},{"returnByValue",true},{"awaitPromise",false}});
            const std::wstring wide(parameters.begin(),parameters.end());
            auto*handler=new webview::Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2CallDevToolsProtocolMethodCompletedHandler,[weak,ticket,context,result](HRESULT hr,LPCWSTR raw){
                const auto s=weak.lock();if(!s||!s->valid()||s->epoch!=ticket||!s->contexts.contains(context)){result(false,{});return S_OK;}
                auto packet=parse(raw);if(FAILED(hr)||!packet.is_object()||packet.as_object().contains("exceptionDetails")){result(false,{});return S_OK;}
                const auto*r=packet.as_object().if_contains("result");const auto*v=r&&r->is_object()?r->as_object().if_contains("value"):nullptr;
                if(!v||!v->is_object()){result(false,{});return S_OK;}const auto&o=v->as_object();const auto*own=o.if_contains("extensionWorld");
                if(o.size()!=3||!own||!own->is_bool()||!own->as_bool()||text(o,"version")!="3.24.0"||text(o,"mode")!="confirmed-only"){result(false,{});return S_OK;}
                result(true,*v);return S_OK;
            });
            const auto code=view->CallDevToolsProtocolMethod(L"Runtime.evaluate",wide.c_str(),handler);handler->Release();if(FAILED(code))result(false,{});
        }
    };
    std::shared_ptr<State>state_;
public:
    ExtensionChannel(ICoreWebView2*view,std::string id,std::function<bool()>current):state_(std::make_shared<State>(view,std::move(id),std::move(current))){}
    ~ExtensionChannel(){state_->close();}
    bool start(){return state_->subscribe();}
    void navigate(){state_->navigate();}
    void documentReady(){state_->documentReady();}
    void identify(State::Result result){state_->identify(std::move(result));}
    bool available()const{return state_->available();}
    void invoke(const std::string&method,const boost::json::object&arguments,State::Result result){state_->invoke(method,arguments,std::move(result));}
};
}
