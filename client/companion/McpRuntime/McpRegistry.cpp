#include "McpRegistry.h"

#include <algorithm>
#include <charconv>
#include <fstream>
#include <stdexcept>

namespace nebula::client {
namespace {

namespace j=boost::json;

std::string required(const j::object& object,const char* key,std::size_t limit) {
    const auto* value=object.if_contains(key);
    if(!value||!value->is_string()||value->as_string().empty()||value->as_string().size()>limit)
        throw std::runtime_error("MCP 登记文件含无效字段。");
    return std::string(value->as_string());
}

std::string utf8(const std::filesystem::path& path) {
    const auto value=path.u8string();
    return {reinterpret_cast<const char*>(value.data()),value.size()};
}

bool executableSuffix(const std::filesystem::path& path) {
    auto suffix=path.extension().wstring();
    std::transform(suffix.begin(),suffix.end(),suffix.begin(),[](wchar_t c){
        return c>=L'A'&&c<=L'Z'?static_cast<wchar_t>(c+(L'a'-L'A')):c;
    });
    return suffix==L".exe";
}

void addServer(ServerCatalog& result,const j::object& record) {
    McpServer server;
    server.id=required(record,"id",40);
    server.label=required(record,"label",120);
    server.transport=required(record,"transport",8);
    if(record.contains("group")){
        server.group=required(record,"group",8);
        if(server.group!="study"&&server.group!="career"&&server.group!="data"&&server.group!="system")
            throw std::runtime_error("MCP 工具分组无效。");
    }
    if(!mcpName(server.id,40)) throw std::runtime_error("MCP 服务编号无效。");
    server.connection={{"transport",server.transport}};
    if(server.transport=="stdio") {
        const auto program=required(record,"program",2048);
        const auto path=std::filesystem::path(std::u8string(program.begin(),program.end()));
        if(!path.is_absolute()||!executableSuffix(path))
            throw std::runtime_error("MCP 本机服务需要已登记的绝对 .exe 路径。");
        const auto* args=record.if_contains("args");
        if(args&&(!args->is_array()||args->as_array().size()>16))
            throw std::runtime_error("MCP 本机服务启动参数无效。");
        if(args)for(const auto& item:args->as_array()){
            if(!item.is_string()||item.as_string().size()>2048||item.as_string().find('\0')!=j::string::npos)
                throw std::runtime_error("MCP 本机服务启动参数无效。");
        }
        server.connection["program"]=program;
        server.connection["args"]=args?*args:j::value(j::array{});
        server.target=utf8(path.filename());
    } else if(server.transport=="https") {
        const auto url=required(record,"url",1024);
        const auto slash=url.find('/',8);
        if(!url.starts_with("https://")||slash==std::string::npos||slash==8||
           url.find_first_of("@?#\\\r\n\t %")!=std::string::npos)
            throw std::runtime_error("MCP 远程服务需要已审核的 HTTPS 端点。");
        server.connection["url"]=url;
        server.target=url;
    } else {
        throw std::runtime_error("MCP 登记文件含不支持的传输方式。");
    }
    const auto* tools=record.if_contains("tools");
    if(!tools||!tools->is_array()||tools->as_array().empty()||tools->as_array().size()>32)
        throw std::runtime_error("每个 MCP 服务需要声明允许使用的工具。");
    for(const auto& item:tools->as_array()){
        if(!item.is_object()) throw std::runtime_error("MCP 工具登记无效。");
        const auto& tool=item.as_object();
        const auto name=required(tool,"name",128);
        const auto effect=required(tool,"effect",5);
        if(!mcpName(name,128)||(effect!="read"&&effect!="write")||!server.effects.emplace(name,effect).second)
            throw std::runtime_error("MCP 工具名称或影响范围无效。");
    }
    server.connection["tools"]=*tools;
    const auto id=server.id;
    if(!result.emplace(id,std::move(server)).second)
        throw std::runtime_error("MCP 服务编号重复。");
}
}

bool mcpName(std::string_view value,std::size_t maximum) {
    return !value.empty()&&value.size()<=maximum&&std::all_of(value.begin(),value.end(),[](char c){
        return ('A'<=c&&c<='Z')||('a'<=c&&c<='z')||('0'<=c&&c<='9')||c=='.'||c=='-'||c=='_';
    });
}

ServerCatalog loadMcpRegistry(const std::filesystem::path& path,const std::filesystem::path& python,
                              const std::filesystem::path& runtimeDirectory,std::string_view inspectionOrigin) {
    // 空值表示宿主尚未绑定入口，不能回退到日常服务或登记文件里的任意地址。
    if(!inspectionOrigin.empty()){
        constexpr std::string_view prefix="http://localhost:";
        if(!inspectionOrigin.starts_with(prefix))throw std::runtime_error("页面验收仅接受当前客户端的本机入口。");
        const auto text=inspectionOrigin.substr(prefix.size());unsigned port{};
        const auto [end,error]=std::from_chars(text.data(),text.data()+text.size(),port);
        if(error!=std::errc{}||end!=text.data()+text.size()||port<1024||port>65535||text!=std::to_string(port))
            throw std::runtime_error("页面验收本机端口无效。");
    }
    ServerCatalog result;
    const auto builtin=runtimeDirectory/L"builtin_server.py";
    const bool ready=python.is_absolute()&&std::filesystem::is_regular_file(builtin);
    const auto add=[&](const char* id,const char* label,const wchar_t* dependency,j::array tools,
                       j::array arguments={}){
        if(!ready||!std::filesystem::is_regular_file(runtimeDirectory/dependency)) return;
        j::array args{"-I","-B",utf8(builtin),id};
        for(auto& argument:arguments) args.push_back(std::move(argument));
        addServer(result,{{"id",id},{"label",label},{"transport","stdio"},{"program",utf8(python)},
            {"args",std::move(args)},{"tools",std::move(tools)}});
        result.at(id).trustedBuiltin=true;
        result.at(id).group=std::string_view(id)=="matlab"?"study":std::string_view(id)=="public-page"?"data":"system";
    };
    add("matlab","MATLAB 多项式",L"worksheet.py",{j::object{{"name","polynomial"},{"effect","read"}}});
    add("public-page","合规单页采集",L"safe_fetch.py",{j::object{{"name","collect_public_page"},{"effect","read"}}});
    add("office","Office 文档生成",L"office_documents.py",{
        j::object{{"name","create_docx"},{"effect","write"}},j::object{{"name","create_xlsx"},{"effect","write"}}});
    if(path.empty()) return result;
    if(!path.is_absolute()||!std::filesystem::is_regular_file(path)||std::filesystem::file_size(path)>64*1024)
        throw std::runtime_error("MCP 登记文件必须是 64 KiB 以内的本机绝对路径。");
    std::ifstream input(path,std::ios::binary);
    const auto value=j::parse(std::string(std::istreambuf_iterator<char>(input),{}));
    const auto* servers=value.is_object()?value.as_object().if_contains("servers"):nullptr;
    if(!servers||!servers->is_array()||servers->as_array().size()>12)
        throw std::runtime_error("MCP 登记文件需要 servers 列表，最多登记 12 项。");
    for(const auto& item:servers->as_array()){
        if(!item.is_object()) throw std::runtime_error("MCP 服务登记格式无效。");
        addServer(result,item.as_object());
    }
    if(value.as_object().contains("documentDirectory")){
        const auto directory=required(value.as_object(),"documentDirectory",2048);
        const auto root=std::filesystem::path(std::u8string(directory.begin(),directory.end()));
        if(!root.is_absolute()||root.relative_path().empty()||directory.find('\0')!=std::string::npos)
            throw std::runtime_error("MCP 资料库需要已审核的本机绝对目录。");
        add("documents","已登记的本机资料库",L"approved_documents.py",{
            j::object{{"name","list_documents"},{"effect","read"}},j::object{{"name","read_document"},{"effect","read"}}},{directory});
    }
    if (const auto* browser=value.as_object().if_contains("browserInspection")) {
        if (!browser->is_object()) throw std::runtime_error("本机页面验收登记无效。");
        if(browser->as_object().contains("origin"))throw std::runtime_error("页面验收地址由当前客户端绑定，不能在登记文件覆盖。");
        j::array paths;
        for (const auto* field:{"node","playwright","browser"}) {
            const auto entry=required(browser->as_object(),field,2048);
            const auto file=std::filesystem::path(std::u8string(entry.begin(),entry.end()));
            if (!file.is_absolute() || entry.find('\0')!=std::string::npos ||
                (std::string_view(field)!="playwright" && !executableSuffix(file)))
                throw std::runtime_error("页面验收需要已登记的本机程序绝对路径。");
            paths.push_back(j::value(entry));
        }
        paths.push_back(j::value(inspectionOrigin));
        add("browser-inspection","本机页面验收",L"browser_inspect.cjs",
            {j::object{{"name","inspect_page"},{"effect","read"}}},std::move(paths));
    }
    return result;
}
}
