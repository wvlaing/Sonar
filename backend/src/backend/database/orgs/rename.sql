-- one org's new name, everywhere the name is used: its jobs (raw and clean) and its filters.
-- The org itself is last: _orgs.py reads that count to know it existed.
UPDATE jobs_clean SET org_name   = :new WHERE lower(org_name)   = lower(:old);
UPDATE jobs_raw   SET org_name   = :new WHERE lower(org_name)   = lower(:old);
UPDATE filters    SET applies_to = :new WHERE lower(applies_to) = lower(:old);
UPDATE orgs       SET name       = :new WHERE lower(name)       = lower(:old)
