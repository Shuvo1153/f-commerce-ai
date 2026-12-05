INSERT INTO "Category" ("id", "name", "slug")
VALUES ('b2188a76-b376-4532-b146-facb5fca9b9f', 'Men''s Collection', 'mens-collection')
ON CONFLICT ("slug") DO UPDATE
SET "name" = EXCLUDED."name";
