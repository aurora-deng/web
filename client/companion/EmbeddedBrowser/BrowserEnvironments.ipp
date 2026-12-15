// Native environment pool. The original default keeps its original profile key.
struct EmbeddedBrowserHost::Pool:std::enable_shared_from_this<Pool> {
    Options options;BrowserIdentity owner;std::string active="default";bool workspace=true;
    double x{},y{},width{},height{};
    std::map<std::string,std::shared_ptr<State>> states;
    explicit Pool(Options value):options(std::move(value)){}
    void captureBounds(){if(states.contains(active)){const auto state=states.at(active);x=state->x;y=state->y;width=state->width;height=state->height;}}
    void createState(const std::string&id){captureBounds();auto config=options;config.environmentId=id;const std::weak_ptr<Pool>weak=shared_from_this();config.reply=[weak,id](const std::string&raw){if(const auto pool=weak.lock();pool&&pool->active==id)pool->options.reply(raw);};auto state=std::make_shared<State>(std::move(config));state->x=x;state->y=y;state->width=width;state->height=height;state->workspaceShown=workspace&&id==active;states.emplace(id,std::move(state));}
    std::shared_ptr<State> current(){return states.at(active);}
    void ensureOwner(){const auto next=options.identity();if(owner==next)return;captureBounds();for(auto&[id,state]:states)state->close();states.clear();owner=next;active="default";createState(active);}
    void error(const std::string&request,const char*state){current()->reply(request,false,state);}
    void respond(const std::string&request,const char*event){
        const auto scope=sha256(owner.site+"\n"+owner.account);const auto rows=BrowserEnvironmentRegistry(options.data,scope).read();boost::json::array visible;
        for(const auto&value:rows){auto row=value.as_object();const auto found=states.find(std::string(row.at("id").as_string()));const auto state=found==states.end()?nullptr:found->second;row["opened"]=state&&(state->opening||state->view.value);row["active"]=std::string(row.at("id").as_string())==active;row["plugin"]="NEBULA 招聘助手";visible.push_back(std::move(row));}
        const auto s=current();const auto value=boost::json::object{{"nativeBrowserEnvironments",true},{"ownerKey",scope},{"event",event},{"environments",std::move(visible)},{"activeId",active},{"activeOpen",s->opening||s->view.value},{"activeReady",s->ready},{"activeLoading",s->opening||s->navigating},{"pluginStatus",s->extensionStatus()},{"maxOpen",2}};
        s->reply(request,true,"browser_environments",value);
    }
    void environment(const std::string&request,const std::string&action,const boost::json::object&packet){
        if(!owner.signedIn()){error(request,"sign_in_required");return;}
        try{
            BrowserEnvironmentRegistry registry(options.data,sha256(owner.site+"\n"+owner.account));
            if(action=="environment_list"){respond(request,"listed");return;}
            if(action=="environment_add"||action=="environment_update"){
                const auto*fields=packet.if_contains("fields");if(!fields||!fields->is_object())throw std::runtime_error("Missing browser environment fields");
                if(action=="environment_add")registry.add(fields->as_object());else registry.update(string(packet,"id"),fields->as_object());respond(request,"listed");return;
            }
            const auto id=string(packet,"id");const auto rows=registry.read();const boost::json::object*record=nullptr;for(const auto&row:rows)if(std::string(row.as_object().at("id").as_string())==id){record=&row.as_object();break;}if(!record)throw std::runtime_error("Unknown browser environment");
            if(action=="environment_close"){
                const auto found=states.find(id);if(found!=states.end())found->second->close();respond(request,id==active?"selected":"listed");return;
            }
            if(action!="environment_activate")throw std::runtime_error("Unknown browser environment command");
            const auto before=current();if(!before->pending.empty()||!before->writeId.empty()||before->greetings&&before->greetings->active()){error(request,"busy");return;}
            const auto found=states.find(id);const bool opened=found!=states.end()&&(found->second->opening||found->second->view.value);
            std::size_t count{};for(const auto&[key,state]:states)if(state->opening||state->view.value)++count;
            if(!opened&&count>=2){error(request,"environment_limit");return;}
            if(!states.contains(id))createState(id);
            if(active!=id){before->workspaceShown=false;before->resize();active=id;}
            auto state=current();state->workspaceShown=workspace;
            if(!opened){auto url=std::string(record->at("startUrl").as_string());if(!options.fixtureOrigin.empty()&&url.starts_with("https://www.zhipin.com/"))url=narrow(options.fixtureOrigin)+url.substr(22);state->open({},wide(url));}
            state->resize();respond(request,"selected");if(state->ready){state->publishBrowserInfo();state->reply({},true,"ready");}
        }catch(...){error(request,"environment_error");}
    }
    void receive(std::wstring_view source,std::string_view message){
        ensureOwner();if(source.starts_with(options.trustedOrigin+L"/")&&message.size()<=16384){boost::system::error_code error;const auto value=boost::json::parse(message,error);if(!error&&value.is_object()){const auto&o=value.as_object();const auto action=string(o,"action"),request=string(o,"requestId");
            if(string(o,"type")=="nebula-browser-command"&&browserRequestIdValid(request)&&browserCommandAllowed(action)&&action.starts_with("environment_")){environment(request,action,o);return;}
        }}current()->receive(source,message);
    }
    void tick(){ensureOwner();for(auto&[id,state]:states)state->tick();}
    void resize(){for(auto&[id,state]:states)state->resize();}
    void close(){for(auto&[id,state]:states)state->close();}
    void workspaceVisible(bool visible){workspace=visible;for(auto&[id,state]:states){state->workspaceShown=visible&&id==active;state->resize();}}
};
