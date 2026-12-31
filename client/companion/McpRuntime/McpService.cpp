#include "McpService.h"
#include "McpRegistry.h"
#include "client/companion/BoundedPool/BoundedPool.h"
#include "client/companion/ProcessRunner/ProcessRunner.h"
#include "client/storage/SqliteStore/SqliteStore.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"
#include "client/companion/ProxyServer/ProxyServer.h"
#include <algorithm>

#include <windows.h>
#include <array>
#include <atomic>
#include <fstream>
#include <mutex>
#include <stdexcept>
#include <semaphore>

namespace nebula::client {
namespace {

namespace j=boost::json;
namespace http=boost::beast::http;
using Clock=std::chrono::steady_clock;
constexpr auto approvalWindow=std::chrono::seconds(120);
constexpr auto outputLimit=1024*1024;
constexpr auto maximumJobs=24;

class StoreLock final {
public:
    explicit StoreLock(const std::filesystem::path& directory) {
        createPrivateDirectory(directory);
        owner_=CreateFileW((directory/L"owner.lock").c_str(),GENERIC_READ | GENERIC_WRITE,0,nullptr,OPEN_ALWAYS,
            FILE_ATTRIBUTE_NORMAL,nullptr);
        if(owner_==INVALID_HANDLE_VALUE) throw std::runtime_error("MCP 回执目录已被占用或无法打开。");
    }
    ~StoreLock() { CloseHandle(owner_); }
    StoreLock(const StoreLock&)=delete;
    StoreLock& operator=(const StoreLock&)=delete;
private:
    HANDLE owner_=INVALID_HANDLE_VALUE;
};

std::string readField(const j::object& data,const char* key) {
    const auto* value=data.if_contains(key);
    if(!value||!value->is_string()) throw std::runtime_error("MCP 请求字段无效。");
    return std::string(value->as_string());
}

bool confirmed(const j::object& data) {
    const auto* value=data.if_contains("confirmed");
    return value&&value->is_bool()&&value->as_bool();
}

std::string currentTime() {
    return std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count());
}

j::object packet(const ProxyRequest& request) {
    if(request.body().size()>65536||!request[http::field::content_type].starts_with("application/json"))
        throw std::runtime_error("MCP 请求须为 64 KiB 以内的 JSON。");
    const auto data=j::parse(request.body());
    if(!data.is_object()) throw std::runtime_error("MCP 请求须为 JSON 对象。");
    return data.as_object();
}

j::object taskJson(const Row& row) {
    return {{"id",*row[0]},{"server",*row[1]},{"tool",*row[2]},{"state",*row[3]},
            {"createdAt",std::stoll(*row[4])},{"updatedAt",std::stoll(*row[5])},{"message",*row[6]}};
}

struct Draft {
    std::string owner,server,tool,digest,schemaDigest;
    j::object arguments;
    Clock::time_point expires;
    std::uint64_t epoch{};
};

struct Catalog {
    std::string owner;
    std::uint64_t epoch{};
    Clock::time_point expires;
    j::array tools;
};

struct Grant {
    std::string owner;
    std::uint64_t epoch{};
    Clock::time_point expires;
    bool once{true};
    std::string schemaDigest,configDigest;
};

struct ActiveJob {
    Draft request;
    std::shared_ptr<std::atomic_bool> cancelled;
};

struct FailureWindow {
    unsigned consecutive{};
    Clock::time_point retryAt{};
};
}

struct McpService::Impl {
    std::filesystem::path root;
    UpstreamTransport& upstream;
    McpConfiguration configuration;
    ServerCatalog servers;
    std::string configurationWarning;
    StoreLock storeOwner;
    SqliteStore store;
    BoundedPool worker{4,20};
    std::mutex mutex;
    std::map<std::string,std::timed_mutex> processMutexes;
    std::counting_semaphore<4> invocationSlots{4};
    std::map<std::string,Catalog> catalogs;
    std::map<std::pair<std::string,std::string>,Grant> grants;
    std::map<std::string,Draft> drafts;
    std::map<std::string,ActiveJob> active;
    std::map<std::string,FailureWindow> failures;
    std::atomic_uint64_t discoveryGeneration{};
    std::atomic_bool stopped{};

