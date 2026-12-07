#include "backend/application/modules/accounts/domain/DeviceTypes/DeviceTypes.h"
#include "backend/application/modules/client/domain/ClientRelease/ClientRelease.h"
#include <iostream>
#include <stdexcept>
using namespace webserver::phase11;
void check(bool value,const char* name){if(!value)throw std::runtime_error(name);}
std::string id(char c){return std::string(64,c);}
int main(){try{
    std::vector<AccountDevice> active{{id('a'),"pc","pc-a",100,1000,true},{id('b'),"pc","pc-b",200,1000,true},
        {id('c'),"mobile","phone",50,1000,true},{id('d'),"mobile","tablet",80,1000,true},{id('e'),"mobile","phone",90,1000,true}};
    check(devicesToReplace(active,{id('f'),"pc","new-pc"},{} )==std::vector<std::string>{id('a')},"PC third login must replace the oldest PC");
    check(devicesToReplace(active,{id('f'),"mobile","new-phone"},{} )==std::vector<std::string>{id('c')},"mobile fourth login must replace the oldest mobile");
    check(devicesToReplace(active,{id('a'),"pc","same-pc"},{}).empty(),"same device must not consume a new slot");
    active[0].connected=false;
    check(devicesToReplace(active,{id('f'),"pc","new-pc"},{}).empty(),"disconnected device must not count");
    check(devicesToReplace(active,{id('f'),"pc","new-pc"},{3,4,7}).empty(),"limits must be configurable");
    webserver::function3::ClientRelease release;
    release.version="1.4.0";release.minimumVersion="1.2.0";release.releasedAt="2026-12-04T00:00:00Z";release.minOs="10.0.17763";
    release.url="/downloads/fixture.msi";release.sha256=id('a');release.size=4;
    release.signatureSubject="Synthetic publisher";release.signatureThumbprint=std::string(40,'b');
    check(!release.publishable(),"unsigned must not publish");release.signatureVerified=true;release.timestamped=true;
    check(release.publishable(),"complete release metadata rejected");
    release.size=60*1024*1024+1;check(!release.publishable(),"package limit not enforced");release.size=4;
    release.minimumVersion="2.0.0";check(!release.publishable(),"minimum version cannot exceed release");
    std::cout<<"PASS device slot replacement and signed release domain contracts\n";
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
