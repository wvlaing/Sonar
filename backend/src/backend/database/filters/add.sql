-- no row is added when the filter is already there (the unique index ignores case)
INSERT INTO filters (applies_to, kind, keyword) VALUES (?, ?, ?)
ON CONFLICT DO NOTHING
