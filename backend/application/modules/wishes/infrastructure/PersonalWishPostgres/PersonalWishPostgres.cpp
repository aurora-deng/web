#include "PersonalWishPostgres.h"
#include "backend/application/modules/shared/domain/TextRules/TextRules.h"

#include <algorithm>
#include <array>
#include <random>

namespace webserver::function3 {
namespace {
constexpr auto today = "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date";
std::string value(Id id) { return std::to_string(id); }
Id number(const std::string& field) { return field.empty() ? 0 : std::stoull(field); }
bool isTrue(const std::string& field) { return field == "t"; }

std::string wishBody(std::string text) {
    text = trimText(std::move(text));
    if (!textLength(text, 120)) throw BusinessError(Failure::Invalid, "请填写 120 字以内的愿望或目标。");
    return text;
}

PersonalWish fromRow(const std::vector<std::string>& row) {
    return {number(row[0]), number(row[1]), number(row[2]), number(row[3]),
            row[4], row[5], number(row[6]), number(row[7]), isTrue(row[8])};
}

constexpr unsigned normalDraws=3, minorDraws=1;
constexpr unsigned normalRate=70, rareRate=25, specialRate=5;
static_assert(normalRate+rareRate+specialRate==100);
constexpr std::array topics{"study", "career", "life", "mood", "fun"};
constexpr std::array topicLabels{"学习", "求职", "生活", "情绪", "趣味"};
constexpr std::array subjects{
    std::array{"一道难题", "今天的笔记", "一个旧错题", "一份复习计划", "一页教材", "一条新知识"},
    std::array{"一个目标岗位", "一段项目经历", "一次模拟面试", "一条岗位要求", "一份个人作品", "一项新技能"},
    std::array{"一段散步时间", "这周的一个习惯", "朋友的近况", "一个生活小目标", "一次整理", "今天的一顿饭"},
    std::array{"一个开心时刻", "最近的烦恼", "一件值得感谢的事", "一个想说的感受", "今天的心情", "一次小小的勇气"},
    std::array{"一个有趣念头", "一张旧照片", "一本喜欢的书", "一部电影", "一个小发明", "一次没试过的体验"},
};
constexpr std::array prompts{"给「", "为「", "从「", "围绕「", "把「"};
constexpr std::array endings{"」写下一个今天能完成的目标。",
    "」留十分钟，想想接下来的一小步。", "」开始，记下一件值得坚持的事。",
    "」做一份下周能回看的记录。", "」安排进这周的计划。"};

std::size_t categoryIndex(std::string_view category) {
    for (std::size_t index = 0; index < topics.size(); ++index)
        if (topics[index] == category) return index;
    throw BusinessError(Failure::Invalid, "未知抽卡主题。");
}
}

PersonalWishPage PersonalWishPostgres::page(Id viewer, Id owner, Id before, std::optional<Id> wish) const {
    const auto rows = sql_.query(
        "WITH allowed AS (SELECT u.id,COALESCE(t.audience,'private') audience,"
        "COALESCE(t.minor_mode,false) minor FROM users u LEFT JOIN personal_wish_trees t ON t.owner_id=u.id "
        "WHERE u.id=$2 AND NOT u.disabled AND ($1::bigint=$2 OR ("
        "NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=$2) OR "
        "(b.blocker_id=$2 AND b.blocked_id=$1))))) "
        "SELECT w.id,a.id,source.id,public_post.id,CASE WHEN $1::bigint=a.id THEN w.body ELSE public_post.body END,w.status,w.version,"
        "(SELECT count(*) FROM personal_wish_blessings b WHERE b.wish_id=w.id),"
        "EXISTS(SELECT 1 FROM personal_wish_blessings b WHERE b.wish_id=w.id AND b.actor_id=$1),"
        "a.audience,($1::bigint=a.id AND a.minor),"
        "CASE WHEN $1::bigint=a.id THEN (SELECT count(*) FROM personal_wishes x "
        "WHERE x.owner_id=a.id AND x.status<>'deleted') ELSE 0 END,"
        "CASE WHEN $1::bigint=a.id THEN (SELECT count(*) FROM personal_wishes x "
        "WHERE x.owner_id=a.id AND x.status<>'deleted' AND "
        "((to_timestamp(x.created_ms/1000.0) AT TIME ZONE 'Asia/Shanghai')::date)=" + std::string(today) + ") ELSE 0 END "
        "FROM allowed a LEFT JOIN LATERAL (SELECT * FROM personal_wishes w "
        "WHERE w.owner_id=a.id AND w.status<>'deleted' AND ($1::bigint=a.id OR w.status<>'archived') "
        "AND ($1::bigint=a.id OR EXISTS(SELECT 1 FROM personal_wish_shares visible_share JOIN tree_posts visible_post ON visible_post.id=visible_share.post_id "
        "WHERE visible_share.wish_id=w.id AND NOT visible_share.withdrawn AND visible_post.state='published' AND visible_post.tree_channel AND visible_post.visibility='members')) "
        "AND ($3::bigint=0 OR w.id<$3) AND ($4::bigint=0 OR w.id=$4) ORDER BY w.id DESC LIMIT 25) w ON true "
        "LEFT JOIN tree_posts source ON $1::bigint=a.id AND source.id=w.source_post_id "
        "AND source.state='published' AND source.tree_channel AND source.visibility='members' "
        "LEFT JOIN personal_wish_shares sh ON sh.wish_id=w.id AND NOT sh.withdrawn "
        "LEFT JOIN tree_posts public_post ON public_post.id=sh.post_id AND public_post.state='published' "
        "AND public_post.tree_channel AND public_post.visibility='members' ORDER BY w.id DESC NULLS LAST",
        {value(viewer), value(owner), value(before), value(wish.value_or(0))});
    if (rows.empty() || ((wish || viewer!=owner) && rows.front()[0].empty()))
        throw BusinessError(Failure::NotFound, "许愿树或愿望不存在。");
    PersonalWishPage result{viewer == owner, rows.front()[9], isTrue(rows.front()[10]),
                            number(rows.front()[11]), number(rows.front()[12]), 0, {}};
    for (const auto& row : rows)
        if (!row[0].empty()) result.items.push_back(fromRow(row));
    if (result.items.size() == 25) {
        result.items.pop_back();
        result.next = result.items.back().id;
    }
    return result;
}

PersonalWish PersonalWishPostgres::readOne(Id viewer, Id owner, Id wish) const {
    return page(viewer, owner, 0, wish).items.front();
}

std::pair<std::string,bool> PersonalWishPostgres::lockTree(Id owner) {
    sql_.requireTransaction();
    sql_.query("INSERT INTO personal_wish_trees(owner_id) VALUES($1) ON CONFLICT DO NOTHING", {value(owner)});
    const auto rows = sql_.query("SELECT audience,minor_mode FROM personal_wish_trees WHERE owner_id=$1 FOR UPDATE",
                                 {value(owner)});
    return {rows.front()[0], isTrue(rows.front()[1])};
}

void PersonalWishPostgres::withdraw(Id owner, Id wish, Milliseconds now) {
    const auto shares = sql_.query("UPDATE personal_wish_shares s SET withdrawn=true FROM personal_wishes w "
        "WHERE s.wish_id=w.id AND w.owner_id=$1 AND ($2::bigint=0 OR w.id=$2) AND NOT s.withdrawn "
        "RETURNING s.post_id", {value(owner),value(wish)});
    for (const auto& row : shares) tree_.removeInTransaction(owner, number(row[0]), now);
}

void PersonalWishPostgres::configure(Id owner, std::string audience, std::optional<bool> minor, Milliseconds now) {
    if (audience != "private" && audience != "friends" && audience != "public")
        throw BusinessError(Failure::Invalid,"未知许愿树可见范围。");
    sql_.transact([&] {
        const auto [previous, previousMinor] = lockTree(owner);
        if (previous == "public" && audience != "public") withdraw(owner, 0, now);
        sql_.query("UPDATE personal_wish_trees SET audience=$2,minor_mode=$3 WHERE owner_id=$1",
                   {value(owner),audience,minor.value_or(previousMinor)?"true":"false"});
    });
}

PersonalWish PersonalWishPostgres::create(Id owner, std::string key, std::string body, Id source, Milliseconds now) {
    requestKey(key);
    body = wishBody(std::move(body));
    PersonalWish result;
    sql_.transact([&] {
        lockTree(owner);
        const auto existing = sql_.query("SELECT id,initial_body,initial_source_post_id,status "
            "FROM personal_wishes WHERE owner_id=$1 AND request_key=$2",{value(owner),key});
        if (!existing.empty()) {
            const auto& row = existing.front();
            if (row[1]!=body || number(row[2])!=source || row[3]=="deleted")
                throw BusinessError(Failure::Conflict,"请求已处理，请刷新愿望列表。");
            result=readOne(owner,owner,number(row[0]));
            return;
        }
        if (source) {
            const auto post = tree_.get(owner,source);
            if (!post.content.treeChannel || post.content.visibility!="members")
                throw BusinessError(Failure::NotFound,"只能引用公开广场故事。");
        }
        const auto rows = sql_.query("INSERT INTO personal_wishes(owner_id,request_key,initial_body,body,source_post_id,"
            "initial_source_post_id,created_ms) VALUES($1,$2,$3,$3,NULLIF($4::bigint,0),NULLIF($4::bigint,0),$5) RETURNING id",
            {value(owner),key,body,value(source),std::to_string(now)});
        result=readOne(owner,owner,number(rows.front()[0]));
    });
    return result;
}

PersonalWish PersonalWishPostgres::edit(Id owner, Id wish, Id version, std::string body, std::string status, Milliseconds now) {
    body=wishBody(std::move(body));
    if (status!="active" && status!="fulfilled" && status!="archived")
        throw BusinessError(Failure::Invalid,"未知愿望状态。");
    PersonalWish result;
    sql_.transact([&] {
        lockTree(owner);
        const auto previous=readOne(owner,owner,wish);
        if (previous.version!=version) throw BusinessError(Failure::Conflict,"愿望有更新，请刷新后编辑。");
        sql_.query("UPDATE personal_wishes SET body=$3,status=$4,version=version+1 WHERE owner_id=$1 AND id=$2",
                   {value(owner),value(wish),body,status});
        if (status=="archived") withdraw(owner,wish,now);
        result=readOne(owner,owner,wish);
    });
    return result;
}

void PersonalWishPostgres::remove(Id owner, Id wish, Id version, Milliseconds now) {
    sql_.transact([&] {
        lockTree(owner);
        const auto rows=sql_.query("SELECT status,version FROM personal_wishes WHERE owner_id=$1 AND id=$2",
                                   {value(owner),value(wish)});
        if (rows.empty()) throw BusinessError(Failure::NotFound,"愿望不存在。");
        if (rows.front()[0]=="deleted") return;
        if (number(rows.front()[1])!=version) throw BusinessError(Failure::Conflict,"愿望有更新，请刷新后删除。");
        withdraw(owner,wish,now);
        sql_.query("UPDATE personal_wishes SET status='deleted',version=version+1 WHERE owner_id=$1 AND id=$2",
                   {value(owner),value(wish)});
    });
}

Id PersonalWishPostgres::share(Id owner, Id wish, Id version, Id category, std::string key,
                              std::string publicBody, Milliseconds now) {
    requestKey(key);
    publicBody=wishBody(std::move(publicBody));
    Id id{};
    sql_.transact([&] {
        // A confirmed share publishes only this wish, never the owner's whole tree.
        lockTree(owner);
        const auto source=readOne(owner,owner,wish);
        if (source.version!=version || source.status=="archived")
            throw BusinessError(Failure::Conflict,"愿望已变更，请重新预览。");
        const auto old=sql_.query("SELECT s.post_id,p.state,p.body,p.category_id FROM personal_wish_shares s "
            "JOIN tree_posts p ON p.id=s.post_id WHERE s.wish_id=$1 AND NOT s.withdrawn",{value(wish)});
        if (!old.empty()) {
            const auto& row=old.front();
            if (row[1]=="published") {
                if (row[2]!=publicBody || number(row[3])!=category)
                    throw BusinessError(Failure::Conflict,"此愿望已有公开故事，请先撤下后重新分享。");
                id=number(row[0]);
                return;
            }
            if (row[1]=="hidden") throw BusinessError(Failure::Conflict,"该故事由管理端隐藏。");
            sql_.query("UPDATE personal_wish_shares SET withdrawn=true WHERE post_id=$1",{row[0]});
        }
        PublishPost post;
        post.requestId="wish:"+value(wish)+":"+key;
        post.body=publicBody;
        post.category=category;
        post.profileChannel=false;
        const auto published=tree_.publishInTransaction(owner,std::move(post),now);
        if (published.state!=PostState::Published) throw BusinessError(Failure::Conflict,"此分享已撤回，请重新预览。");
        sql_.query("INSERT INTO personal_wish_shares(post_id,wish_id) VALUES($1,$2)",
                   {value(published.id),value(wish)});
        id=published.id;
    });
    return id;
}

void PersonalWishPostgres::unshare(Id owner, Id wish, Id post, Milliseconds now) {
    sql_.transact([&] {
        lockTree(owner);
        const auto rows=sql_.query("SELECT s.post_id,s.withdrawn FROM personal_wish_shares s "
            "JOIN personal_wishes w ON w.id=s.wish_id "
            "WHERE w.owner_id=$1 AND w.id=$2 AND (NOT s.withdrawn OR s.post_id=$3) "
            "ORDER BY s.withdrawn LIMIT 1",{value(owner),value(wish),value(post)});
        if (rows.empty() || number(rows.front()[0])!=post)
            throw BusinessError(Failure::Conflict,"公开故事已变更，请刷新后撤下。");
        if (!isTrue(rows.front()[1])) withdraw(owner,wish,now);
    });
}

std::pair<Id,Id> PersonalWishPostgres::publicWishLink(Id viewer, Id post) const {
    const auto rows=sql_.query(
        "SELECT w.owner_id,w.id FROM personal_wish_shares sh "
        "JOIN personal_wishes w ON w.id=sh.wish_id JOIN personal_wish_trees t ON t.owner_id=w.owner_id "
        "JOIN tree_posts p ON p.id=sh.post_id JOIN users u ON u.id=w.owner_id "
        "WHERE sh.post_id=$1 AND NOT sh.withdrawn AND NOT u.disabled "
        "AND w.status IN ('active','fulfilled') AND p.state='published' AND p.tree_channel AND p.visibility='members' "
        "AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$2 AND b.blocked_id=w.owner_id) "
        "OR (b.blocker_id=w.owner_id AND b.blocked_id=$2))",
        {value(post),value(viewer)});
    if(rows.empty())return {};
    return {number(rows.front()[0]),number(rows.front()[1])};
}

PersonalWish PersonalWishPostgres::bless(Id viewer, Id owner, Id wish) {
    if (viewer==owner) throw BusinessError(Failure::Invalid,"可以为其他人的愿望送祝福。");
    PersonalWish result;
    sql_.transact([&] {
        // Lock the existing policy without creating another user's tree.
        sql_.query("SELECT owner_id FROM personal_wish_trees WHERE owner_id=$1 FOR UPDATE",{value(owner)});
        readOne(viewer,owner,wish);
        sql_.query("INSERT INTO personal_wish_blessings(wish_id,actor_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
                   {value(wish),value(viewer)});
        result=readOne(viewer,owner,wish);
    });
    return result;
}

std::string PersonalWishPostgres::drawPolicy() {
    std::string pools="[";
    for (std::size_t index=0; index<topics.size(); ++index) {
        if (index) pools+=",";
        pools+="{\"id\":\""+std::string(topics[index])+"\",\"label\":\""+topicLabels[index]+
            "\",\"cardCount\":"+std::to_string(subjects[index].size()*prompts.size())+"}";
    }
    return "{\"dailyLimit\":"+std::to_string(normalDraws)+",\"minorLimit\":"+std::to_string(minorDraws)+
        ",\"N\":"+std::to_string(normalRate)+",\"R\":"+std::to_string(rareRate)+
        ",\"SR\":"+std::to_string(specialRate)+",\"timezone\":\"Asia/Shanghai\",\"paid\":false,\"pools\":"+pools+"]}";
}

PersonalWishDraw PersonalWishPostgres::draw(Id owner, std::string key, std::string category) {
    requestKey(key);
    const auto selected=categoryIndex(category);
    PersonalWishDraw result;
    sql_.transact([&] {
        const auto minor=lockTree(owner).second;
        const auto existing=sql_.query("SELECT category,card_text,rarity FROM personal_wish_draws "
                                     "WHERE owner_id=$1 AND request_key=$2",{value(owner),key});
        const auto used=number(sql_.query("SELECT count(*) FROM personal_wish_draws WHERE owner_id=$1 AND draw_day="+
                              std::string(today),{value(owner)}).front()[0]);
        const unsigned cap=minor?minorDraws:normalDraws;
        if (!existing.empty()) {
            if (existing.front()[0]!=category) throw BusinessError(Failure::Conflict,"抽卡请求已用于其他主题。");
            result={existing.front()[1],existing.front()[2],used<cap?cap-static_cast<unsigned>(used):0,minor};
            return;
        }
        if (used>=cap) throw BusinessError(Failure::Conflict,"今天的免费抽卡次数已用完。");
        const unsigned seed=std::random_device{}();
        std::mt19937 random(seed);
        const auto subjectCount=subjects[selected].size();
        const auto card=std::uniform_int_distribution<std::size_t>(0,subjectCount*prompts.size()-1)(random);
        const auto roll=std::uniform_int_distribution<unsigned>(0,99)(random);
        result={std::string(prompts[card/subjectCount])+subjects[selected][card%subjectCount]+endings[card/subjectCount],
                roll<normalRate?"N":roll<normalRate+rareRate?"R":"SR",cap-static_cast<unsigned>(used)-1,minor};
        sql_.query("INSERT INTO personal_wish_draws(owner_id,request_key,draw_day,category,seed,card_text,rarity) "
                   "VALUES($1,$2,"+std::string(today)+",$3,$4,$5,$6)",
                   {value(owner),key,category,value(seed),result.body,result.rarity});
    });
    return result;
}

std::vector<PersonalWishRank> PersonalWishPostgres::ranking() const {
    const auto rows=sql_.query("SELECT e.post_id,e.rank,e.score FROM personal_wish_rank_entries e "
        "JOIN personal_wish_shares sh USING(post_id) JOIN personal_wishes w ON w.id=sh.wish_id "
        "JOIN personal_wish_trees t ON t.owner_id=w.owner_id JOIN tree_posts p ON p.id=e.post_id "
        "WHERE e.day="+std::string(today)+" AND NOT sh.withdrawn "
        "AND w.status IN ('active','fulfilled') AND p.state='published' ORDER BY e.rank");
    std::vector<PersonalWishRank> result;
    for (const auto& row:rows) result.push_back({number(row[0]),static_cast<unsigned>(number(row[1])),std::stod(row[2])});
    return result;
}

void PersonalWishPostgres::settleRank() {
    sql_.transact([&] {
        if (sql_.query("INSERT INTO personal_wish_rank_days VALUES("+std::string(today)+
                       ") ON CONFLICT DO NOTHING RETURNING day").empty()) return;
        sql_.query("INSERT INTO personal_wish_rank_entries(day,rank,post_id,score) "
            "SELECT "+std::string(today)+",row_number() OVER (ORDER BY score DESC,shared_at,post_id),post_id,score "
            "FROM (SELECT s.post_id,s.shared_at,"
            "COALESCE(SUM(CASE WHEN u.created_at>b.blessed_at-interval '1 day' THEN 0.3 ELSE 1.0 END) "
            "FILTER (WHERE b.actor_id IS NOT NULL),0)*CASE "
            "WHEN s.shared_at>=clock_timestamp()-interval '7 days' THEN 1.0 "
            "WHEN s.shared_at>=clock_timestamp()-interval '30 days' THEN 0.6 ELSE 0.3 END score "
            "FROM personal_wish_shares s JOIN personal_wishes w ON w.id=s.wish_id "
            "JOIN personal_wish_trees t ON t.owner_id=w.owner_id JOIN tree_posts p ON p.id=s.post_id "
            "LEFT JOIN personal_wish_blessings b ON b.wish_id=w.id "
            "AND (b.blessed_at AT TIME ZONE 'Asia/Shanghai')::date<"+std::string(today)+
            " LEFT JOIN users u ON u.id=b.actor_id WHERE NOT s.withdrawn "
            "AND w.status IN ('active','fulfilled') AND p.state='published' "
            "AND (s.shared_at AT TIME ZONE 'Asia/Shanghai')::date<"+std::string(today)+
            " GROUP BY s.post_id,s.shared_at ORDER BY score DESC,s.shared_at,s.post_id LIMIT 10) entries");
    });
}

bool PersonalWishPostgres::cardView(Id viewer, Id post, std::string outcome) {
    const auto story=tree_.get(viewer,post);
    if (!story.content.treeChannel || story.content.visibility!="members")
        throw BusinessError(Failure::NotFound,"故事不存在。");
    if (outcome=="started")
        return !sql_.query("INSERT INTO community_card_views(actor_id,post_id,day) "
            "SELECT $1,$2,"+std::string(today)+" WHERE EXISTS(SELECT 1 FROM tree_rank_entries "
            "WHERE post_id=$2 AND version_id=(SELECT max(id) FROM tree_rank_versions)) "
            "OR EXISTS(SELECT 1 FROM personal_wish_rank_entries WHERE post_id=$2 AND day="+std::string(today)+") "
            "ON CONFLICT DO NOTHING RETURNING post_id",{value(viewer),value(post)}).empty();
    if (outcome!="completed" && outcome!="skipped" && outcome!="reduced")
        throw BusinessError(Failure::Invalid,"未知翻牌状态。");
    return !sql_.query("UPDATE community_card_views SET outcome=$3 WHERE actor_id=$1 AND post_id=$2 AND day="+
        std::string(today)+" AND outcome='started' RETURNING post_id",{value(viewer),value(post),outcome}).empty();
}
}
