// Included inside Desktop. Keep the career document alive across workspace
// navigation. Account changes explicitly discard the resident document.
bool careerUrl(std::wstring_view uri)const{
    const auto base=origin+L"/career";const auto path=uri.substr(0,uri.find_first_of(L"?#"));return path==base||path==base+L"/";
}
bool workspaceMessage(const std::string&json){
    boost::system::error_code error;const auto packet=boost::json::parse(json,error);if(error||!packet.is_object())return false;
    const auto&o=packet.as_object();const auto*type=o.if_contains("type"),*href=o.if_contains("href");
    if(!type||!type->is_string()||type->as_string()!="nebula-workspace-activate")return false;
    if(o.size()!=2||!href||!href->is_string()||href->as_string().size()>4096)return true;
    const auto&text=href->as_string();const auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),nullptr,0);
    if(n>0){std::wstring uri(n,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,text.data(),static_cast<int>(text.size()),uri.data(),n);if(careerUrl(uri))openCareer(std::move(uri));}return true;
}
void releaseCareer(){
    if(careerView.value){careerView->remove_NavigationStarting(careerNavigation);careerView->remove_NavigationCompleted(careerCompletion);careerView->remove_WebMessageReceived(careerMessage);careerView->remove_NewWindowRequested(careerPopup);}
    if(careerController.value)careerController->Close();careerView.reset();careerScaling.reset();careerController.reset();careerCreating=false;careerOwner={};
}
void presentCareer(bool visible){
    visible=visible&&careerController.value;careerActive=visible;
    if(controller.value)controller->put_IsVisible(!visible);if(careerController.value)careerController->put_IsVisible(visible);
    if(browser)browser->workspaceVisible(visible);resize();
    if(visible){careerController->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);careerView->PostWebMessageAsJson(L"{\"type\":\"nebula-workspace-visible\"}");}
}
void careerRoute(std::wstring_view uri,const char*kind="nebula-career-activate"){
    if(!careerView.value||std::string_view(kind)=="nebula-career-activate"&&uri.find_first_of(L"?#")==std::wstring_view::npos)return;
    const auto count=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,uri.data(),static_cast<int>(uri.size()),nullptr,0,nullptr,nullptr);if(count<=0||count>16384)return;
    std::string href(count,'\0');WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,uri.data(),static_cast<int>(uri.size()),href.data(),count,nullptr,nullptr);
    const auto packet=boost::json::serialize(boost::json::object{{"type",kind},{"href",href}});const auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,packet.data(),static_cast<int>(packet.size()),nullptr,0);
    if(n>0){std::wstring json(n,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,packet.data(),static_cast<int>(packet.size()),json.data(),n);careerView->PostWebMessageAsJson(json.c_str());}
}
void openCareer(std::wstring uri){
    careerWanted=true;careerTarget=std::move(uri);
    if(careerController.value){presentCareer(true);careerRoute(careerTarget);return;}
    if(careerCreating||!environment.value)return;careerCreating=true;const auto expected=proxy.browserIdentity();const std::weak_ptr<Desktop>weak=shared_from_this();
    auto*created=new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,HRESULT,ICoreWebView2Controller*>(L"{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}",[weak,expected](HRESULT code,auto*control){
        const auto s=weak.lock();if(!s||s->closing){if(control)control->Close();return S_OK;}
        if(s->proxy.browserIdentity()!=expected){s->careerCreating=false;if(control)control->Close();return S_OK;}
        s->careerCreating=false;if(FAILED(code)||!control){s->fail(L"无法创建求职页面。","career_controller_failed");return S_OK;}
        control->AddRef();s->careerController.value=control;control->put_IsVisible(FALSE);
        if(SUCCEEDED(control->QueryInterface(IID_ICoreWebView2Controller3,reinterpret_cast<void**>(&s->careerScaling.value)))){s->careerScaling->put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE_USE_RAW_PIXELS);s->careerScaling->put_ShouldDetectMonitorScaleChanges(TRUE);}
        if(FAILED(control->get_CoreWebView2(&s->careerView.value))||!s->careerView.value){s->releaseCareer();return S_OK;}
        ICoreWebView2Settings*settings{};if(SUCCEEDED(s->careerView->get_Settings(&settings))){settings->put_AreDevToolsEnabled(FALSE);settings->put_AreDefaultContextMenusEnabled(FALSE);settings->Release();}
        auto*nav=new Callback<ICoreWebView2NavigationStartingEventHandler,ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs*>(L"{9adbe429-f36d-432b-9ddc-f8881fbd76e3}",[weak](auto*,auto*args){
            if(const auto owner=weak.lock()){LPWSTR raw{};args->get_Uri(&raw);const std::wstring target=raw?raw:L"";CoTaskMemFree(raw);
                if(!owner->local(target))args->put_Cancel(TRUE);
                else if(!owner->careerUrl(target)){args->put_Cancel(TRUE);owner->careerWanted=false;owner->presentCareer(false);owner->view->Navigate(target.c_str());}
                else if(owner->browser)owner->browser->workspaceVisible(false);
            }return S_OK;
        });s->careerView->add_NavigationStarting(nav,&s->careerNavigation);nav->Release();
        auto*done=new Callback<ICoreWebView2NavigationCompletedEventHandler,ICoreWebView2*,ICoreWebView2NavigationCompletedEventArgs*>(L"{d33a35bf-1c49-4f98-93ab-006e0533fe1c}",[weak](auto*,auto*args){if(const auto owner=weak.lock()){BOOL ok{};args->get_IsSuccess(&ok);if(ok){owner->careerOwner=owner->proxy.browserIdentity();if(owner->careerWanted)owner->presentCareer(true);}owner->status(ok?"ready":"career_navigation_failed");}return S_OK;});s->careerView->add_NavigationCompleted(done,&s->careerCompletion);done->Release();
        auto*message=new Callback<ICoreWebView2WebMessageReceivedEventHandler,ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs*>(L"{57213f19-00e6-49fa-8e07-898ea01ecbd2}",[weak](auto*sender,auto*args){if(const auto owner=weak.lock();owner&&!owner->closing&&sender==owner->careerView.value&&owner->browser){LPWSTR source{},raw{};args->get_Source(&source);args->get_WebMessageAsJson(&raw);
            if(source&&raw&&owner->local(source)&&wcsnlen(raw,16385)<=16384){const auto n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,nullptr,0,nullptr,nullptr);if(n>0&&n<=32768){std::string value(n,'\0');WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,raw,-1,value.data(),n,nullptr,nullptr);value.pop_back();owner->browser->receive(source,value);}}CoTaskMemFree(source);CoTaskMemFree(raw);
        }return S_OK;});s->careerView->add_WebMessageReceived(message,&s->careerMessage);message->Release();
        auto*popup=new Callback<ICoreWebView2NewWindowRequestedEventHandler,ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs*>(L"{d4c185fe-c81c-4989-97af-2d3fa7ab5651}",[weak](auto*,auto*args){args->put_Handled(TRUE);if(const auto owner=weak.lock()){LPWSTR uri{};BOOL gesture{};args->get_Uri(&uri);args->get_IsUserInitiated(&gesture);if(uri&&gesture&&(std::wstring_view(uri).starts_with(L"https://")||std::wstring_view(uri).starts_with(L"http://")))owner->careerRoute(uri,"nebula-career-open-url");CoTaskMemFree(uri);}return S_OK;});s->careerView->add_NewWindowRequested(popup,&s->careerPopup);popup->Release();
        s->resize();s->careerView->Navigate(s->careerTarget.c_str());return S_OK;
    });
    const auto code=environment->CreateCoreWebView2Controller(window,created);created->Release();if(FAILED(code)){careerCreating=false;fail(L"无法创建求职页面。","career_controller_failed");}
}
void checkCareerOwner(){
    if(!careerView.value)return;const auto identity=proxy.browserIdentity();
    if(!careerOwner.signedIn()){if(identity.signedIn())careerOwner=identity;return;}
    if(identity==careerOwner)return;const bool wasActive=careerActive;careerWanted=false;presentCareer(false);releaseCareer();if(browser)browser->close();if(wasActive&&view.value)view->Navigate((origin+L"/me").c_str());
}
