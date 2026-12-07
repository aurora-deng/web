#pragma once
#include <WebView2.h>
#include <atomic>
#include <cstring>
#include <string>
#include <utility>

namespace nebula::client::webview {
// Uses the already approved SDK, without WRL, extra switches or OS SSO.
class BrowserExtensionOptions final : public ICoreWebView2EnvironmentOptions,
                                      public ICoreWebView2EnvironmentOptions6 {
    std::atomic<ULONG> references_{1};
    std::wstring arguments_,language_,target_;
    BOOL extensions_=TRUE,sso_=FALSE;
    static HRESULT copy(const std::wstring&value,LPWSTR*out){
        if(!out)return E_POINTER;*out=nullptr;if(value.empty())return S_OK;
        const auto size=(value.size()+1)*sizeof(wchar_t);auto*text=static_cast<LPWSTR>(CoTaskMemAlloc(size));
        if(!text)return E_OUTOFMEMORY;std::memcpy(text,value.c_str(),size);*out=text;return S_OK;
    }
    static HRESULT assign(std::wstring&out,LPCWSTR value){try{out=value?value:L"";return S_OK;}catch(...){return E_OUTOFMEMORY;}}
public:
    explicit BrowserExtensionOptions(std::wstring target):target_(std::move(target)){}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void**out)override{
        if(!out)return E_POINTER;*out=nullptr;
        if(IsEqualIID(id,IID_IUnknown)||IsEqualIID(id,IID_ICoreWebView2EnvironmentOptions))*out=static_cast<ICoreWebView2EnvironmentOptions*>(this);
        else if(IsEqualIID(id,IID_ICoreWebView2EnvironmentOptions6))*out=static_cast<ICoreWebView2EnvironmentOptions6*>(this);
        else return E_NOINTERFACE;AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return ++references_;}
    ULONG STDMETHODCALLTYPE Release()override{const auto count=--references_;if(!count)delete this;return count;}
    HRESULT STDMETHODCALLTYPE get_AdditionalBrowserArguments(LPWSTR*out)override{return copy(arguments_,out);}
    HRESULT STDMETHODCALLTYPE put_AdditionalBrowserArguments(LPCWSTR value)override{return assign(arguments_,value);}
    HRESULT STDMETHODCALLTYPE get_Language(LPWSTR*out)override{return copy(language_,out);}
    HRESULT STDMETHODCALLTYPE put_Language(LPCWSTR value)override{return assign(language_,value);}
    HRESULT STDMETHODCALLTYPE get_TargetCompatibleBrowserVersion(LPWSTR*out)override{return copy(target_,out);}
    HRESULT STDMETHODCALLTYPE put_TargetCompatibleBrowserVersion(LPCWSTR value)override{return assign(target_,value);}
    HRESULT STDMETHODCALLTYPE get_AllowSingleSignOnUsingOSPrimaryAccount(BOOL*out)override{if(!out)return E_POINTER;*out=sso_;return S_OK;}
    HRESULT STDMETHODCALLTYPE put_AllowSingleSignOnUsingOSPrimaryAccount(BOOL value)override{if(value)return E_ACCESSDENIED;sso_=FALSE;return S_OK;}
    HRESULT STDMETHODCALLTYPE get_AreBrowserExtensionsEnabled(BOOL*out)override{if(!out)return E_POINTER;*out=extensions_;return S_OK;}
    HRESULT STDMETHODCALLTYPE put_AreBrowserExtensionsEnabled(BOOL value)override{extensions_=value;return S_OK;}
};
}
