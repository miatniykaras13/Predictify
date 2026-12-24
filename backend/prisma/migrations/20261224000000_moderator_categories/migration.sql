CREATE TABLE app.moderator_categories (
    user_id integer NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
    category_id integer NOT NULL REFERENCES app.categories(id) ON DELETE RESTRICT,
    PRIMARY KEY (user_id, category_id)
);
CREATE INDEX moderator_categories_category_id_idx ON app.moderator_categories(category_id);
