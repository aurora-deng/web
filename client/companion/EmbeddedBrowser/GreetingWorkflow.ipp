// Included inside State. Only the trusted client can consent to this finite batch.
void greetingReply(const std::string& request={}) {
    reply(request,true,"greeting_batch",boost::json::object{{"nativeGreetingBatch",true},{"ownerKey",sha256(owner.site+"\n"+owner.account)},{"batch",greetings?greetings->publicView():boost::json::value{}}});
}
void stopGreetings(const std::string& note,bool uncertain=false) {
    if(!greetings||(!greetings->active()&&greetings->state!="pending"))return;
    auto& run=*greetings;
    if(!run.receipt.empty()){
        if(channel)channel->invoke("cancel",boost::json::object{{"id",run.execution}},[](bool,boost::json::value){});
        try{approvals.finish(run.receipt,run.effectScope,"uncertain","首联已中断，需核对网站；不会自动重试。");}catch(...){}
        run.results.push_back(boost::json::object{{"jobId",run.targets[run.index].as_object().at("jobId")},{"state","uncertain"},{"note","首联已中断，需核对网站，不自动重试。"},{"receiptId",run.receipt}});
        uncertain=true;
    }
    run.state=uncertain?"uncertain":"stopped";run.note=note;run.busy=false;run.receipt.clear();run.execution.clear();run.awaitNavigation=false;greetingReply();reply({},true,"plugin_data_changed");
}
std::string greetingUrl(const std::string& path)const {
    return (options.fixtureOrigin.empty()?"https://www.zhipin.com":narrow(options.fixtureOrigin))+path;
}
bool greetingLocation(std::wstring_view raw)const {
    if(!greetings)return false;const auto url=narrow(raw);const auto& wanted=greetings->expected;
    // Navigation may add site query parameters, but never change origin or role.
    return !wanted.empty()&&(url==wanted||(wanted.find('?')==std::string::npos&&url.starts_with(wanted+"?")));
}
void greetingNavigation(std::wstring_view uri) {
    if(!greetings)return;
    if(greetings->state=="pending")stopGreetings("网页已变化，原批次确认失效，请重新核对。");
    else if(greetings->active()&&(!greetings->awaitNavigation||!greetingLocation(uri)))stopGreetings("网页跳转或手动导航中断首联；请核对已处理岗位，不自动重试。",!greetings->receipt.empty());
}
void greetingNavigate(const std::string& path) {
    auto& run=*greetings;run.expected=greetingUrl(path);run.awaitNavigation=true;run.due=std::chrono::steady_clock::now()+std::chrono::seconds(30);
    if(FAILED(view->Navigate(wide(run.expected).c_str())))stopGreetings("岗位网页未能打开，本批已停止。");
}
void greetingCommand(const std::string& request,const std::string& action,const boost::json::object& packet) {
    if(action=="greeting_status"){greetingReply(request);return;}
    if(action=="greeting_cancel"){stopGreetings("已停止本批后续首联；已尝试的岗位保留记录，请核对网站。");greetingReply(request);return;}
    if(!view.value||!ready||!current()||!automationPage()||!channel||!channel->available()||!extensionBound){reply(request,false,"application_not_ready");return;}
    if(action=="greeting_confirm"){
        const auto*ack=packet.if_contains("acknowledged");
        if(!greetings||!greetings->confirm(string(packet,"id"),string(packet,"digest"),string(packet,"nonce"),ack&&ack->is_bool()&&ack->as_bool(),binding(),seconds())){reply(request,false,"application_confirmation_rejected");return;}
        greetings->note="本批已确认，先只读检查账号默认招呼设置，然后逐个处理所选岗位。";greetingReply(request);return;
    }
    if(action!="greeting_prepare"){reply(request,false,"unsupported_action");return;}
    if(!pending.empty()||!writeId.empty()||!channel->idle()||greetings&&greetings->active()){reply(request,false,"busy");return;}
    const auto*ids=packet.if_contains("jobIds");if(!ids||!ids->is_array()||ids->as_array().empty()||ids->as_array().size()>20){reply(request,false,"application_invalid");return;}
    const auto selected=ids->as_array();const auto scope=binding();const auto ticket=generation;pending=request;deadline=std::chrono::steady_clock::now()+std::chrono::seconds(15);const std::weak_ptr<State>weak=shared_from_this();
    channel->invoke("greetingPlan",boost::json::object{{"jobIds",selected}},[weak,request,ticket,scope,selected](bool ok,boost::json::value result){
        const auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||s->pending!=request)return;s->pending.clear();
        const auto*ready=ok&&result.is_object()?result.as_object().if_contains("ready"):nullptr;
        if(!ready||!ready->is_bool()||!ready->as_bool()){s->applicationReply(request,"application_manual_required",{},result.is_object()?string(result.as_object(),"note").substr(0,640):"无法核对合格岗位，请重新同步。");return;}
        try{s->greetings.emplace(GreetingBatch::validate(result.as_object().at("targets"),selected),scope,seconds());s->greetings->note="请核对全部岗位；本批使用账号默认招呼和在线简历名片，不发送附件。";s->greetingReply(request);}catch(...){s->reply(request,false,"application_invalid");}
    });
}
void greetingTick() {
    if(!greetings||!greetings->active())return;
    auto& run=*greetings;const auto now=std::chrono::steady_clock::now();
    if(seconds()>run.runExpires){stopGreetings("本批执行期限已到，停止后续首联；已处理记录保留。",!run.receipt.empty());return;}
    if(run.awaitNavigation){
        if(now>run.due){stopGreetings("网站加载或插件绑定超时，本批已停止。",!run.receipt.empty());return;}
        if(!ready||navigating||!extensionBound)return;
        run.awaitNavigation=false;run.due=now+std::chrono::seconds(12);run.next=now;
    }
    if(run.busy){if(now>run.due)stopGreetings("网站响应超时，停止本批；结果不明确的岗位不自动重试。",!run.receipt.empty());return;}
    if(now<run.next||!pending.empty()||!writeId.empty()||!ready||!extensionBound||!channel||!channel->available()||!channel->idle())return;
    if(run.expected.empty()){
        if(!run.settingsChecked)greetingNavigate("/web/geek/notify-set?type=greetSet");
        else if(run.index>=run.targets.size()){run.state="completed";run.note="本批处理结束。首联触发与附件发送分别记录，送达仍以网站为准。";greetingReply();reply({},true,"plugin_data_changed");}
        else greetingNavigate("/job_detail/"+string(run.targets[run.index].as_object(),"jobId")+".html");
        return;
    }
    const auto id=run.id;const auto ticket=generation;const std::weak_ptr<State>weak=shared_from_this();
    const auto stageDue=run.due;run.busy=true;run.due=now+std::chrono::seconds(15);
    if(!run.settingsChecked){
        channel->invoke("greetingSettings",{},[weak,id,ticket,stageDue](bool ok,boost::json::value result){
            const auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||!s->greetings||s->greetings->id!=id||!s->greetings->active())return;
            auto& run=*s->greetings;run.busy=false;run.due=stageDue;const auto*enabled=ok&&result.is_object()?result.as_object().if_contains("enabled"):nullptr;
            if(enabled&&enabled->is_bool()&&enabled->as_bool()){run.settingsChecked=true;run.state="running";run.expected.clear();run.note="账号默认招呼已开启，正在逐个核对并首联。";s->greetingReply();}
            else if(std::chrono::steady_clock::now()<run.due)run.next=std::chrono::steady_clock::now()+std::chrono::milliseconds(600);
            else s->stopGreetings(result.is_object()?string(result.as_object(),"note").substr(0,640):"无法核对默认招呼设置，请在网站检查后重新确认。");
        });return;
    }
    auto arguments=run.targets[run.index].as_object();
    channel->invoke("prepare",arguments,[weak,id,ticket,arguments,stageDue](bool ok,boost::json::value result)mutable{
        const auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||!s->greetings||s->greetings->id!=id||!s->greetings->active())return;
        auto& run=*s->greetings;run.busy=false;run.due=stageDue;const auto*r=ok&&result.is_object()?result.as_object().if_contains("ready"):nullptr;
        if(!r||!r->is_bool()||!r->as_bool()){
            const auto state=result.is_object()?string(result.as_object(),"state"):std::string{},note=result.is_object()?string(result.as_object(),"note").substr(0,640):"岗位核对失败，未执行。";
            if(state=="existing_contact"||state=="previous_attempt"||state=="ineligible"){
                run.results.push_back(boost::json::object{{"jobId",arguments.at("jobId")},{"state","skipped"},{"note",note}});++run.index;run.expected.clear();s->greetingReply();
            }else if(ok&&(state=="loading"||state=="manual_required")&&std::chrono::steady_clock::now()<run.due)run.next=std::chrono::steady_clock::now()+std::chrono::milliseconds(600);
            else s->stopGreetings(note);return;
        }
        const auto digest=string(result.as_object(),"contextDigest");if(digest.size()!=64||digest.find_first_not_of("0123456789abcdef")!=std::string::npos){s->stopGreetings("岗位核对码无效，未打招呼。");return;}arguments["contextDigest"]=digest;
        try{
            const auto scope=s->binding();const auto row=s->approvals.propose(arguments,scope,seconds()).as_object();
            if(string(row,"state")!="pending"){s->stopGreetings("该首联已有原生执行记录，请核对网站；不自动重试。");return;}
            const auto claim=s->approvals.claim(string(row,"id"),string(row,"digest"),string(row,"nonce"),scope,seconds()).as_object();
            if(!claim.at("claimed").as_bool()){s->stopGreetings("该首联已领取，不重复执行。");return;}
            run.receipt=string(row,"id");run.execution=string(row,"nonce");run.effectScope=scope;run.busy=true;run.due=std::chrono::steady_clock::now()+std::chrono::seconds(14);
        }catch(...){s->stopGreetings("原生首联记录未能安全保存，未打招呼。");return;}
        s->greetingReply();s->channel->invoke("execute",boost::json::object{{"id",run.execution},{"arguments",arguments}},[weak,id,ticket](bool ok,boost::json::value result){
            const auto s=weak.lock();if(!s||!s->current()||s->generation!=ticket||!s->greetings||s->greetings->id!=id||!s->greetings->active())return;
            auto& run=*s->greetings;const auto*clicked=ok&&result.is_object()?result.as_object().if_contains("clicked"):nullptr;
            const auto outcome=ok&&result.is_object()&&string(result.as_object(),"state")=="observed"&&clicked&&clicked->is_bool()&&clicked->as_bool()?"observed":clicked&&clicked->is_bool()&&!clicked->as_bool()&&string(result.as_object(),"state")=="blocked"?"not_sent":"uncertain";
            const auto note=ok&&result.is_object()?string(result.as_object(),"note").substr(0,640):"首联结果未知，需人工核对；不自动重试。";
            try{s->approvals.finish(run.receipt,run.effectScope,outcome,note);}catch(...){s->stopGreetings("原生首联回执保存失败，停止后续动作。",true);return;}
            run.results.push_back(boost::json::object{{"jobId",run.targets[run.index].as_object().at("jobId")},{"state",outcome},{"note",note},{"receiptId",run.receipt}});run.receipt.clear();run.execution.clear();run.busy=false;
            if(std::string_view(outcome)!="observed"){s->stopGreetings(note,std::string_view(outcome)=="uncertain");return;}
            ++run.index;run.expected.clear();run.next=std::chrono::steady_clock::now()+std::chrono::seconds(2);s->greetingReply();
        });
    });
}
