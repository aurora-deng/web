#pragma once
#include "client/companion/EmbeddedBrowser/WebViewCallbacks.h"
#include <boost/json.hpp>
#include <chrono>
#include <functional>
#include <memory>
#include <string>
namespace nebula::client {
// Commands use our extension's own local page. The recruitment website never
// receives a debugging session, a host object, or access to extension storage.
class ExtensionChannel final {
    struct State:std::enable_shared_from_this<State>{
        using Result=std::function<void(bool,boost::json::value)>;
        ICoreWebView2*main{};ICoreWebView2Environment*environment{};HWND parent{};
        webview::Com<ICoreWebView2Controller>controller;webview::Com<ICoreWebView2>bridge;
        std::wstring origin;std::function<bool()>current;std::function<void()>notify,review;Result result;
        std::uint64_t epoch{},sequence{};std::string pending,activeMethod;bool alive=true,ready{},polling{};
        EventRegistrationToken navigation{},completion{},notification{};
        std::chrono::steady_clock::time_point nextPoll{};
        State(ICoreWebView2*v,ICoreWebView2Environment*env,HWND window,std::string id,std::function<bool()>scope,std::function<void()>changed,std::function<void()>requested):main(v),environment(env),parent(window),origin(L"chrome-extension://"+std::wstring(id.begin(),id.end())+L"/native-channel.html"),current(std::move(scope)),notify(std::move(changed)),review(std::move(requested)){}
        bool valid()const{return alive&&main&&current();}
        static std::wstring wide(const std::string&text){const auto count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),nullptr,0);if(count<=0)return {};std::wstring out(count,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),out.data(),count);return out;}
        static boost::json::value parse(LPCWSTR raw){
            if(!raw||wcsnlen(raw,65537)>65536)return {};
            const auto length=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,nullptr,0,nullptr,nullptr);if(length<=1||length>131072)return {};
            std::string text(length,'\0');if(!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,text.data(),length,nullptr,nullptr))return {};text.pop_back();boost::system::error_code error;auto value=boost::json::parse(text,error);return error?boost::json::value{}:value;
        }
        static std::string narrow(LPCWSTR text){if(!text)return {};const auto count=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text,-1,nullptr,0,nullptr,nullptr);if(count<=1||count>16384)return {};std::string out(count,'\0');WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text,-1,out.data(),count,nullptr,nullptr);out.pop_back();return out;}
        bool trusted()const{if(!valid()||!bridge.value)return false;LPWSTR source{};const auto code=bridge->get_Source(&source);const bool allowed=SUCCEEDED(code)&&source&&origin==source;CoTaskMemFree(source);return allowed;}
        void finish(bool ok,boost::json::value value={}){pending.clear();activeMethod.clear();polling=false;auto done=std::move(result);result={};if(done)done(ok,std::move(value));}
        void close(){
            if(!alive)return;alive=false;ready=false;result={};pending.clear();activeMethod.clear();
            if(bridge.value){bridge->remove_NavigationStarting(navigation);bridge->remove_NavigationCompleted(completion);bridge->remove_WebMessageReceived(notification);bridge->ExecuteScript(L"globalThis.NebulaExtensionBridge?.close()",nullptr);}
            if(controller.value)controller->Close();bridge.reset();controller.reset();main=nullptr;environment=nullptr;
        }
        bool start(){
            if(!valid()||!environment||!IsWindow(parent))return false;const std::weak_ptr<State>weak=shared_from_this();
            auto*created=new webview::Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>(IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,[weak](HRESULT code,auto*control){
                const auto s=weak.lock();if(!s||!s->valid()){if(control)control->Close();return S_OK;}
                if(FAILED(code)||!control)return S_OK;control->AddRef();s->controller.value=control;
                if(FAILED(control->get_CoreWebView2(&s->bridge.value))||!s->bridge.value)return S_OK;
                const RECT area{0,0,1,1};control->put_Bounds(area);control->put_IsVisible(FALSE);
                webview::Com<ICoreWebView2Settings>settings;if(FAILED(s->bridge->get_Settings(&settings.value))||!settings.value)return S_OK;
                if(FAILED(settings->put_IsWebMessageEnabled(TRUE))||FAILED(settings->put_AreHostObjectsAllowed(FALSE))||FAILED(settings->put_AreDevToolsEnabled(FALSE))||FAILED(settings->put_AreDefaultScriptDialogsEnabled(FALSE)))return S_OK;
                auto*message=new webview::Callback<ICoreWebView2WebMessageReceivedEventHandler,ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs*>(IID_ICoreWebView2WebMessageReceivedEventHandler,[weak](auto*sender,auto*args){
                    if(const auto owner=weak.lock();owner&&owner->trusted()&&sender==owner->bridge.value){LPWSTR source{},raw{};args->get_Source(&source);args->get_WebMessageAsJson(&raw);
                        if(source&&owner->origin==source&&raw&&wcsnlen(raw,1025)<=1024){const auto value=parse(raw);if(value.is_object()&&value.as_object().size()==1){const auto*type=value.as_object().if_contains("type");if(type&&type->is_string()){if(type->as_string()=="nebula-extension-catalog-changed"&&owner->notify)owner->notify();else if(type->as_string()=="nebula-extension-greeting-review"&&owner->review)owner->review();}}}CoTaskMemFree(source);CoTaskMemFree(raw);
                    }return S_OK;
                });s->bridge->add_WebMessageReceived(message,&s->notification);message->Release();
                auto*nav=new webview::Callback<ICoreWebView2NavigationStartingEventHandler,ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs*>(IID_ICoreWebView2NavigationStartingEventHandler,[weak](auto*,auto*args){if(const auto owner=weak.lock()){LPWSTR uri{};args->get_Uri(&uri);if(!uri||owner->origin!=uri)args->put_Cancel(TRUE);CoTaskMemFree(uri);}else args->put_Cancel(TRUE);return S_OK;});
                const auto added=s->bridge->add_NavigationStarting(nav,&s->navigation);nav->Release();if(FAILED(added))return S_OK;
                auto*done=new webview::Callback<ICoreWebView2NavigationCompletedEventHandler,ICoreWebView2*,ICoreWebView2NavigationCompletedEventArgs*>(IID_ICoreWebView2NavigationCompletedEventHandler,[weak](auto*,auto*args){if(const auto owner=weak.lock();owner&&owner->trusted()){BOOL ok{};args->get_IsSuccess(&ok);owner->ready=ok!=FALSE;}return S_OK;});
                s->bridge->add_NavigationCompleted(done,&s->completion);done->Release();s->bridge->Navigate(s->origin.c_str());return S_OK;
            });
            const auto code=environment->CreateCoreWebView2Controller(parent,created);created->Release();return SUCCEEDED(code);
        }
        void navigate(){++epoch;pending.clear();activeMethod.clear();result={};polling=false;if(trusted())bridge->ExecuteScript(L"globalThis.NebulaExtensionBridge?.reset()",nullptr);}
        bool available()const{return ready&&trusted();}
        void invoke(const std::string&method,const boost::json::object&arguments,Result done){
            // A lost handshake must not keep every later handshake behind it.
            // Supersede only binding reads; never replay or replace an execution.
            if(method=="bind"&&activeMethod=="bind"&&!pending.empty())navigate();
            if(!available()||(!pending.empty()&&method!="cancel")||(method!="catalog"&&method!="bind"&&method!="preview"&&method!="automation"&&method!="identify"&&method!="greetingPlan"&&method!="greetingSettings"&&method!="prepare"&&method!="execute"&&method!="cancel")){done(false,{});return;}
            LPWSTR uri{};main->get_Source(&uri);const auto source=narrow(uri);CoTaskMemFree(uri);if(source.empty()){done(false,{});return;}
            if(method=="cancel"){
                const auto input=boost::json::serialize(boost::json::object{{"id","cancel_"+std::to_string(++sequence)},{"method",method},{"args",arguments},{"href",source}});if(input.size()>32768){done(false,{});return;}
                const auto script=wide("globalThis.NebulaExtensionBridge?.cancel("+input+")");const auto ticket=epoch;const std::weak_ptr<State>weak=shared_from_this();
                auto*handler=new webview::Callback<ICoreWebView2ExecuteScriptCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2ExecuteScriptCompletedHandler,[weak,ticket,done](HRESULT code,LPCWSTR raw){const auto s=weak.lock();const auto value=parse(raw);const bool ok=s&&s->epoch==ticket&&s->trusted()&&SUCCEEDED(code)&&value.is_bool()&&value.as_bool();done(ok,boost::json::object{{"cancelled",ok}});return S_OK;});
                const auto code=bridge->ExecuteScript(script.c_str(),handler);handler->Release();if(FAILED(code))done(false,{});return;
            }
            pending="request_"+std::to_string(epoch)+"_"+std::to_string(++sequence);activeMethod=method;result=std::move(done);const auto ticket=epoch;const auto id=pending;
            const auto input=boost::json::serialize(boost::json::object{{"id",id},{"method",method},{"args",arguments},{"href",source}});if(input.size()>32768){finish(false);return;}
            const auto script=wide("globalThis.NebulaExtensionBridge?.enqueue("+input+")");const std::weak_ptr<State>weak=shared_from_this();
            auto*handler=new webview::Callback<ICoreWebView2ExecuteScriptCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2ExecuteScriptCompletedHandler,[weak,ticket,id](HRESULT code,LPCWSTR raw){if(const auto s=weak.lock();s&&s->epoch==ticket&&s->pending==id){const auto value=parse(raw);if(FAILED(code)||!s->trusted()||!value.is_bool()||!value.as_bool())s->finish(false);}return S_OK;});
            const auto code=bridge->ExecuteScript(script.c_str(),handler);handler->Release();if(FAILED(code))finish(false);
        }
        void tick(){
            const auto now=std::chrono::steady_clock::now();if(pending.empty()||polling||now<nextPoll||!available())return;polling=true;nextPoll=now+std::chrono::milliseconds(80);
            const auto ticket=epoch;const auto id=pending;const std::weak_ptr<State>weak=shared_from_this();const auto script=wide("globalThis.NebulaExtensionBridge?.take("+boost::json::serialize(boost::json::value(id))+")");
            auto*handler=new webview::Callback<ICoreWebView2ExecuteScriptCompletedHandler,HRESULT,LPCWSTR>(IID_ICoreWebView2ExecuteScriptCompletedHandler,[weak,ticket,id](HRESULT code,LPCWSTR raw){
                if(const auto s=weak.lock();s&&s->epoch==ticket&&s->pending==id){s->polling=false;auto value=parse(raw);if(FAILED(code)||!s->trusted()||!value.is_object()){s->finish(false);return S_OK;}
                    const auto&o=value.as_object();const auto*done=o.if_contains("done");if(!done||!done->is_bool()){s->finish(false);return S_OK;}if(done->as_bool()){const auto*ok=o.if_contains("ok"),*body=o.if_contains("value");s->finish(ok&&ok->is_bool()&&ok->as_bool(),body?*body:boost::json::value{});}}
                return S_OK;
            });
            const auto code=bridge->ExecuteScript(script.c_str(),handler);handler->Release();if(FAILED(code))finish(false);
        }
    };
    std::shared_ptr<State>state_;
public:
    ExtensionChannel(ICoreWebView2*view,ICoreWebView2Environment*environment,HWND parent,std::string id,std::function<bool()>current,std::function<void()>notify={},std::function<void()>review={}):state_(std::make_shared<State>(view,environment,parent,std::move(id),std::move(current),std::move(notify),std::move(review))){}
    ~ExtensionChannel(){state_->close();}
    bool start(){return state_->start();}
    void navigate(){state_->navigate();}
    void documentReady(){}
    bool available()const{return state_->available();}
    bool idle()const{return state_->pending.empty();}
    void tick(){state_->tick();}
    void identify(State::Result result){state_->invoke("identify",{},std::move(result));}
    void invoke(const std::string&method,const boost::json::object&arguments,State::Result result){state_->invoke(method,arguments,std::move(result));}
};
}
