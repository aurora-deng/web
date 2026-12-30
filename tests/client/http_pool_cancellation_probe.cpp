#include "client/companion/HttpConnectionPool/HttpConnectionPool.h"
#include <atomic>
#include <algorithm>
#include <iostream>
#include <thread>
using namespace nebula::client;
namespace http=boost::beast::http;
using Clock=std::chrono::steady_clock;
void check(bool value,const char*message){if(!value){std::cerr<<"contract: "<<message<<'\n';throw std::runtime_error(message);}}
int main(int argc,char**argv){const char*phase="setup";try{
    if(argc!=3)throw std::runtime_error("usage: cancellation_probe confirmed-sha256 owned-loopback-port");
    const auto port=std::stoul(argv[2]);if(!port||port>65535)throw std::runtime_error("invalid fixture port");
    ServerTrust trust{"localhost",static_cast<unsigned short>(port),argv[1]};trust.connectHost="127.0.0.1";
    HttpConnectionPool control(trust);
    auto call=[&](HttpConnectionPool&pool,http::verb method,const char*path){
        http::request<http::string_body>request{method,path,11};request.set(http::field::host,"localhost");request.prepare_payload();
        return pool.request(std::move(request),0);
    };
    auto waitEntered=[&](const char*path){
        const auto end=Clock::now()+std::chrono::seconds(3);
        do{if(call(control,http::verb::get,path).body()=="1")return true;std::this_thread::sleep_for(std::chrono::milliseconds(10));}while(Clock::now()<end);
        return false;
    };
    long long maximumCancelMs=0;
    for(const auto method:{http::verb::get,http::verb::head}){
        phase=method==http::verb::get?"cancel-get":"cancel-head";
        HttpConnectionPool reads(trust);std::atomic_bool cancelled=false,unexpected=false;
        std::jthread reader([&]{try{call(reads,method,"/cancel-read");unexpected=true;}catch(...){cancelled=true;}});
        const bool entered=waitEntered("/read-waiting");const auto start=Clock::now();
        reads.stopReads();reads.stopReads();reader.join();
        const auto elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-start).count();
        maximumCancelMs=std::max(maximumCancelMs,static_cast<long long>(elapsed));
        if(!entered||!cancelled||unexpected||elapsed>=2000)
            std::cerr<<"cancel-metrics: "<<entered<<' '<<cancelled<<' '<<unexpected<<' '<<elapsed<<'\n';
        check(entered&&cancelled&&!unexpected&&elapsed<2000,"active GET/HEAD cancellation did not finish in two seconds");
        const auto stats=reads.statistics();check(stats.active==0&&stats.idle==0&&stats.readRetries==0,"cancelled lease retained resources or retried");
        for(const auto future:{http::verb::get,http::verb::head}){
            bool rejected=false;try{call(reads,future,"/keep");}catch(const boost::system::system_error&error){rejected=error.code()==boost::asio::error::operation_aborted;}
            check(rejected&&reads.statistics().active==0,"stopped read accepted a new lease or leaked a permit");
        }
        call(control,http::verb::get,"/release-read");
    }
    // 上一租户的读取回调必须在连接归还前注销，退出不能取消复用该连接的 POST。
    phase="write-warmup";
    HttpConnectionPool writes(trust);check(call(writes,http::verb::get,"/keep").body()=="ok","write warmup failed");
    std::atomic_bool writeOK=false;
    std::jthread writer([&]{try{writeOK=call(writes,http::verb::post,"/hold-write").body()=="ok";}catch(...){}});
    phase="write-active";
    const bool entered=waitEntered("/write-waiting");writes.stopReads();
    call(control,http::verb::get,"/release-write");writer.join();
    check(entered&&writeOK&&writes.statistics().active==0,"read cancellation affected a reused write lease");
    phase="write-count";
    check(call(control,http::verb::get,"/write-count").body()=="1","server observed a repeated write lease");
    phase="write-after-stop";
    check(call(writes,http::verb::post,"/keep").body()=="ok","read cancellation blocked a later write");
    check(writes.statistics().readRetries==0,"write request was replayed");
    std::cout<<"{\"passed\":true,\"readMethods\":2,\"laterReadsRejected\":4,\"writeLeasePreserved\":true,\"maximumCancelMs\":"<<maximumCancelMs<<"}\n";
}catch(const std::exception&){std::cerr<<"phase: "<<phase<<"\nControlled HTTP cancellation contract failed\n";return 1;}}
