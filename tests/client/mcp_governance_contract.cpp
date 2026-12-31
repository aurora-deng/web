#include "client/companion/McpRuntime/McpService.h"
#include "client/companion/McpRuntime/McpRegistry.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include <boost/json.hpp>
#include <chrono>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <thread>
using namespace nebula::client;
namespace j=boost::json;
namespace http=boost::beast::http;
namespace {
void check(bool value,const char* message){if(!value)throw std::runtime_error(message);}
std::string value(const j::object& data,const char* key){return std::string(data.at(key).as_string());}
std::string utf8(const std::filesystem::path& path){const auto bytes=path.u8string();return {bytes.begin(),bytes.end()};}
struct Fixture {
    McpService& service;BoundServerSession identity;
    std::pair<unsigned,j::object> call(http::verb method,const std::string& path,j::object body={}){
        ProxyRequest request{method,"/api/local/assistant"+path,11};request.set(http::field::content_type,"application/json");
        request.body()=j::serialize(body);request.prepare_payload();
        const auto reply=service.handle(request,path,identity);
        return {reply.result_int(),j::parse(reply.body()).as_object()};
    }
    j::object okay(http::verb method,const std::string& path,j::object body={}){
        auto [status,result]=call(method,path,std::move(body));
        if(status!=200)throw std::runtime_error("MCP fixture stage "+path+" status "+std::to_string(status)+
            (result.contains("message")?" "+value(result,"message"):""));return result;
    }
    j::object tool(const char* server,const char* name){
        const auto catalog=okay(http::verb::get,"/mcp");
        for(const auto& item:catalog.at("servers").as_array())if(item.as_object().at("id")==server)
            for(const auto& tool:item.as_object().at("tools").as_array())if(tool.as_object().at("name")==name)return tool.as_object();
        throw std::runtime_error("tool not in owned fixture catalog");
    }
    void discover(const char* server){okay(http::verb::post,"/mcp/discover",{{"server",server},{"confirmed",true}});}
};
}
int wmain(int argc,wchar_t**argv){try{
    if(argc!=2)throw std::runtime_error("Existing Python executable required; no installation attempted");
    // Keep the fixture itself short: production also adds its own random run directory.
    const auto root=std::filesystem::current_path()/L"mcp-g"/randomToken().substr(0,16);
    createPrivateDirectory(root/L"documents");
    {std::ofstream text(root/L"documents"/L"reference.txt");text<<"Synthetic reference only";}
    const auto registry=root/L"registry.json";
    {std::ofstream file(registry,std::ios::binary);file<<j::serialize(j::object{{"servers",j::array{}},{"documentDirectory",utf8(root/L"documents")}});}
    McpConfiguration configuration{std::filesystem::path(argv[1]),std::filesystem::current_path()/L"mcp-runtime",registry};
    check(std::filesystem::is_regular_file(configuration.runtimeDirectory/L"builtin_server.py"),"packaged runtime required");
    UpstreamTransport upstream({"localhost",65432,{}});
    // Component fixture only: no web account is created or authenticated here.
    // Host/Origin/session/account checks belong to the separate HTTP contracts.
    const auto identity=upstream.session();
    // Missing launch options must be distinguishable from a disconnected tool.
    // Closed diagnostics never include the configured paths or registry data.
    const auto statusCheck=[&](const char* name,McpConfiguration settings,const char* expected){
        McpService service(root/std::filesystem::path(name),upstream,std::move(settings));
        Fixture fixture{service,identity};const auto result=fixture.okay(http::verb::get,"/mcp");
        check(result.at("configurationStatus")==expected,"wrong MCP startup diagnostic");
        check(result.at("available").as_bool()==(std::string_view(expected)=="configured"),"MCP availability disagrees with diagnostic");
        const auto warning=value(result,"configurationWarning");
        check((warning.empty())==(std::string_view(expected)=="configured"),"missing MCP startup guidance");
        check(warning.find(utf8(root))==std::string::npos,"MCP startup warning leaked a private path");
    };
    auto missing=configuration;missing.python.clear();statusCheck("unset-python",missing,"python-not-configured");
    missing.python=L"python.exe";statusCheck("relative-python",missing,"python-not-configured");
    missing.python=root/L"unavailable.exe";statusCheck("missing-python",missing,"python-unavailable");
    missing=configuration;missing.runtimeDirectory=root/L"missing-runtime";statusCheck("missing-runtime",missing,"runtime-missing");
    const auto emptyRuntime=root/L"empty-runtime";std::filesystem::create_directory(emptyRuntime);
    {std::ofstream script(emptyRuntime/L"mcp_client.py");script<<"# synthetic, never run";}
    missing={configuration.python,emptyRuntime,{}};statusCheck("no-services",missing,"no-services");
    statusCheck("configured",configuration,"configured");
    // Windows executable suffixes are case-insensitive. Discovery still owns
    // file availability checks; loading a registry must never execute a tool.
    const auto caseRegistry=root/L"extension-case.json";
    const auto registryCase=[&](const std::wstring& suffix,int changed){
        auto program=root/L"synthetic-python.exe",node=root/L"synthetic-node.exe",browser=root/L"synthetic-browser.exe";
        if(changed==0)program.replace_extension(suffix);
        if(changed==1)node.replace_extension(suffix);
        if(changed==2)browser.replace_extension(suffix);
        const auto record=j::object{{"servers",j::array{j::object{
            {"id","extension-case"},{"label","Synthetic executable suffix"},{"transport","stdio"},
            {"program",utf8(program)},{"args",j::array{}},
            {"tools",j::array{j::object{{"name","synthetic_read"},{"effect","read"}}}}}}},
            {"browserInspection",j::object{{"node",utf8(node)},{"playwright",utf8(root/L"index.js")},{"browser",utf8(browser)}}}};
        {std::ofstream file(caseRegistry,std::ios::binary);file<<j::serialize(record);}
        return loadMcpRegistry(caseRegistry,configuration.python,configuration.runtimeDirectory,"http://localhost:37127");
    };
    for(const auto* suffix:{L".exe",L".EXE",L".ExE"})for(int changed=0;changed<3;++changed){
        const auto catalog=registryCase(suffix,changed);
        check(catalog.contains("extension-case")&&catalog.contains("browser-inspection"),"Windows executable suffix casing lost a registered tool");
        check(catalog.at("browser-inspection").connection.at("args").as_array().back()=="http://localhost:37127","Browser inspection did not bind the native proxy origin");
    }
    for(const auto* suffix:{L".cmd",L".exe.cmd",L".EXE.bat"})for(int changed=0;changed<3;++changed){
        bool rejected=false;
        try{registryCase(suffix,changed);}catch(const std::runtime_error&){rejected=true;}
        check(rejected,"Non-executable registry path was accepted");
    }
    {
        const auto catalog=registryCase(L".exe",0);
        const auto bound=loadMcpRegistry(caseRegistry,configuration.python,configuration.runtimeDirectory,"http://localhost:37128");
        check(j::serialize(catalog.at("browser-inspection").connection)!=j::serialize(bound.at("browser-inspection").connection),"Changing native origin did not invalidate the grant configuration digest");
        const auto unbound=loadMcpRegistry(caseRegistry,configuration.python,configuration.runtimeDirectory);
        check(unbound.at("browser-inspection").connection.at("args").as_array().back()=="","Unbound inspection silently selected a legacy target");
        for(const auto* origin:{"http://localhost:0","http://localhost:1023","http://localhost:65536", "http://localhost:037127", "http://localhost:37127/", "https://localhost:37127", "http://127.0.0.1:37127", "http://user@localhost:37127", "http://unapproved.invalid:37127"}){
            bool rejected=false;try{loadMcpRegistry(caseRegistry,configuration.python,configuration.runtimeDirectory,origin);}catch(const std::runtime_error&){rejected=true;}
            check(rejected,"Untrusted browser inspection origin was accepted");
        }
        j::object injected{{"servers",j::array{}},{"browserInspection",j::object{{"node",utf8(root/L"node.exe")},{"playwright",utf8(root/L"pw.cjs")},{"browser",utf8(root/L"browser.exe")},{"origin","http://localhost:18090"}}}};
        {std::ofstream file(caseRegistry,std::ios::binary);file<<j::serialize(injected);}
        bool rejected=false;try{loadMcpRegistry(caseRegistry,configuration.python,configuration.runtimeDirectory,"http://localhost:37127");}catch(const std::runtime_error&){rejected=true;}
        check(rejected,"Registry overrode the native browser inspection destination");
    }
    {
        McpService service(root/L"state",upstream,configuration);Fixture fixture{service,identity};
        fixture.discover("office");fixture.discover("documents");
        const auto preview=j::object{{"server","office"},{"tool","create_docx"},
            {"arguments",j::object{{"title","Synthetic"},{"paragraphs",j::array{"Synthetic body"}}}}};
        for(int i=0;i<3;++i)check(fixture.call(http::verb::post,"/mcp/preview",preview).first==400,"ungranted tool was allowed");
        const auto audit=fixture.okay(http::verb::get,"/mcp/audit");
        check(audit.at("items").as_array().size()==3,"denied previews did not all create metadata audits");
        for(const auto& item:audit.at("items").as_array()){
            const auto& row=item.as_object();check(row.at("outcome")=="denied"&&!row.contains("arguments")&&!row.contains("argsHash"),"audit contains parameters or wrong outcome");
        }
        check(fixture.okay(http::verb::get,"/mcp/tasks").at("items").as_array().empty(),"ungranted requests executed");
        check(fixture.call(http::verb::post,"/mcp/authorize",{{"server","office"},{"tool","create_docx"},{"confirmed",true},{"mode","always"}}).first==400,"write received a permanent grant");
        fixture.okay(http::verb::post,"/mcp/authorize",{{"server","office"},{"tool","create_docx"},{"confirmed",true},{"mode","once"}});
        check(fixture.tool("office","create_docx").at("authorized").as_bool()&&!fixture.tool("office","create_xlsx").at("authorized").as_bool(),"grant crossed tool boundaries");
        check(fixture.call(http::verb::post,"/mcp/preview",{{"server","office"},{"tool","create_xlsx"},
            {"arguments",j::object{{"title","Synthetic"},{"rows",j::array{j::array{"Synthetic"}}}}}}).first==400,"grant allowed a different tool to execute");
        const auto draft=fixture.okay(http::verb::post,"/mcp/preview",preview);
        const auto confirmation=j::object{{"id",draft.at("id")},{"digest",draft.at("digest")}};
        check(fixture.call(http::verb::post,"/mcp/confirm",confirmation).first==202,"new job did not return asynchronous acceptance");
        const auto target="/mcp/tasks/"+value(draft,"id");
        const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(20);
        j::object receipt;
        do{
            receipt=fixture.okay(http::verb::get,target);
            const auto state=value(receipt,"state");
            if(state!="queued"&&state!="running")break;
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
        }while(std::chrono::steady_clock::now()<deadline);
        check(receipt.at("state")=="completed","owned Office tool did not finish");
        check(receipt.at("result").as_object().at("structuredContent").as_object().at("name")=="nebula-document.docx","Office receipt was not a document result");
        fixture.okay(http::verb::post,"/mcp/confirm",confirmation);
        check(fixture.okay(http::verb::get,"/mcp/tasks").at("items").as_array().size()==1,"repeated confirmation duplicated a task");
        check(fixture.call(http::verb::post,"/mcp/preview",preview).first==400,"single-use grant was not consumed");
        check(fixture.okay(http::verb::post,"/mcp/authorize",{{"server","documents"},{"tool","list_documents"},{"confirmed",true},{"mode","session"}}).at("expiresIn").as_int64()==7200,"read session grant lifetime changed");
        fixture.okay(http::verb::post,"/mcp/authorize",{{"server","documents"},{"tool","list_documents"},{"confirmed",true},{"mode","always"}});
        service.stop();
    }
    {
        McpService service(root/L"state",upstream,configuration);Fixture fixture{service,identity};fixture.discover("documents");
        check(fixture.tool("documents","list_documents").at("authorized").as_bool(),"trusted read grant did not survive service restart");
        fixture.okay(http::verb::post,"/mcp/stop-all",{{"confirmed",true}});service.stop();
    }
    {
        McpService service(root/L"state",upstream,configuration);Fixture fixture{service,identity};fixture.discover("documents");
        check(!fixture.tool("documents","list_documents").at("authorized").as_bool(),"stop-all did not revoke persistent grants");service.stop();
    }
    const auto statistics=upstream.httpStatistics();check(statistics.connected==0&&statistics.failures==0,"fixture unexpectedly contacted an upstream server");
    std::cout<<"PASS actual native MCP deny audit, tool-scoped grants, once-only Office execution, duplicate confirmation, persistent read grant and revocation; owned programs only, no network\n";
    return 0;
}catch(const std::exception& error){std::cerr<<"FAIL native MCP governance component fixture: "<<error.what()<<'\n';return 1;}}
