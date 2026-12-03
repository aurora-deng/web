#include "PrivateModelDirectory.h"
#include "backend/application/modules/shared/domain/TextRules/TextRules.h"
#include <algorithm>
#include <regex>
namespace webserver::function3 {
std::vector<AssistantModelEntry>PrivateModelDirectory::list()const{auto result=models_.configured();std::erase_if(result,[](const auto&e){return e.runtime!="onnx-inprocess"&&e.runtime!="onnx-grpc";});return result;}

namespace {
bool uuid(const std::string& value) {
    static const std::regex pattern("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    return value.size()==36 && std::regex_match(value,pattern);
}
}

ModelRegistryState PrivateModelDirectory::registry(Id owner) const {
    return models_.registry(owner);
}

ModelConnectionEntry PrivateModelDirectory::saveConnection(Id owner,ModelConnectionEntry entry) {
    entry.displayName=trimText(std::move(entry.displayName));
    entry.modelId=trimText(std::move(entry.modelId));
    if(!uuid(entry.id)||(!entry.secretRef.empty()&&!uuid(entry.secretRef))||
        (entry.source!="custom"&&entry.source!="ollama")||!textLength(entry.displayName,80)||
        !textLength(entry.modelId,160)||entry.modelId.find_first_of("\r\n")!=std::string::npos||
        entry.endpoint.empty()||entry.endpoint.size()>2048||entry.version>=INT64_MAX)
        throw BusinessError(Failure::Invalid,"模型连接字段无效。");
    // Store addresses only. The server never proxies these endpoints.
    static const std::regex endpoint(R"(https?://([A-Za-z0-9.-]+|\[::1\])(:[0-9]{1,5})?(/[A-Za-z0-9._~%/+-]*)?)");
    std::smatch location;
    if(!std::regex_match(entry.endpoint,location,endpoint))
        throw BusinessError(Failure::Invalid,"连接地址须为 HTTPS 或本机地址，且不能包含凭据和查询参数。");
    const auto host=location[1].str();
    const bool local=host=="127.0.0.1"||host=="localhost"||host=="[::1]";
    const auto path=location[3].str();
    if((!local&&!entry.endpoint.starts_with("https://")) ||
        (entry.source=="ollama"&&(!local||!entry.secretRef.empty()||(!path.empty()&&path!="/"&&path!="/api/chat"))))
        throw BusinessError(Failure::Invalid,"本机 Ollama 连接地址或凭据范围无效。");
    return models_.saveConnection(owner,entry);
}

void PrivateModelDirectory::setDefault(Id owner,Id account,const std::string& connection) {
    if(account>INT64_MAX||(!connection.empty()&&(account||!uuid(connection))))
        throw BusinessError(Failure::Invalid,"只能选择一个默认模型。");
    models_.setDefault(owner,account,connection);
}
}
