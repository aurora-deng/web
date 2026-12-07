#include "ClientReleasesPostgres.h"
namespace webserver::function3 {
std::optional<ClientRelease> ClientReleasesPostgres::latest()const {
    const auto rows=sql_.query("SELECT version,minimum_version,to_char(released_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),"
        "minimum_os,installer_url,installer_sha256,installer_bytes,signature_subject,signature_thumbprint,"
        "signature_verified,timestamped,note1,note2,note3 FROM client_releases WHERE published=true "
        "AND platform='windows' AND architecture='x64' ORDER BY released_at DESC LIMIT 1");
    if(rows.empty())return std::nullopt;
    const auto& r=rows.front();ClientRelease item;
    item.version=r[0];item.minimumVersion=r[1];item.releasedAt=r[2];item.minOs=r[3];item.url=r[4];item.sha256=r[5];
    item.size=std::stoll(r[6]);item.signatureSubject=r[7];item.signatureThumbprint=r[8];item.signatureVerified=r[9]=="t";item.timestamped=r[10]=="t";
    for(unsigned i=11;i<14;i++)if(!r[i].empty())item.notes.push_back(r[i]);
    return item.publishable()?std::optional<ClientRelease>(std::move(item)):std::nullopt;
}
}
