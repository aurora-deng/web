#pragma once
#include <array>
#include <algorithm>
#include <cstdint>
#include <regex>
#include <string>
#include <vector>
namespace webserver::function3 {
struct ClientRelease {
    std::string version,minimumVersion,releasedAt,minOs,url,sha256,signatureSubject,signatureThumbprint;
    std::int64_t size{};bool signatureVerified{},timestamped{};std::vector<std::string> notes;
    static bool versionParts(const std::string& value,std::array<unsigned,3>& parts) {
        static const std::regex shape(R"((0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4}))");
        std::smatch match;if(!std::regex_match(value,match,shape))return false;
        for(unsigned i=0;i<3;i++)parts[i]=static_cast<unsigned>(std::stoul(match[i+1]));return true;
    }
    bool publishable() const {
        std::array<unsigned,3> current{},minimum{};
        static const std::regex file(R"(/downloads/[a-zA-Z0-9._-]+\.msi)");
        static const std::regex stamp(R"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)");
        return versionParts(version,current)&&versionParts(minimumVersion,minimum)&&minimum<=current&&
            signatureVerified&&timestamped&&!signatureSubject.empty()&&signatureSubject.size()<=160&&
            (signatureThumbprint.size()==40||signatureThumbprint.size()==64)&&
            signatureThumbprint.find_first_not_of("0123456789abcdefABCDEF")==std::string::npos&&
            sha256.size()==64&&sha256.find_first_not_of("0123456789abcdef")==std::string::npos&&
            size>0&&size<=60*1024*1024&&std::regex_match(url,file)&&std::regex_match(releasedAt,stamp)&&
            !minOs.empty()&&minOs.size()<=32&&notes.size()<=10&&
            std::all_of(notes.begin(),notes.end(),[](const auto& note){return note.size()<=240;});
    }
};
}