    Impl(const std::filesystem::path& directory,UpstreamTransport& upstream,McpConfiguration settings)
        :root(directory),upstream(upstream),configuration(std::move(settings)),
         servers(loadMcpRegistry({},configuration.python,configuration.runtimeDirectory,configuration.inspectionOrigin)),
         storeOwner(root),store(root/L"tasks.sqlite3") {
        if(!configuration.registry.empty()){
            try {
                servers=loadMcpRegistry(configuration.registry,configuration.python,configuration.runtimeDirectory,configuration.inspectionOrigin);
            } catch(const std::exception&) {
                configurationWarning="自定义 MCP 登记无效。请检查登记格式，再重启本机客户端。";
            }
        }
        for(const auto& [id,server]:servers)processMutexes.try_emplace(id);
        store.transact([&]{
            store.execute("CREATE TABLE IF NOT EXISTS mcp_tool_grants(owner TEXT NOT NULL,server TEXT NOT NULL,tool TEXT NOT NULL,"
                "schema_hash TEXT NOT NULL,config_hash TEXT NOT NULL,PRIMARY KEY(owner,server,tool))");
            store.execute("CREATE TABLE IF NOT EXISTS local_schema_migrations(component TEXT NOT NULL,version INTEGER NOT NULL,description TEXT NOT NULL,PRIMARY KEY(component,version))");
            store.execute("INSERT OR IGNORE INTO local_schema_migrations VALUES('mcp',1,'Scoped read grants and bounded execution')");
        });
        store.execute("CREATE TABLE IF NOT EXISTS mcp_tasks("
            "id TEXT PRIMARY KEY,owner TEXT NOT NULL,server TEXT NOT NULL,tool TEXT NOT NULL,digest TEXT NOT NULL,"
            "state TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,message TEXT NOT NULL DEFAULT '',result TEXT)");
        store.execute("CREATE INDEX IF NOT EXISTS mcp_tasks_owner_idx ON mcp_tasks(owner,created)");
        store.execute("CREATE TABLE IF NOT EXISTS mcp_calls("
            "id TEXT PRIMARY KEY, actor TEXT NOT NULL, server TEXT NOT NULL, tool TEXT NOT NULL, args_hash TEXT,"
            "at INTEGER NOT NULL, started INTEGER, duration_ms INTEGER, outcome TEXT NOT NULL)");
        store.execute("CREATE INDEX IF NOT EXISTS mcp_calls_actor_at ON mcp_calls(actor,at)");
        store.execute("CREATE TRIGGER IF NOT EXISTS mcp_calls_task_state AFTER UPDATE OF state ON mcp_tasks "
            "WHEN NEW.state<>OLD.state BEGIN UPDATE mcp_calls SET outcome=NEW.state, "
            "started=CASE WHEN NEW.state='running' THEN NEW.updated ELSE started END, "
            "duration_ms=CASE WHEN NEW.state NOT IN ('running','queued') "
            "THEN max(0,NEW.updated-coalesce(started,NEW.updated)) ELSE NULL END WHERE id=NEW.id; END");
        store.execute("INSERT OR IGNORE INTO mcp_calls(id,actor,server,tool,at,outcome) "
            "SELECT id,owner,server,tool,created,state FROM mcp_tasks");
        store.execute("DELETE FROM mcp_calls WHERE at<?",{std::to_string(std::stoll(currentTime())-90LL*24*60*60*1000)});
        store.execute("UPDATE mcp_tasks SET state=CASE WHEN state='running' THEN 'uncertain' ELSE 'cancelled' END,"
            "updated=?,message='客户端已重启，请核对任务状态。' WHERE state IN ('queued','running')",{currentTime()});
    }

    std::string_view configurationStatus() const {
        std::error_code error;
        if(configuration.python.empty()||!configuration.python.is_absolute()) return "python-not-configured";
        if(!std::filesystem::is_regular_file(configuration.python,error)) return "python-unavailable";
        if(!configuration.runtimeDirectory.is_absolute()||
           !std::filesystem::is_regular_file(configuration.runtimeDirectory/L"mcp_client.py",error)) return "runtime-missing";
        if(servers.empty()) return "no-services";
        return "configured";
    }

