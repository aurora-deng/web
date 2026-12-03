#pragma once
#include "backend/application/modules/assistant/ports/IAssistantModels/IAssistantModels.h"
namespace webserver::function3 {
class PrivateModelDirectory final{
public:explicit PrivateModelDirectory(IAssistantModels&models):models_(models){}
    std::vector<AssistantModelEntry>list()const;
    ModelRegistryState registry(Id owner) const;
    ModelConnectionEntry saveConnection(Id owner,ModelConnectionEntry entry);
    void setDefault(Id owner,Id account,const std::string& connection);
private:IAssistantModels&models_;
};
}
