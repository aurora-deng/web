#pragma once
#include "backend/application/modules/assistant/ports/IAssistantModels/IAssistantModels.h"
#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
namespace webserver::function3 {
class AssistantModelsPostgres final:public IAssistantModels{
public:explicit AssistantModelsPostgres(SqlContext&sql):sql_(sql){}
    std::vector<AssistantModelEntry>configured()const override;
    ModelRegistryState registry(Id owner) const override;
    ModelConnectionEntry saveConnection(Id owner,const ModelConnectionEntry& entry) override;
    void setDefault(Id owner,Id account,const std::string& connection) override;
private:SqlContext&sql_;
};
}
