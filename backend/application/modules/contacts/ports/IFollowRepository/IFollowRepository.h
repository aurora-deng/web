#pragma once
#include "backend/application/modules/contacts/domain/SocialTypes/SocialTypes.h"
#include <cstddef>
#include <string>
#include <vector>

namespace webserver::phase11 {

struct FollowContact {
    UserId id;
    std::string username;
    std::string displayName;
    bool following;
    bool follower;
    bool friendContact;
};

enum class FollowWrite { Applied, Unavailable };
enum class DirectMessageAudience { Friends, Followers, Everyone };

class IFollowRepository {
public:
    virtual ~IFollowRepository() = default;
    virtual std::vector<FollowContact> listFollows(UserId owner, UserId after,
                                                   std::size_t limit) const = 0;
    virtual FollowWrite setUserFollow(UserId owner, UserId target, bool follow) = 0;
    virtual DirectMessageAudience directMessageAudience(UserId owner) const = 0;
    virtual void setDirectMessageAudience(UserId owner, DirectMessageAudience audience) = 0;
    virtual bool directMessageAllowed(UserId sender, UserId recipient) const = 0;
};

}
