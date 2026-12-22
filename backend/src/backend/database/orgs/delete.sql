-- one org and everything of its: its jobs (raw and clean) and its filters.
-- The org itself is last: _orgs.py reads that count to know it existed.
DELETE FROM jobs_clean WHERE lower(org_name)   = lower(:name);
DELETE FROM jobs_raw   WHERE lower(org_name)   = lower(:name);
DELETE FROM filters    WHERE lower(applies_to) = lower(:name);
DELETE FROM orgs       WHERE lower(name)       = lower(:name)
