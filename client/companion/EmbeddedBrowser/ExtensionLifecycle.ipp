// Included inside EmbeddedBrowserHost::State. All operations stay on the UI thread.
bool ensureExtensionBridge(){
    if(channel)return true;
    BOOL enabled=FALSE;if(extension.value)extension->get_IsEnabled(&enabled);if(!enabled)return false;
    LPWSTR rawId{};const auto code=extension->get_Id(&rawId);
    if(FAILED(code)||!rawId){CoTaskMemFree(rawId);return false;}
    const auto expected=session;const std::weak_ptr<State>weak=shared_from_this();
    channel=std::make_unique<ExtensionChannel>(view.value,environment.value,container,narrow(rawId),[weak,expected]{const auto s=weak.lock();return s&&s->current()&&s->session==expected;},[weak,expected]{if(const auto s=weak.lock();s&&s->current()&&s->session==expected)s->reply({},true,"plugin_data_changed");},[weak,expected]{if(const auto s=weak.lock();s&&s->current()&&s->session==expected)s->reply({},true,"greeting_review_requested");});CoTaskMemFree(rawId);
    if(!channel->start()){channel.reset();return false;}
    record("extension_bridge_started");return true;
}
void toggleExtension(const std::string&request,bool enabled){
    if(!view.value||!extension.value||!ready||!current()){reply(request,false,"not_ready");return;}
    if(!pending.empty()||!writeId.empty()){reply(request,false,"busy");return;}
    invalidate("plugin_state_changed");channel.reset();pending=request;deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);
    const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();
    auto*callback=new Callback<ICoreWebView2BrowserExtensionEnableCompletedHandler,HRESULT>(IID_ICoreWebView2BrowserExtensionEnableCompletedHandler,[weak,request,ticket,enabled](HRESULT code){
        if(const auto s=weak.lock();s&&s->current()&&s->generation==ticket&&s->pending==request){
            s->pending.clear();if(FAILED(code)){s->reply(request,false,"plugin_change_failed");return S_OK;}
            if(!enabled)s->automationEpoch=randomToken();
            s->record(enabled?"plugin_enabled":"plugin_disabled");s->reply(request,true,"plugin_installed",s->extensionStatus());
            // A user-selected extension state needs exactly one explicit reload.
            // Loading its panel does not activate the protected execution channel.
            const auto result=s->view->Reload();if(FAILED(result))s->reply({},false,"navigation_failed");
        }return S_OK;
    });
    const auto code=extension->Enable(enabled,callback);callback->Release();if(FAILED(code)){pending.clear();reply(request,false,"plugin_change_failed");}
}
bool deferExecution(const std::string&request,const std::string&action,const boost::json::object&packet){
    if(extensionBound&&channel&&channel->available())return false;
    BOOL enabled=FALSE;if(extension.value)extension->get_IsEnabled(&enabled);
    if(!view.value||!ready||!current()||!automationPage()||!enabled){reply(request,false,"application_not_ready");return true;}
    if(!pending.empty()||!writeId.empty()||awaitingReady){reply(request,false,"busy");return true;}
    if(!ensureExtensionBridge()){reply(request,false,"application_not_ready");return true;}
    deferredRequest=request;deferredAction=action;deferredPacket=packet;pending=request;
    deadline=std::chrono::steady_clock::now()+std::chrono::seconds(10);
    awaitingReady=true;bindingAttempts=0;bindingExtension=false;bindRetry={};channel->documentReady();bindExtension();return true;
}
void resumeDeferred(){
    const auto request=std::exchange(deferredRequest,{}),action=std::exchange(deferredAction,{});
    auto packet=std::move(deferredPacket);deferredPacket={};pending.clear();
    if(action.starts_with("greeting_"))greetingCommand(request,action,packet);else if(action.starts_with("application_"))application(request,action,packet);else read(request,action);
}