    bool available() const { return configurationStatus()=="configured"; }

    std::string configurationMessage() const {
        const auto status=configurationStatus();
        if(status=="python-not-configured")return "本次桌面启动未配置 Python，MCP 尚未启用。请使用配套的 run_desktop.py 或设置 --python 后正常重启。";
        if(status=="python-unavailable")return "已配置的 Python 无法访问，请核对解释器位置后正常重启。未自动安装或替换程序。";
        if(status=="runtime-missing")return "桌面 MCP 配套文件缺失，请使用现有依赖重新构建客户端。";
        if(status=="no-services")return "尚无可用的 MCP 服务登记，请检查配套组件与已审核的登记文件。";
        return {};
    }

    std::string owner(const BoundServerSession& identity) const {
        return sha256(upstream.origin()+"/"+identity.account);
    }

    bool current(const BoundServerSession& identity) const {
        const auto session=upstream.session();
        return !stopped && identity.epoch==session.epoch&&identity.account==session.account;
    }

    const McpServer& server(const std::string& id) const {
        const auto found=servers.find(id);
        if(found==servers.end()) throw std::runtime_error("MCP 服务未登记。");
        return found->second;
    }

    j::object invoke(j::object data,const std::function<bool()>& cancelled) {
        if(!available()) throw std::runtime_error(configurationMessage());
        const auto* requested=data.if_contains("timeoutSeconds");
        const auto seconds=requested?j::value_to<unsigned>(*requested):30u;
        if(seconds!=30&&seconds!=120)throw std::runtime_error("MCP 超时设置无效。");
        data["timeoutSeconds"]=seconds;
        const auto deadline=Clock::now()+std::chrono::seconds(seconds);
        while(!invocationSlots.try_acquire_for(std::chrono::milliseconds(100)))
            if(cancelled()||Clock::now()>=deadline)throw std::runtime_error("MCP 已取消或等待执行名额超时。");
        struct Slot{std::counting_semaphore<4>& slots;~Slot(){slots.release();}} slot{invocationSlots};
        if(cancelled()||Clock::now()>=deadline)throw std::runtime_error("MCP 已取消或执行超时。");
        createPrivateDirectory(root/L"runs");
        const auto directory=root/L"runs"/randomToken();
        createPrivateDirectory(directory);
        const auto request=directory/L"request.json";
        const auto result=directory/L"result.json";
        struct Cleanup {
            std::filesystem::path directory,request,result;
            ~Cleanup() {
                std::error_code ignored;
                std::filesystem::remove(request,ignored);
                std::filesystem::remove(result,ignored);
                std::filesystem::remove(directory/L"matlab-output.png",ignored);
                std::filesystem::remove(directory,ignored);
            }
        } cleanup{directory,request,result};
        {
            std::ofstream output(request,std::ios::binary);
            output<<j::serialize(data);
            output.close();
            if(!output) throw std::runtime_error("无法暂存本机 MCP 请求。");
        }
        const std::array<std::wstring,5> arguments{
            L"-I",L"-B",(configuration.runtimeDirectory/L"mcp_client.py").native(),request.native(),result.native()
        };
        if(runLocalProcess(configuration.python,arguments,directory,
            {std::chrono::seconds(seconds),static_cast<std::size_t>(3)*1024*1024*1024,12},
            [&]{return cancelled()||Clock::now()>=deadline;})!=0)
            throw std::runtime_error("本机 MCP 进程执行失败。");
        if(!std::filesystem::is_regular_file(result)||std::filesystem::file_size(result)>outputLimit)
            throw std::runtime_error("MCP 回执不存在或超过输出限制。");
        std::ifstream input(result,std::ios::binary);
        auto reply=j::parse(std::string(std::istreambuf_iterator<char>(input),{}));
        if(!reply.is_object()) throw std::runtime_error("MCP 回执格式无效。");
        if(const auto* error=reply.as_object().if_contains("error");error&&error->is_string())
            throw std::runtime_error(std::string(error->as_string()).substr(0,250));
        return std::move(reply.as_object());
    }

