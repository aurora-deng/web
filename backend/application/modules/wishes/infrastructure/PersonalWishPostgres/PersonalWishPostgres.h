#pragma once
#include <utility>

#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"
#include "backend/application/modules/tree/application/TreeService/TreeService.h"

namespace webserver::function3 {

struct PersonalWish {
    Id id{}, owner{}, sourcePost{}, sharedPost{};
    std::string body, status;
    Id version{}, blessings{};
    bool blessed{};
};

struct PersonalWishPage {
    bool self{};
    std::string audience{"private"};
    bool minorMode{};
    Id count{}, today{}, next{};
    std::vector<PersonalWish> items;
};

struct PersonalWishDraw {
    std::string body, rarity;
    unsigned remaining{};
    bool minor{};
};

struct PersonalWishRank {
    Id post{};
    unsigned rank{};
    double score{};
};

class PersonalWishPostgres final {
public:
    PersonalWishPostgres(SqlContext& sql, TreeService& tree) : sql_(sql), tree_(tree) {}
    PersonalWishPage page(Id viewer, Id owner, Id before, std::optional<Id> wish = {}) const;
    void configure(Id owner, std::string audience, std::optional<bool> minor, Milliseconds now);
    PersonalWish create(Id owner, std::string key, std::string body, Id source, Milliseconds now);
    PersonalWish edit(Id owner, Id wish, Id version, std::string body, std::string status, Milliseconds now);
    void remove(Id owner, Id wish, Id version, Milliseconds now);
    Id share(Id owner, Id wish, Id version, Id category, std::string key, std::string publicBody, Milliseconds now);
    void unshare(Id owner, Id wish, Id post, Milliseconds now);
    std::pair<Id,Id> publicWishLink(Id viewer, Id post) const;
    PersonalWish bless(Id viewer, Id owner, Id wish);
    static std::string drawPolicy();
    PersonalWishDraw draw(Id owner, std::string key, std::string category);
    std::vector<PersonalWishRank> ranking() const;
    void settleRank();
    bool cardView(Id viewer, Id post, std::string outcome);
private:
    std::pair<std::string,bool> lockTree(Id owner);
    PersonalWish readOne(Id viewer, Id owner, Id wish) const;
    void withdraw(Id owner, Id wish, Milliseconds now);
    SqlContext& sql_;
    TreeService& tree_;
};
}
