-- a new link for one org. Its saved jobs came from the old one, so they go.
-- The org itself is last: _orgs.py reads that count to know it existed.
DELETE FROM jobs_clean WHERE lower(org_name) = lower(:name);
DELETE FROM jobs_raw   WHERE lower(org_name) = lower(:name);
UPDATE orgs SET uri = :uri, last_pulled = NULL WHERE lower(name) = lower(:name)
