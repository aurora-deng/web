#pragma once
#include "backend/application/modules/shared/domain/BusinessContext/BusinessContext.h"
#include <vector>
namespace webserver::function3 {
struct AssistantModelEntry {
    Id account{}, node{}, version{};
    std::string name, runtime, accountName;
    Id parameters{}, contextWindow{};
};
struct ModelConnectionEntry {
    std::string id, source, displayName, modelId, endpoint, secretRef;
    Id version{};
};
struct ModelRegistryState {
    std::vector<ModelConnectionEntry> connections;
    Id defaultAccount{};
    std::string defaultConnection;
};
class IAssistantModels {
public:
    virtual ~IAssistantModels()=default;
    virtual std::vector<AssistantModelEntry> configured() const=0;
    virtual ModelRegistryState registry(Id owner) const=0;
    virtual ModelConnectionEntry saveConnection(Id owner,const ModelConnectionEntry& entry)=0;
    virtual void setDefault(Id owner,Id account,const std::string& connection)=0;
};
}
