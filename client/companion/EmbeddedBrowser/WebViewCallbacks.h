#pragma once
#include <WebView2.h>
#include <atomic>
#include <functional>
namespace nebula::client::webview {
template<class T> struct Com {
    T* value{};Com()=default;Com(const Com&)=delete;Com&operator=(const Com&)=delete;
    ~Com(){reset();}T*operator->()const{return value;}
    void reset(){if(value){value->Release();value=nullptr;}}
};
template<class Interface,class... Args> class Callback final:public Interface {
    std::atomic<ULONG> references_{1};IID id_;std::function<HRESULT(Args...)> call_;
public:
    Callback(REFIID id,std::function<HRESULT(Args...)> call):id_(id),call_(std::move(call)){}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void**out)override{
        if(!out)return E_POINTER;*out=nullptr;
        if(IsEqualIID(id,IID_IUnknown)||IsEqualIID(id,id_)){*out=static_cast<Interface*>(this);AddRef();return S_OK;}return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return ++references_;}
    ULONG STDMETHODCALLTYPE Release()override{const auto n=--references_;if(!n)delete this;return n;}
    HRESULT STDMETHODCALLTYPE Invoke(Args...args)override{try{return call_(args...);}catch(...){return E_FAIL;}}
};
}
