BEGIN;

ALTER TABLE tree_posts DROP CONSTRAINT tree_posts_visibility_check;
ALTER TABLE tree_posts ADD CONSTRAINT tree_posts_visibility_check
  CHECK (visibility IN ('members','friends','followers','private'));
ALTER TABLE tree_posts DROP CONSTRAINT activity_tree_is_public;
ALTER TABLE tree_posts ADD CONSTRAINT activity_tree_has_category
  CHECK (NOT tree_channel OR category_id IS NOT NULL);

ALTER TABLE tree_media DROP CONSTRAINT tree_media_position_check;
ALTER TABLE tree_media ADD CONSTRAINT tree_media_position_check CHECK(position BETWEEN 0 AND 9);

INSERT INTO phase11_schema_migrations(version, description)
VALUES (33, 'Story audiences and distinct public feed boundaries');

COMMIT;
