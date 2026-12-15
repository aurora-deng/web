// Real WebView2 runtime against a loopback-only synthetic page. No external login.
#include "client/companion/EmbeddedBrowser/EmbeddedBrowserHost.h"
#include <boost/json.hpp>
#include <objbase.h>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <set>
#include <stdexcept>
using namespace nebula::client;
namespace {
constexpr UINT advance=WM_APP+28;
struct Fixture {
    static inline WNDPROC containerProcedure{};static inline unsigned placementEvents{};
    static LRESULT CALLBACK observePlacement(HWND target,UINT message,WPARAM w,LPARAM l){if(message==WM_WINDOWPOSCHANGED)++placementEvents;return CallWindowProcW(containerProcedure,target,message,w,l);}
    HWND window{},mainSurface{},browserContainer{};std::unique_ptr<EmbeddedBrowserHost> host;BrowserIdentity identity;
    std::wstring source=L"http://localhost:18091/career";
    boost::json::array checks,events;boost::json::value lastPluginHint,proposal;boost::json::object draft;std::string sessionA;std::string failure;int phase{};bool finished{},blockedNavigation{},withExtension{},passiveExtension{},idleVisible=true;std::filesystem::path extensionPath;
    void check(bool passed,const char*name){if(!passed)throw std::runtime_error(name);checks.push_back(name);}
    void send(const char*action,const char*id){host->receive(source,boost::json::serialize(boost::json::object{{"type","nebula-browser-command"},{"requestId",id},{"action",action}}));}
    void application(const char*action,const char*id,boost::json::object packet={}){packet["type"]="nebula-browser-command";packet["requestId"]=id;packet["action"]=action;host->receive(source,boost::json::serialize(packet));}
    boost::json::object confirmation()const{const auto&o=proposal.as_object();return {{"id",o.at("id")},{"digest",o.at("digest")},{"nonce",o.at("nonce")}};}
    void bounds(bool visible){host->receive(source,visible?
        R"({"type":"nebula-browser-command","requestId":"shownBounds","action":"bounds","x":0.1,"y":0.1,"width":0.8,"height":0.7})":
        R"({"type":"nebula-browser-command","requestId":"hiddenBounds","action":"bounds","x":0,"y":0,"width":0,"height":0})");}
    bool aligned()const{
        RECT parent{},area{};GetClientRect(window,&parent);GetWindowRect(browserContainer,&area);
        MapWindowPoints(nullptr,window,reinterpret_cast<POINT*>(&area),2);
        return area.left==std::lround(0.1*parent.right)&&area.top==std::lround(0.1*parent.bottom)&&
            area.right==std::lround(0.9*parent.right)&&area.bottom==std::lround(0.8*parent.bottom);
    }
    void displayChecks(){
        // Reproduce the desktop's overlapping main WebView, rather than testing a
        // lone controller that can read the DOM while covered by its sibling.
        SetWindowPos(mainSurface,HWND_TOP,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);
        host->resize();browserContainer=GetWindow(window,GW_CHILD);
        check(browserContainer&&browserContainer!=mainSurface,"browser_above_overlapping_main_surface_after_resize");
        wchar_t name[80]{};GetClassNameW(browserContainer,name,80);
        check(std::wstring_view(name)==L"NebulaEmbeddedBrowserContainer"&&GetParent(browserContainer)==window,"browser_has_owned_child_container");
        check(IsWindowVisible(browserContainer)&&aligned(),"visible_container_matches_physical_viewport");
        RECT area{};GetWindowRect(browserContainer,&area);POINT center{(area.left+area.right)/2,(area.top+area.bottom)/2};ScreenToClient(window,&center);
        check(ChildWindowFromPointEx(window,center,CWP_SKIPINVISIBLE|CWP_SKIPDISABLED|CWP_SKIPTRANSPARENT)==browserContainer,"viewport_hit_test_reaches_browser_instead_of_main_surface");
        bounds(false);check(!IsWindowVisible(browserContainer),"zero_bounds_hide_native_container");
        bounds(true);check(IsWindowVisible(browserContainer)&&GetWindow(window,GW_CHILD)==browserContainer,"restored_bounds_show_browser_above_main_surface");
        SetWindowPos(window,nullptr,0,0,920,700,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE);
        RECT parent{};GetClientRect(window,&parent);SetWindowPos(mainSurface,HWND_TOP,0,0,parent.right,parent.bottom,SWP_NOACTIVATE);
        host->resize();check(aligned()&&GetWindow(window,GW_CHILD)==browserContainer,"parent_resize_preserves_viewport_and_stacking");
        placementEvents=0;containerProcedure=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(browserContainer,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(&observePlacement)));
        for(unsigned n=0;n<20;++n)host->resize();SetWindowLongPtrW(browserContainer,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(containerProcedure));
        check(placementEvents==0,"unchanged_viewport_does_not_reposition_or_toggle_the_native_surface");
    }
    void reply(const std::string&raw){
        try{
            const auto o=boost::json::parse(raw).as_object();const std::string state(o.at("state").as_string()),id(o.at("requestId").as_string());
            events.push_back(boost::json::object{{"state",state},{"request",id},{"ok",o.at("ok")}});
            if(state=="application_manual_required")events.back().as_object()["fixtureNote"]=o.at("value").as_object().at("note");
            if(!o.at("ok").as_bool())if(const auto*v=o.if_contains("value");v&&v->is_object())if(const auto*code=v->as_object().if_contains("code"))events.back().as_object()["code"]=*code;
            if(state=="navigation_blocked"){if(phase==70&&blockedNavigation)throw std::runtime_error("idle_browser_repeated_an_unrequested_navigation");if(!blockedNavigation){blockedNavigation=true;check(true,"non_boss_navigation_cancelled_in_real_runtime");if(phase==4)PostMessageW(window,advance,0,0);}return;}
            if(state=="loading"&&phase==40){check(IsWindowVisible(browserContainer),"reload_keeps_the_existing_browser_surface_visible");return;}
            if(state=="loading"&&phase==70)throw std::runtime_error("idle_browser_started_an_unrequested_navigation");
            if(id=="idleSnapshot"&&phase==71){const auto&snapshot=o.at("value").as_object().at("snapshot").as_object();check(snapshot.at("phase")=="idle","historical_search_runner_is_not_automatically_resumed");check(snapshot.at("note").as_string().find("旧任务")!=boost::json::string::npos,"historical_progress_is_preserved_and_explained");phase=10;PostMessageW(window,advance,0,0);return;}
            if(id=="anonymous"){check(state=="sign_in_required","anonymous_browser_open_denied");return;}
            if((id=="pluginA"||id=="pluginReload"||id=="pluginB"||id=="pluginUpgrade")&&state=="read_complete"){
                const auto&value=o.at("value").as_object();
                if(passiveExtension){check(value.at("installed").as_bool()&&!value.at("enabled").as_bool(),"ordinary_browsing_keeps_the_preinstalled_extension_disabled");check(!value.at("pageHint").as_object().at("panel").as_bool(),"ordinary_browsing_does_not_inject_the_legacy_panel");phase=id=="pluginReload"?41:id=="pluginB"?7:72;PostMessageW(window,advance,0,0);return;}
                if(!value.at("installed").as_bool()||!value.at("enabled").as_bool())throw std::runtime_error("native extension not enabled");
                const auto&hint=value.at("pageHint").as_object();lastPluginHint=hint;if(hint.at("failed").as_bool())throw std::runtime_error("extension initialization failed at "+std::string(hint.at("stage").as_string()));
                if(!hint.at("ready").as_bool()||!hint.at("panel").as_bool()||!hint.at("fixtureWritten").as_bool()){SetTimer(window,3,80,nullptr);return;}
                KillTimer(window,3);
                check(true,"native_profile_extension_installed_and_enabled");
                if(id=="pluginA"){check(!hint.at("fixtureWitness").as_bool(),"extension_starts_in_fresh_account_profile");check(true,"original_helper_panel_started_in_real_extension_world");phase=13;}
                else if(id=="pluginReload"){check(hint.at("fixtureWitness").as_bool(),"real_extension_storage_survives_reload");phase=41;}
                else if(id=="pluginUpgrade"){check(hint.at("fixtureWitness").as_bool(),"extension_update_at_same_installation_path_preserves_storage");identity={"synthetic-site","synthetic-b",3};host->tick();phase=6;}
                else{check(!hint.at("fixtureWitness").as_bool(),"extension_storage_isolated_from_previous_account");phase=7;}
                PostMessageW(window,advance,0,0);return;
            }
            if(state=="ready"&&(phase==72||phase==75)){phase=phase==72?73:76;PostMessageW(window,advance,0,0);return;}
            if(id=="enabledProbe"&&phase==73){const auto&value=o.at("value").as_object();if(!value.at("pageHint").as_object().at("ready").as_bool()){SetTimer(window,3,80,nullptr);return;}check(value.at("enabled").as_bool()&&value.at("pageHint").as_object().at("panel").as_bool(),"explicit_enable_injects_the_preinstalled_panel");phase=74;PostMessageW(window,advance,0,0);return;}
            if(id=="passiveChannel"&&phase==74){check(o.at("value").as_object().at("available").as_bool(),"enabled_panel_has_its_private_extension_page_connection");phase=77;PostMessageW(window,advance,0,0);return;}
            if(id=="lazyPreview"&&phase==77){check(o.at("value").as_object().at("requested").as_bool(),"an_explicit_task_initializes_its_protected_channel_on_demand");phase=78;PostMessageW(window,advance,0,0);return;}
            if(id=="lazyChannel"&&phase==78){check(o.at("value").as_object().at("idle").as_bool(),"a_finished_preview_leaves_the_private_connection_idle");phase=79;PostMessageW(window,advance,0,0);return;}
            if(id=="lazySnapshot"&&phase==79){const auto&snapshot=o.at("value").as_object().at("snapshot").as_object();if(snapshot.if_contains("available")||snapshot.at("event")!="preview_ready"){SetTimer(window,3,80,nullptr);return;}check(snapshot.at("jobs").as_array().size()==1,"protected_preview_collects_only_the_synthetic_page");const auto&job=snapshot.at("jobs").as_array()[0].as_object();draft={{"kind","message"},{"jobId",job.at("jobId")},{"title",job.at("title")},{"company","Synthetic company"},{"recipient","Fixture recruiter"},{"message","Synthetic reviewed native message"},{"resumeName",""}};phase=14;PostMessageW(window,advance,0,0);return;}
            if(id=="disabledProbe"&&phase==76){const auto&value=o.at("value").as_object();check(!value.at("enabled").as_bool()&&!value.at("pageHint").as_object().at("panel").as_bool(),"explicit_disable_returns_to_plain_browsing");phase=2;PostMessageW(window,advance,0,0);return;}
            if(id=="trustedChannel"&&phase==13&&state=="read_complete"){
                const auto&value=o.at("value").as_object();if(!value.at("available").as_bool()){SetTimer(window,3,80,nullptr);return;}
                check(value.at("nativeExtensionChannel").as_bool(),"native_channel_uses_browser_engine_context_metadata");
                check(value.at("identity").as_object().at("extensionWorld").as_bool(),"website_lookalike_global_cannot_impersonate_extension_world");
                check(value.at("identity").as_object().at("mode")=="confirmed-only","trusted_channel_is_separate_from_website_messages");phase=11;PostMessageW(window,advance,0,0);return;
            }
            if(id=="startPreview"&&phase==11&&state=="read_complete"){check(o.at("value").as_object().at("requested").as_bool(),"fixed_preview_command_reaches_extension");phase=12;PostMessageW(window,advance,0,0);return;}
            if(id=="previewSnapshot"&&phase==12&&state=="read_complete"){
                const auto&value=o.at("value").as_object();const auto&snapshot=value.at("snapshot").as_object();
                if(!snapshot.if_contains("available")&&snapshot.at("event")=="error")throw std::runtime_error("synthetic preview failed: "+std::string(snapshot.at("note").as_string()));
                if(snapshot.if_contains("available")||snapshot.at("event")!="preview_ready"){SetTimer(window,3,80,nullptr);return;}
                check(value.at("nativePluginSnapshot").as_bool()&&value.at("ownerKey").as_string().size()==64,"native_binds_plugin_snapshot_to_account_scope");
                check(snapshot.at("jobs").as_array().size()==1,"original_collect_pipeline_publishes_bounded_job_preview");
                const auto&job=snapshot.at("jobs").as_array()[0].as_object();draft={{"kind","message"},{"jobId",job.at("jobId")},{"title",job.at("title")},{"company","Synthetic company"},{"recipient","Fixture recruiter"},{"message","Synthetic reviewed native message"},{"resumeName",""}};
                phase=14;PostMessageW(window,advance,0,0);return;
            }
            if(id=="proposeMessage"&&phase==14){
                check(state=="application_proposed","existing_chat_preparation_reaches_trusted_extension");proposal=o.at("value").as_object().at("proposal");
                check(proposal.as_object().at("state")=="pending"&&proposal.as_object().at("arguments").as_object().at("message")==draft.at("message"),"native_confirmation_binds_the_exact_reviewed_message");
                phase=15;PostMessageW(window,advance,0,0);return;
            }
            if(id=="wrongNonce"&&phase==15){check(state=="application_confirmation_rejected","tampered_confirmation_is_rejected_without_clicking");phase=16;PostMessageW(window,advance,0,0);return;}
            if(id=="confirmMessage"&&phase==16){
                check(state=="application_finished"&&o.at("value").as_object().at("proposal").as_object().at("state")=="observed","native_confirmation_executes_the_synthetic_message_and_observes_its_page_record");
                check(!o.at("value").as_object().at("proposal").as_object().at("result").as_object().at("deliveryVerified").as_bool(),"page_evidence_is_not_reported_as_verified_delivery");phase=17;PostMessageW(window,advance,0,0);return;
            }
            if(id=="repeatMessage"&&phase==17){check(state=="application_result","repeated_native_confirmation_returns_the_previous_record");phase=171;PostMessageW(window,advance,0,0);return;}
            if(id=="messageCatalog"&&phase==171){const auto&jobs=o.at("value").as_object().at("page").as_object().at("jobs").as_array();check(jobs.size()==1&&jobs[0].as_object().at("submission")=="contacted","confirmed_message_updates_the_public_job_catalog");phase=18;PostMessageW(window,advance,0,0);return;}
            if(id=="proposeCancel"&&phase==18){check(state=="application_proposed","second_message_is_only_prepared");proposal=o.at("value").as_object().at("proposal");phase=19;PostMessageW(window,advance,0,0);return;}
            if(id=="cancelProposal"&&phase==19){check(state=="application_cancelled","native_cancellation_is_recorded");phase=20;PostMessageW(window,advance,0,0);return;}
            if(id=="confirmCancelled"&&phase==20){check(state=="application_result"&&o.at("value").as_object().at("proposal").as_object().at("state")=="cancelled","a_cancelled_proposal_cannot_send");phase=21;PostMessageW(window,advance,0,0);return;}
            if(id=="proposeResume"&&phase==21){check(state=="application_proposed","an_exact_selected_synthetic_attachment_can_be_prepared");proposal=o.at("value").as_object().at("proposal");phase=22;PostMessageW(window,advance,0,0);return;}
            if(id=="confirmResume"&&phase==22){check(state=="application_finished"&&o.at("value").as_object().at("proposal").as_object().at("state")=="observed","attachment_confirmation_observes_the_exact_synthetic_filename");phase=23;PostMessageW(window,advance,0,0);return;}
            if(id=="repeatResume"&&phase==23){check(state=="application_result","attachment_confirmation_is_not_replayed");phase=24;PostMessageW(window,advance,0,0);return;}
            if(id=="fixtureEffects"&&phase==24){check(o.at("value").as_object().at("pageHint").as_object().at("fixtureEffects").as_int64()==2,"only_one_message_and_one_attachment_click_occur_in_the_loopback_fixture");phase=25;PostMessageW(window,advance,0,0);return;}
            if(id=="resumeCatalog"&&phase==25){const auto&value=o.at("value").as_object();const auto&jobs=value.at("page").as_object().at("jobs").as_array();check(value.at("nativeJobCatalog").as_bool()&&jobs.size()==1&&jobs[0].as_object().at("submission")=="evidenced"&&!jobs[0].as_object().at("submittedAt").as_string().empty(),"confirmed_attachment_and_timestamp_update_the_public_job_catalog");phase=passiveExtension?75:2;PostMessageW(window,advance,0,0);return;}
            if(id=="upgradeA"&&state=="ready"&&phase==50){phase=51;PostMessageW(window,advance,0,0);return;}
            if(id=="openA"&&state=="ready"&&phase==1){sessionA=std::string(o.at("browserSessionId").as_string());check(!sessionA.empty(),"native_controller_ready");browserContainer=GetWindow(window,GW_CHILD);phase=70;placementEvents=0;containerProcedure=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(browserContainer,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(&observePlacement)));SetTimer(window,4,7000,nullptr);}
            else if(id=="login"&&state=="read_complete"&&phase==2){check(o.at("value").as_object().at("login")=="logged_in_hint","visible_login_hint_read");phase=3;PostMessageW(window,advance,0,0);}
            else if(id=="collect"&&state=="read_complete"&&phase==3){
                const auto&jobs=o.at("value").as_object().at("jobs").as_array();check(jobs.size()==1,"real_dom_jobs_deduplicated");
                check(jobs[0].as_object().at("title").as_string().size()==640,"unicode_title_boundary_passes_native_validation");
                check(jobs[0].as_object().at("company")=="Synthetic company","hidden_company_field_not_returned");
                check(jobs[0].as_object().at("url")=="https://www.zhipin.com/job_detail/fixture_1.html","query_not_returned");phase=4;if(blockedNavigation)PostMessageW(window,advance,0,0);
            }else if(state=="ready"&&phase==40){check(id.empty(),"later_navigation_does_not_reuse_open_request");check(std::string(o.at("browserSessionId").as_string())==sessionA,"reload_keeps_current_browser_identity");phase=withExtension?42:41;PostMessageW(window,advance,0,0);}
            else if(id=="write"&&phase==41){check(state=="unsupported_action","external_write_not_exposed");phase=5;PostMessageW(window,advance,0,0);}
            else if(id=="stale"&&phase==5){check(state=="not_ready","account_switch_discards_browser");phase=withExtension&&!passiveExtension?50:6;PostMessageW(window,advance,0,0);}
            else if(id=="openB"&&state=="ready"&&phase==6){check(std::string(o.at("browserSessionId").as_string())!=sessionA,"new_account_has_new_browser_session");phase=withExtension?60:7;PostMessageW(window,advance,0,0);}
            else if(id=="closedRead"&&phase==7){check(state=="not_ready","closed_browser_rejects_reads");phase=8;PostMessageW(window,advance,0,0);}
            else if(id=="cancelOpen"&&state=="ready")throw std::runtime_error("cancelled initialization became ready");
            else if(!o.at("ok").as_bool()&&state!="cancelled"&&id!="anonymous"&&id!="write"&&id!="stale"&&id!="closedRead")throw std::runtime_error("native runtime failed: "+state);
        }catch(const std::exception&e){failure=e.what();finished=true;PostMessageW(window,WM_CLOSE,0,0);}
    }
    void next(){
        if(phase==0){send("open","anonymous");identity={"synthetic-site","synthetic-a",1};const auto before=events.size();
            host->receive(L"https://untrusted.invalid/",R"({"type":"nebula-browser-command","requestId":"wrongOrigin","action":"open"})");check(before==events.size(),"untrusted_origin_has_no_native_bridge");
            host->receive(source,R"({"type":"nebula-browser-command","requestId":"bounds","action":"bounds","x":0.1,"y":0.1,"width":0.8,"height":0.7})");phase=1;send("open","openA");
        }else if(phase==10)send("plugin_status","pluginA");
        else if(phase==72)send("plugin_enable","enablePlugin");
        else if(phase==73)send("plugin_status","enabledProbe");
        else if(phase==74)send("plugin_channel","passiveChannel");
        else if(phase==75)send("plugin_disable","disablePlugin");
        else if(phase==76)send("plugin_status","disabledProbe");
        else if(phase==77)send("plugin_preview","lazyPreview");
        else if(phase==78)send("plugin_channel","lazyChannel");
        else if(phase==79)send("plugin_snapshot","lazySnapshot");
        else if(phase==71)send("plugin_snapshot","idleSnapshot");
        else if(phase==42)send("plugin_status","pluginReload");
        else if(phase==60)send("plugin_status","pluginB");
        else if(phase==2){displayChecks();send("login_status","login");}
        else if(phase==3)send("collect_jobs","collect");
        else if(phase==4){phase=40;send("reload","reloadA");}
        else if(phase==41)send("submit_application","write");
        else if(phase==5){identity={"synthetic-site","synthetic-b",2};host->tick();check(!IsWindow(browserContainer),"account_switch_destroys_owned_browser_container");send("collect_jobs","stale");}
        else if(phase==13)send("plugin_channel","trustedChannel");
        else if(phase==11)send("plugin_preview","startPreview");
        else if(phase==12)send("plugin_snapshot","previewSnapshot");
        else if(phase==14)application("application_propose","proposeMessage",{{"arguments",draft}});
        else if(phase==15){auto packet=confirmation();packet["nonce"]=std::string(64,'f');application("application_confirm","wrongNonce",packet);}
        else if(phase==16){auto packet=confirmation();packet["arguments"]=boost::json::object{{"message","unreviewed replacement"}};const auto before=events.size();packet["type"]="nebula-browser-command";packet["requestId"]="websiteForgery";packet["action"]="application_confirm";host->receive(L"https://untrusted.invalid/",boost::json::serialize(packet));check(events.size()==before,"website_origin_cannot_confirm_a_native_proposal");application("application_confirm","confirmMessage",packet);}
        else if(phase==171)application("plugin_catalog","messageCatalog",{{"cursor",0}});
        else if(phase==25)application("plugin_catalog","resumeCatalog",{{"cursor",0}});
        else if(phase==17)application("application_confirm","repeatMessage",confirmation());
        else if(phase==18){draft["message"]="Synthetic cancelled message";application("application_propose","proposeCancel",{{"arguments",draft}});}
        else if(phase==19)application("application_cancel","cancelProposal",{{"id",proposal.as_object().at("id")}});
        else if(phase==20)application("application_confirm","confirmCancelled",confirmation());
        else if(phase==21){draft["kind"]="resume";draft["message"]="";draft["resumeName"]="synthetic-reviewed.pdf";application("application_propose","proposeResume",{{"arguments",draft}});}
        else if(phase==22)application("application_confirm","confirmResume",confirmation());
        else if(phase==23)application("application_confirm","repeatResume",confirmation());
        else if(phase==24)send("plugin_status","fixtureEffects");
        else if(phase==50){
            // Only a disposable fixture package is updated, after its controller closes.
            std::ifstream input(extensionPath/L"manifest.json");const std::string text((std::istreambuf_iterator<char>(input)),{});input.close();auto manifest=boost::json::parse(text).as_object();manifest["version"]="3.25.1";
            std::ofstream(extensionPath/L"manifest.json",std::ios::trunc)<<boost::json::serialize(manifest);
            identity={"synthetic-site","synthetic-a",2};send("open","upgradeA");
        }
        else if(phase==51)send("plugin_status","pluginUpgrade");
        else if(phase==6)send("open","openB");
        else if(phase==7){const auto container=GetWindow(window,GW_CHILD);send("close","closeB");check(container!=mainSurface&&!IsWindow(container),"close_destroys_only_owned_browser_container");check(IsWindow(mainSurface),"close_preserves_main_surface");send("login_status","closedRead");}
        else if(phase==8){send("open","cancelOpen");send("close","cancelClose");SetTimer(window,2,2000,nullptr);}
    }
};
LRESULT CALLBACK procedure(HWND window,UINT message,WPARAM w,LPARAM l){
    if(message==WM_NCCREATE)SetWindowLongPtrW(window,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    auto*s=reinterpret_cast<Fixture*>(GetWindowLongPtrW(window,GWLP_USERDATA));if(!s)return DefWindowProcW(window,message,w,l);
    try{
        if(message==advance){s->next();return 0;}
        if(message==WM_TIMER&&w==1){s->host->tick();if(s->phase==70){s->host->resize();s->idleVisible=s->idleVisible&&IsWindowVisible(s->browserContainer);}return 0;}
        if(message==WM_TIMER&&w==4){KillTimer(window,4);SetWindowLongPtrW(s->browserContainer,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(Fixture::containerProcedure));s->check(s->idleVisible,"idle_browser_remains_visible_without_plugin_actions");s->check(Fixture::placementEvents==0,"idle_ticks_do_not_move_or_toggle_the_native_surface");s->phase=s->withExtension?(s->passiveExtension?10:71):2;PostMessageW(window,advance,0,0);return 0;}
        if(message==WM_TIMER&&w==3){KillTimer(window,3);s->next();return 0;}
        if(message==WM_TIMER&&w==2){s->check(s->phase==8,"cancelled_initialization_stays_closed");s->finished=true;PostMessageW(window,WM_CLOSE,0,0);return 0;}
        if(message==WM_CLOSE){s->host->close();DestroyWindow(window);PostQuitMessage(0);return 0;}
    }catch(const std::exception&e){s->failure=e.what();s->finished=true;PostMessageW(window,WM_CLOSE,0,0);return 0;}
    return DefWindowProcW(window,message,w,l);
}
}
int wmain(int argc,wchar_t**argv){
    if(argc<6||argc>8)return 2;Fixture fixture;fixture.check(!EmbeddedBrowserHost::Options{}.activateExtension,"new_hosts_default_to_plain_browsing");fixture.withExtension=argc>=7;fixture.passiveExtension=argc==8&&std::wstring_view(argv[7])==L"passive";if(argc>=7)fixture.extensionPath=argv[6];const auto com=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);if(FAILED(com))return 3;
    const auto loader=LoadLibraryExW(argv[1],nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);if(!loader){CoUninitialize();return 4;}
    WNDCLASSW type{};type.lpfnWndProc=procedure;type.hInstance=GetModuleHandleW(nullptr);type.lpszClassName=L"NebulaSyntheticBrowserContract";RegisterClassW(&type);
    fixture.window=CreateWindowExW(0,type.lpszClassName,L"Synthetic browser contract",WS_OVERLAPPEDWINDOW,0,0,1000,800,nullptr,nullptr,type.hInstance,&fixture);
    RECT client{};GetClientRect(fixture.window,&client);
    fixture.mainSurface=CreateWindowExW(0,L"STATIC",L"Synthetic main surface",WS_CHILD|WS_VISIBLE|SS_BLACKRECT,0,0,client.right,client.bottom,fixture.window,nullptr,type.hInstance,nullptr);
    ShowWindow(fixture.window,SW_SHOWNOACTIVATE);
    fixture.host=std::make_unique<EmbeddedBrowserHost>(EmbeddedBrowserHost::Options{fixture.window,loader,std::filesystem::path(argv[2]),std::filesystem::path(argv[3]),L"http://localhost:18091",[&]{return fixture.identity;},[&](const std::string&value){fixture.reply(value);},argv[4],argc>=7?std::filesystem::path(argv[6]):std::filesystem::path{},!fixture.passiveExtension});
    SetTimer(fixture.window,1,100,nullptr);PostMessageW(fixture.window,advance,0,0);
    const auto expires=GetTickCount64()+35000;MSG message{};
    while(!fixture.finished&&GetTickCount64()<expires){while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE)){if(message.message==WM_QUIT){fixture.finished=true;break;}TranslateMessage(&message);DispatchMessageW(&message);}Sleep(10);}
    if(!fixture.finished)fixture.failure="native runtime test timed out";
    fixture.host.reset();if(IsWindow(fixture.window))DestroyWindow(fixture.window);FreeLibrary(loader);CoUninitialize();
    const bool passed=fixture.failure.empty()&&fixture.phase==8;
    std::ofstream out(std::filesystem::path(argv[5]),std::ios::binary);out<<boost::json::serialize(boost::json::object{{"passed",passed},{"checks",fixture.checks},{"events",fixture.events},{"lastPluginHint",fixture.lastPluginHint},{"error",fixture.failure},{"externalNetwork",false}})<<'\n';
    std::cout<<(passed?"native embedded browser contract passed":"native embedded browser contract failed")<<'\n';return passed?0:1;
}