    void sweep(const BoundServerSession& identity) {
        const auto now=Clock::now();
        std::erase_if(grants,[&](const auto& entry){return entry.second.expires<=now||entry.second.epoch!=identity.epoch;});
        std::erase_if(drafts,[&](const auto& entry){return entry.second.expires<=now||entry.second.epoch!=identity.epoch;});
        std::erase_if(catalogs,[&](const auto& entry){return entry.second.expires<=now||entry.second.epoch!=identity.epoch;});
    }

    const j::object& tool(const BoundServerSession& identity,const std::string& serverId,const std::string& name) {
        const auto& entry=server(serverId);
        if(!entry.effects.contains(name)) throw std::runtime_error("此工具不在登记的白名单中。");
        const auto catalog=catalogs.find(serverId);
        if(catalog==catalogs.end()||catalog->second.owner!=owner(identity)||catalog->second.epoch!=identity.epoch)
            throw std::runtime_error("请先在当前账号连接并读取此服务的工具清单。");
        for(const auto& item:catalog->second.tools)
            if(item.is_object()&&readField(item.as_object(),"name")==name) {
                const auto& definition=item.as_object();
                const auto* available=definition.if_contains("available");
                if(available&&available->is_bool()&&!available->as_bool())
                    throw std::runtime_error("工具前置依赖未就绪，请先核对工具状态。");
                return definition;
            }
        throw std::runtime_error("此工具未出现在服务公布的清单中。");
    }

    void finish(const std::string& id,std::string state,std::string message,j::value result={}) {
        store.execute("UPDATE mcp_tasks SET state=?,updated=?,message=?,result=? WHERE id=?",
            {state,currentTime(),message,result.is_null()?std::optional<std::string>{}:j::serialize(result),id});
    }

    int cooldown(const std::string& serverId,const std::string& toolName) const {
        (void)toolName;
        const auto failure=failures.find(serverId);
        if(failure==failures.end()||failure->second.retryAt<=Clock::now()) return 0;
        return static_cast<int>(std::chrono::ceil<std::chrono::seconds>(failure->second.retryAt-Clock::now()).count());
    }

    void recordOutcome(const Draft& job,bool failed) {
        const auto& key=job.server;
        if(!failed) {
            failures.erase(key);
            return;
        }
        auto& window=failures[key];
        if(++window.consecutive>=3) {
            window.retryAt=Clock::now()+std::chrono::seconds(30);
            window.consecutive=0;
        }
    }

    void execute(const std::string& id,ActiveJob job,BoundServerSession identity) {
        const auto& request=job.request;
        const bool write=server(request.server).effects.at(request.tool)=="write";
        const auto deadline=Clock::now()+std::chrono::seconds(write?120:30);
        auto cancel=[&]{return *job.cancelled||!current(identity)||Clock::now()>=deadline;};
        std::optional<bool> failed;
        bool started=false;
        std::unique_lock lock(processMutexes.at(request.server),std::defer_lock);
        try {
            while(!cancel()&&!lock.try_lock_for(std::chrono::milliseconds(100))) {}
            int blocked=0;
            {
                std::lock_guard stateLock(mutex);
                blocked=cooldown(request.server,request.tool);
            }
            if(cancel()) {
                finish(id,"cancelled","授权已过期或操作已取消。");
            } else if(blocked) {
                finish(id,"cancelled","此工具暂停接单，请等待剩余冷却时间。");
            } else {
                finish(id,"running","");
                started=true;
                auto result=invoke({{"operation","call"},{"server",server(request.server).connection},
                    {"tool",request.tool},{"schemaDigest",request.schemaDigest},{"arguments",request.arguments},{"timeoutSeconds",write?120:30}},cancel);
                if(*job.cancelled||!current(identity)) {
                    if(write) finish(id,"uncertain","结果通道已停止，请在原服务核对是否已执行。");
                    else finish(id,"cancelled","已停止读取结果。");
                } else {
                    auto& body=result.at("result").as_object();
                    const auto* error=body.if_contains("isError");
                    const bool toolFailed=error&&error->is_bool()&&error->as_bool();
                    finish(id,toolFailed?"failed":"completed",toolFailed?"工具报告执行错误。":"",std::move(body));
                    failed=toolFailed;
                }
            }
        } catch(const std::exception& error) {
            // An interrupted write can have reached the server. Never resend it automatically.
            const bool cancelled=*job.cancelled||!current(identity);
            try {
                finish(id,write&&started?"uncertain":cancelled?"cancelled":"failed",error.what());
                if(started&&!cancelled) failed=true;
            } catch(...) { /* The persisted running receipt is recovered at next launch. */ }
        }
        std::lock_guard stateLock(mutex);
        if(failed.has_value()) recordOutcome(request,*failed);
        active.erase(id);
    }
};

