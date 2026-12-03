#include "HotTopicPostgres.h"

#include "backend/application/modules/shared/infrastructure/SqlContext/SqlContext.h"

namespace webserver::function3 {
namespace {

// Scope the source to published public posts and omit bundled sample content.
// One person contributes once per topic per interaction type over the window.
constexpr auto buildSnapshot = R"SQL(
WITH bounds AS (
    SELECT $1::bigint AS hour, $2::bigint AS ms, $2::bigint - 86400000 AS beginning
), posts AS MATERIALIZED (
    SELECT p.id, p.author_id, p.category_id FROM tree_posts p
    JOIN users u ON u.id=p.author_id AND NOT u.disabled AND NOT u.ai_account
    CROSS JOIN bounds b
    WHERE p.state='published' AND p.tree_channel AND p.visibility='members'
        AND p.created_ms >= b.beginning AND p.created_ms <= b.ms
        AND NOT (p.request_key LIKE 'study-example:v1:%'
            AND p.canonical_request='{"source":"nebula-study-example-v1"}')
), signals AS (
    SELECT DISTINCT category_id, author_id AS actor, 30 AS weight FROM posts
    UNION ALL
    SELECT DISTINCT p.category_id, l.user_id, 10 FROM posts p
    JOIN tree_likes l ON l.post_id=p.id AND l.user_id<>p.author_id
    UNION ALL
    SELECT DISTINCT p.category_id, r.author_id, 20 FROM posts p
    JOIN tree_replies r ON r.post_id=p.id AND r.author_id<>p.author_id AND NOT r.deleted
    CROSS JOIN bounds b
    WHERE r.created_ms >= b.beginning AND r.created_ms <= b.ms
    UNION ALL
    SELECT DISTINCT t.category_id, t.user_id, 10 FROM hot_topic_clicks t
    CROSS JOIN bounds b WHERE t.hour >= b.hour-23 AND t.hour <= b.hour
), scores AS (
    SELECT s.category_id, sum(CASE WHEN u.created_at > to_timestamp(b.beginning / 1000.0)
        THEN s.weight * 3 / 10 ELSE s.weight END) AS heat
    FROM signals s
    JOIN users u ON u.id=s.actor AND NOT u.disabled AND NOT u.ai_account
    JOIN tree_categories c ON c.id=s.category_id AND c.active
    CROSS JOIN bounds b
    GROUP BY s.category_id
    HAVING count(DISTINCT s.actor) >= 2
), ranked AS (
    SELECT category_id, heat, row_number() OVER (ORDER BY heat DESC, category_id) AS rank
    FROM scores ORDER BY heat DESC, category_id LIMIT 50
)
INSERT INTO hot_topic_entries(hour,rank,category_id,heat_tenths)
SELECT b.hour, r.rank, r.category_id, r.heat FROM ranked r CROSS JOIN bounds b
)SQL";

}

void HotTopicPostgres::refresh()
{
    sql_.transact([&]{
        const auto now = sql_.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint")[0][0];
        const auto hour = std::stoll(now) / 3600000;
        const auto slot = std::to_string(hour);
        const auto inserted = sql_.query(
            "INSERT INTO hot_topic_runs(hour) VALUES($1::bigint) ON CONFLICT DO NOTHING RETURNING hour", {slot});
        if (inserted.empty()) return;

        sql_.query(buildSnapshot, {slot, now});
        sql_.query("DELETE FROM hot_topic_runs WHERE hour < $1::bigint", {std::to_string(hour - 72)});
        sql_.query("DELETE FROM hot_topic_clicks WHERE hour < $1::bigint", {std::to_string(hour - 48)});
        sql_.query("DELETE FROM hot_topic_ignores WHERE hidden_until <= CURRENT_TIMESTAMP");
    });
}

HotTopics HotTopicPostgres::load(Id user, std::size_t limit) const
{
    const auto rows = sql_.query(R"SQL(
WITH latest AS (
    SELECT hour, refreshed_at FROM hot_topic_runs ORDER BY hour DESC LIMIT 1
), topics AS (
    SELECT c.id, c.name FROM tree_categories c WHERE c.active
    AND NOT EXISTS (
        SELECT 1 FROM hot_topic_ignores i WHERE i.user_id=$1::bigint
        AND i.category_id=c.id AND i.hidden_until > CURRENT_TIMESTAMP
    )
), ranked AS (
    SELECT t.id,t.name,e.rank,e.heat_tenths FROM latest l
    JOIN hot_topic_entries e ON e.hour=l.hour JOIN topics t ON t.id=e.category_id
), selected AS (
    SELECT id,name,rank,heat_tenths FROM ranked
    UNION ALL
    SELECT id,name,0,0 FROM topics WHERE NOT EXISTS (SELECT 1 FROM ranked)
    ORDER BY rank,name,id LIMIT $2::bigint
)
SELECT COALESCE(floor(extract(epoch FROM l.refreshed_at)*1000)::bigint,0),
    COALESCE(l.refreshed_at < CURRENT_TIMESTAMP - INTERVAL '2 hours', false),
    s.id,s.name,s.rank,s.heat_tenths
FROM (SELECT 1) anchor LEFT JOIN latest l ON true LEFT JOIN selected s ON true
ORDER BY s.rank,s.name,s.id
)SQL", {std::to_string(user), std::to_string(limit)});
    HotTopics result{std::stoll(rows.front()[0]), rows.front()[1] == "t", {}};
    for (const auto &row : rows)
        if (!row[2].empty())
            result.items.push_back({std::stoull(row[2]), row[3], std::stoull(row[4]), std::stoull(row[5])});
    return result;
}

bool HotTopicPostgres::recordClick(Id user, Id category)
{
    const auto owner = std::to_string(user);
    bool counted = false;
    sql_.transact([&]{
        // A per-account lock also bounds simultaneous clicks on different topics.
        sql_.query("SELECT pg_advisory_xact_lock(hashtextextended('hot-topics:' || $1::text,0))", {owner});
        const auto row = sql_.query(R"SQL(
WITH slot AS (SELECT floor(extract(epoch FROM CURRENT_TIMESTAMP)/3600)::bigint AS hour,
    CURRENT_TIMESTAMP AS now)
INSERT INTO hot_topic_clicks(user_id, category_id, hour, clicked_at)
SELECT u.id, c.id, s.hour, s.now FROM users u CROSS JOIN tree_categories c CROSS JOIN slot s
WHERE u.id=$1::bigint AND NOT u.disabled AND NOT u.ai_account AND c.id=$2::bigint AND c.active
    AND (SELECT count(*) FROM hot_topic_clicks h WHERE h.user_id=u.id AND h.hour=s.hour) < 10
    AND NOT EXISTS (SELECT 1 FROM hot_topic_clicks h WHERE h.user_id=u.id AND h.category_id=c.id
        AND h.clicked_at > s.now - INTERVAL '1 hour')
ON CONFLICT DO NOTHING RETURNING 1
)SQL", {owner, std::to_string(category)});
        counted = !row.empty();
    });
    return counted;
}

bool HotTopicPostgres::dismiss(Id user, Id category)
{
    return !sql_.query(R"SQL(
INSERT INTO hot_topic_ignores(user_id, category_id, hidden_until)
SELECT $1::bigint,id,CURRENT_TIMESTAMP + INTERVAL '24 hours' FROM tree_categories
WHERE id=$2::bigint AND active
ON CONFLICT(user_id,category_id) DO UPDATE SET hidden_until=EXCLUDED.hidden_until
RETURNING 1
)SQL", {std::to_string(user), std::to_string(category)}).empty();
}

}