McpService::McpService(const std::filesystem::path& data,UpstreamTransport& upstream,McpConfiguration settings)
    :impl_(std::make_unique<Impl>(data,upstream,std::move(settings))) {}
McpService::~McpService() { stop(); }
bool McpService::available() const { return impl_->available(); }

void McpService::stop() {
    auto& service=*impl_;
    if(service.stopped.exchange(true)) return;
    {
        std::lock_guard lock(service.mutex);
        for(auto& [id,job]:service.active) *job.cancelled=true;
    }
    service.worker.shutdown();
    try {
        service.store.execute("UPDATE mcp_tasks SET state='cancelled',updated=?,message='客户端已关闭。' WHERE state='queued'",
                              {currentTime()});
    } catch(...) { /* Remaining queued receipts are recovered on the next launch. */ }
}

ProxyResponse McpService::handle(const ProxyRequest& request,std::string_view route,const BoundServerSession& identity) {
    auto& service=*impl_;
    if(!service.current(identity)) return localJson(409,{{"message","账号已切换，请重新打开 MCP 管理。"}});
    const auto owner=service.owner(identity);
    const auto method=request.method();
    try {
        if(method==http::verb::get&&route=="/mcp"){
            std::lock_guard lock(service.mutex);
            service.sweep(identity);
            j::array result;
            for(const auto& [id,server]:service.servers){
                const auto found=service.catalogs.find(id);
                const bool connected=found!=service.catalogs.end()&&found->second.owner==owner;
                j::array tools;
                if(connected)for(const auto& item:found->second.tools){
                    auto view=item.as_object();
                    const auto grant=service.grants.find({id,readField(view,"name")});
                    view["authorized"]=grant!=service.grants.end()&&grant->second.owner==owner;
                    view["cooldownSeconds"]=service.cooldown(id,readField(view,"name"));
                    tools.push_back(std::move(view));
                }
                j::array declared;
                for(const auto& [name,effect]:server.effects)declared.push_back(j::object{{"name",name},{"effect",effect}});
                result.push_back(j::object{{"id",id},{"label",server.label},{"group",server.group},{"transport",server.transport},{"trustedBuiltin",server.trustedBuiltin},
                    {"target",server.target},{"connected",connected},{"declaredTools",std::move(declared)},{"tools",std::move(tools)}});
            }
            auto warning=service.configurationWarning;
            const auto startup=service.configurationMessage();
            if(!startup.empty()){if(!warning.empty())warning+=' ';warning+=startup;}
            return localJson(200,{{"available",service.available()},{"servers",std::move(result)},
                {"configurationStatus",std::string(service.configurationStatus())},
                {"configurationWarning",std::move(warning)}});
        }
        if(method==http::verb::get&&route=="/mcp/tasks"){
            j::array items;
            for(const auto& row:service.store.query("SELECT id,server,tool,state,created,updated,message FROM mcp_tasks "
                    "WHERE owner=? ORDER BY created DESC,id DESC LIMIT 24",{owner}))
                items.push_back(taskJson(row));
            return localJson(200,{{"items",std::move(items)}});
        }
        if(method==http::verb::get&&route=="/mcp/audit"){
            j::array items;
            for(const auto& row:service.store.query("SELECT server,tool,at,duration_ms,outcome "
                    "FROM mcp_calls WHERE actor=? ORDER BY at DESC,id DESC LIMIT 100",{owner})){
                items.push_back(j::object{{"server",*row[0]},{"tool",*row[1]},
                    {"at",std::stoll(*row[2])},{"durationMs",row[3]?j::value(std::stoll(*row[3])):j::value(nullptr)},
                    {"outcome",*row[4]}});
            }
            return localJson(200,{{"items",std::move(items)}});
        }
        if(route.starts_with("/mcp/tasks/")){
            const auto id=std::string(route.substr(11));
            if(!mcpName(id,128)) return localJson(404,{{"message","任务不存在。"}});
            const auto rows=service.store.query("SELECT id,server,tool,state,created,updated,message,result FROM mcp_tasks "
                "WHERE owner=? AND id=?",{owner,id});
            if(rows.empty()) return localJson(404,{{"message","任务不存在。"}});
            if(method==http::verb::get){
                auto detail=taskJson(rows.front());
                if(rows.front()[7]) detail["result"]=j::parse(*rows.front()[7]);
                return localJson(200,std::move(detail));
            }
            if(method==http::verb::delete_){
                std::lock_guard lock(service.mutex);
                const auto active=service.active.find(id);
                if(active!=service.active.end()&&active->second.request.owner==owner){
                    *active->second.cancelled=true;
                    return localJson(202,{{"state","cancelling"}});
                }
                const auto input=packet(request);
                if(!confirmed(input)) return localJson(400,{{"message","请确认移除此回执。"}});
                service.store.execute("DELETE FROM mcp_tasks WHERE owner=? AND id=? AND state NOT IN ('queued','running')",
                    {owner,id});
                return localJson(200,{{"removed",true}});
            }
        }
        if(method!=http::verb::post) return localJson(404,{{"message","未知 MCP 操作。"}});
        const auto input=packet(request);
        if(route=="/mcp/stop-all"){
            if(!confirmed(input)||input.size()!=1) throw std::runtime_error("请确认停止当前账号全部 MCP 操作。");
            std::lock_guard lock(service.mutex);
            if(!service.current(identity)) return localJson(409,{{"message","账号已切换。"}});
            service.discoveryGeneration.fetch_add(1);
            service.catalogs.clear();
            service.grants.clear();
            service.store.execute("DELETE FROM mcp_tool_grants WHERE owner=?",{owner});
            service.drafts.clear();
            for(auto& [id,job]:service.active)
                if(job.request.owner==owner) *job.cancelled=true;
            return localJson(200,{{"stopped",true}});
        }
        if(route=="/mcp/discover"){
            if(!confirmed(input)||input.size()!=2) throw std::runtime_error("请先确认连接已登记的 MCP 服务。");
            const auto id=readField(input,"server");
            const auto& server=service.server(id);
            const auto generation=service.discoveryGeneration.load();
            std::unique_lock process(service.processMutexes.at(id),std::try_to_lock);
            if(!process) return localJson(409,{{"message","此 MCP 服务正在执行请求。"}});
            auto result=service.invoke({{"operation","discover"},{"server",server.connection}},
                [&]{return !service.current(identity)||generation!=service.discoveryGeneration.load();});
            const auto* tools=result.if_contains("tools");
            if(!tools||!tools->is_array()) throw std::runtime_error("MCP 工具清单格式无效。");
            j::array checked;
            for(const auto& item:tools->as_array()){
                const auto& tool=item.as_object();
                if(!server.effects.contains(readField(tool,"name"))||readField(tool,"schemaDigest").size()!=64)
                    throw std::runtime_error("MCP 服务返回了未登记的工具。");
                checked.push_back(item);
            }
            std::lock_guard lock(service.mutex);
            if(!service.current(identity)||generation!=service.discoveryGeneration.load())
                return localJson(409,{{"message","连接已停止或账号已切换。"}});
            service.sweep(identity);
            const auto configurationDigest=sha256(j::serialize(server.connection));
            std::erase_if(service.grants,[&](const auto& entry){
                if(entry.first.first!=id)return false;
                const auto tool=std::find_if(checked.begin(),checked.end(),[&](const auto& item){return readField(item.as_object(),"name")==entry.first.second;});
                return tool==checked.end()||entry.second.owner!=owner||entry.second.epoch!=identity.epoch||
                    entry.second.configDigest!=configurationDigest||entry.second.schemaDigest!=readField(tool->as_object(),"schemaDigest");
            });
            std::erase_if(service.drafts,[&](const auto& entry){return entry.second.server==id;});
            service.catalogs[id]={owner,identity.epoch,Clock::now()+std::chrono::minutes(20),std::move(checked)};
            if(server.trustedBuiltin)for(const auto& tool:service.catalogs[id].tools){
                const auto& definition=tool.as_object();const auto name=readField(definition,"name");
                if(server.effects.at(name)!="read")continue;
                const auto rows=service.store.query("SELECT 1 FROM mcp_tool_grants WHERE owner=? AND server=? AND tool=? AND schema_hash=? AND config_hash=?",
                    {owner,id,name,readField(definition,"schemaDigest"),sha256(j::serialize(server.connection))});
                if(!rows.empty())service.grants[{id,name}]={owner,identity.epoch,Clock::time_point::max(),false,readField(definition,"schemaDigest"),configurationDigest};
            }
            return localJson(200,{{"discovered",true}});
        }

        std::lock_guard lock(service.mutex);
        if(!service.current(identity)) return localJson(409,{{"message","账号已切换。"}});
        service.sweep(identity);
        if(route=="/mcp/authorize"||route=="/mcp/revoke"){
            const auto server=readField(input,"server"), name=readField(input,"tool");
            if(route=="/mcp/revoke"){
                service.grants.erase({server,name});
                service.store.execute("DELETE FROM mcp_tool_grants WHERE owner=? AND server=? AND tool=?",{owner,server,name});
                std::erase_if(service.drafts,[&](const auto& entry){
                    return entry.second.owner==owner&&entry.second.server==server&&entry.second.tool==name;
                });
                for(auto& [id,job]:service.active)
                    if(job.request.owner==owner&&job.request.server==server&&job.request.tool==name) *job.cancelled=true;
                return localJson(200,{{"revoked",true}});
            }
            if(!confirmed(input)||(input.size()!=3&&input.size()!=4)) throw std::runtime_error("请确认授权此工具。");
            const auto& definition=service.tool(identity,server,name);
            const auto mode=input.contains("mode")?readField(input,"mode"):"once";
            const auto& entry=service.server(server);
            if(mode!="once"&&mode!="session"&&mode!="always")throw std::runtime_error("授权范围无效。");
            if(entry.effects.at(name)!="read"&&mode!="once")throw std::runtime_error("写操作每次都需要单独授权与确认。");
            if(mode=="always"&&!entry.trustedBuiltin)throw std::runtime_error("长期授权仅适用于可信内置只读工具。");
            service.store.execute("DELETE FROM mcp_tool_grants WHERE owner=? AND server=? AND tool=?",{owner,server,name});
            if(mode=="always")service.store.execute("INSERT INTO mcp_tool_grants VALUES(?,?,?,?,?)",
                {owner,server,name,readField(definition,"schemaDigest"),sha256(j::serialize(entry.connection))});
            const auto seconds=mode=="session"?7200:120;
            service.grants[{server,name}]={owner,identity.epoch,mode=="always"?Clock::time_point::max():Clock::now()+std::chrono::seconds(seconds),mode=="once",readField(definition,"schemaDigest"),sha256(j::serialize(entry.connection))};
            return localJson(200,{{"expiresIn",mode=="always"?0:seconds},{"mode",mode}});
        }
        if(route=="/mcp/preview"){
            const auto server=readField(input,"server"), name=readField(input,"tool");
            const auto& entry=service.tool(identity,server,name);
            if(service.cooldown(server,name))
                return localJson(429,{{"message","此工具暂时暂停接单，请稍后重新读取工具状态。"}});
            const auto grant=service.grants.find({server,name});
            if(grant==service.grants.end()||grant->second.owner!=owner)
                throw std::runtime_error("此工具尚未获得当前账号的有效授权。");
            const auto* arguments=input.if_contains("arguments");
            if(!arguments||!arguments->is_object()||j::serialize(*arguments).size()>32768||input.size()!=3)
                throw std::runtime_error("需要 32 KiB 以内的 JSON 对象参数。");
            if(service.drafts.size()>=16) throw std::runtime_error("未确认的 MCP 预览过多，请等待到期。");
            const auto id=randomToken();
            const auto schema=readField(entry,"schemaDigest");
            const auto digest=sha256(j::serialize(j::array{server,name,schema,*arguments,id}));
            service.drafts.emplace(id,Draft{owner,server,name,digest,schema,arguments->as_object(),
                std::min(grant->second.expires,Clock::now()+approvalWindow),identity.epoch});
            return localJson(200,{{"id",id},{"digest",digest},{"server",server},{"tool",name},
                {"effect",service.server(server).effects.at(name)},{"arguments",*arguments}});
        }
        if(route=="/mcp/confirm"){
            const auto id=readField(input,"id"), digest=readField(input,"digest");
            if(input.size()!=2) throw std::runtime_error("确认只接受预览号和摘要。");
            const auto previous=service.store.query("SELECT digest,state FROM mcp_tasks WHERE owner=? AND id=?",{owner,id});
            if(!previous.empty()){
                if(*previous.front()[0]!=digest) throw std::runtime_error("任务摘要不匹配。");
                return localJson(200,{{"id",id},{"state",*previous.front()[1]}});
            }
            const auto draft=service.drafts.find(id);
            if(draft==service.drafts.end()||draft->second.owner!=owner||draft->second.digest!=digest)
                throw std::runtime_error("MCP 预览已到期或参数发生了变化。");
            const auto& value=draft->second;
            const auto grant=service.grants.find({value.server,value.tool});
            if(grant==service.grants.end()||grant->second.owner!=owner)throw std::runtime_error("工具授权已撤销，请重新预览。");
            if(service.cooldown(value.server,value.tool))
                return localJson(429,{{"message","此工具暂时暂停接单，请稍后重新读取工具状态。"}});
            if(service.active.size()>=20) return localJson(409,{{"message","MCP 队列已满，请等待正在执行的操作。"}});
            const auto count=service.store.query("SELECT count(*) FROM mcp_tasks WHERE owner=?",{owner});
            if(std::stoi(*count.front().front())>=maximumJobs)
                return localJson(409,{{"message","已达本机回执上限，请移除不再需要的回执。"}});
            const auto now=currentTime();
            ActiveJob job{value,std::make_shared<std::atomic_bool>(false)};
            service.store.transact([&]{
                service.store.execute("INSERT INTO mcp_tasks(id,owner,server,tool,digest,state,created,updated) "
                    "VALUES(?,?,?,?,?,'queued',?,?)",{id,owner,value.server,value.tool,digest,now,now});
                service.store.execute("INSERT INTO mcp_calls(id,actor,server,tool,args_hash,at,outcome) "
                    "VALUES(?,?,?,?,NULL,?,'queued')",{id,owner,value.server,value.tool,now});
            });
            service.active[id]=job;
            if(grant->second.once){
                const auto server=value.server,tool=value.tool;
                service.grants.erase(grant);
                std::erase_if(service.drafts,[&](const auto& entry){return entry.first!=id&&entry.second.owner==owner&&entry.second.server==server&&entry.second.tool==tool;});
            }
            service.drafts.erase(draft);
            if(!service.worker.submit([&service,id,job,identity]{service.execute(id,job,identity);})){
                service.active.erase(id);
                service.finish(id,"cancelled","MCP 队列不可用。");
                return localJson(503,{{"message","MCP 队列不可用。"}});
            }
            return localJson(202,{{"id",id},{"state","queued"}});
        }
        return localJson(404,{{"message","未知 MCP 操作。"}});
    } catch(const std::exception& error) {
        // Denied previews are attempts, too. Store registered identifiers and
        // outcome only: neither arguments nor a guessable argument hash.
        if(method==http::verb::post&&route=="/mcp/preview")try{
            const auto fields=packet(request);const auto id=readField(fields,"server"),name=readField(fields,"tool");
            if(service.server(id).effects.contains(name))service.store.execute(
                "INSERT INTO mcp_calls(id,actor,server,tool,at,outcome) VALUES(?,?,?,?,?,'denied')",
                {randomToken(),owner,id,name,currentTime()});
        }catch(...){/* No parameters or error text are copied into audit. */}
        return localJson(400,{{"message",std::string(error.what()).substr(0,250)}});
    }
}
}
