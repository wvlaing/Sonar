-- TIMESTAMP, LIST and BOOLEAN are converted by connection.py: times are stored as
-- UTC text, lists as JSON and true/false as 1/0. The Python side decides the clock
-- (UTC for raw, Eastern for clean, see models.CleanJob).

CREATE TABLE IF NOT EXISTS jobs_raw (
    ats        TEXT NOT NULL,
    org_name   TEXT NOT NULL,
    role_id    TEXT NOT NULL,
    title      TEXT NOT NULL,
    url        TEXT,
    locations  LIST NOT NULL,
    posted     TIMESTAMP NOT NULL,
    seen       TIMESTAMP NOT NULL,
    workplace  TEXT NOT NULL,
    PRIMARY KEY (org_name, role_id)
);

CREATE TABLE IF NOT EXISTS jobs_clean (
    ats        TEXT NOT NULL,
    org_name   TEXT NOT NULL,
    role_id    TEXT NOT NULL,
    title      TEXT NOT NULL,
    posted     TIMESTAMP NOT NULL,
    seen       TIMESTAMP NOT NULL,
    url        TEXT,
    places     LIST NOT NULL,
    workplace  TEXT NOT NULL,
    PRIMARY KEY (org_name, role_id)
);

-- the companies we pull from. `uri` is the board's public page, for example
-- https://jobs.ashbyhq.com/ramp; each adapter takes what it needs from it, and a
-- query on it carries that board's own filters (see the adapters).
-- `name` is what jobs_raw.org_name refers to, so renaming one makes its jobs look new.
-- `enabled` false hides a company's jobs and leaves it out of the page's refresh
-- button (a full pull still reads it). `pull_seconds` is how long its last pull took.
-- `default_workplace` (Remote / Onsite / Hybrid, NULL = none) is shown for this
-- company's jobs that don't say, instead of "Omitted". Set from the Orgs tab.
CREATE TABLE IF NOT EXISTS orgs (
    name              TEXT PRIMARY KEY,
    ats               TEXT NOT NULL,
    uri               TEXT NOT NULL,
    enabled           BOOLEAN NOT NULL DEFAULT TRUE,
    pull_seconds      REAL,
    default_workplace TEXT,
    last_pulled       TIMESTAMP
);

-- what you don't want to see, edited on the page's Filters tab. `applies_to` is an
-- org's name, or '' for every company. `kind` is one of:
--   title     a word that, anywhere in a title, hides the job
--   exact     a whole title to hide
--   location  a place to leave out of a job's locations (no places left = hidden)
CREATE TABLE IF NOT EXISTS filters (
    applies_to TEXT NOT NULL,
    kind       TEXT NOT NULL,
    keyword    TEXT NOT NULL
);

-- Capitalisation doesn't make a new company or filter. The DELETE and DROP bring
-- a database made before this rule up to date.
CREATE UNIQUE INDEX IF NOT EXISTS orgs_once ON orgs (name COLLATE NOCASE);
DELETE FROM filters WHERE rowid NOT IN (
    SELECT MIN(rowid) FROM filters GROUP BY lower(applies_to), kind, lower(keyword)
);
DROP INDEX IF EXISTS filters_once;
CREATE UNIQUE INDEX filters_once
    ON filters (applies_to COLLATE NOCASE, kind, keyword COLLATE NOCASE);

-- the page's settings (gear icon), one row per setting: days_shown, page_size,
-- show_unused_filters.
-- A setting with no row uses its default from config.py.
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- how many times each company's jobs have changed, so view.py knows which companies
-- to work out again. The triggers keep it right however the change is made, including
-- another process (`sonar refresh`, `sonar sql`).
CREATE TABLE IF NOT EXISTS job_versions (
    org_name TEXT PRIMARY KEY,
    version  INTEGER NOT NULL
);
-- a database made before this table already has jobs
INSERT OR IGNORE INTO job_versions SELECT DISTINCT org_name, 0 FROM jobs_raw;

CREATE TRIGGER IF NOT EXISTS raw_insert AFTER INSERT ON jobs_raw BEGIN
    INSERT INTO job_versions VALUES (NEW.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER IF NOT EXISTS raw_update AFTER UPDATE ON jobs_raw BEGIN
    INSERT INTO job_versions VALUES (OLD.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
    INSERT INTO job_versions VALUES (NEW.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER IF NOT EXISTS raw_delete AFTER DELETE ON jobs_raw BEGIN
    INSERT INTO job_versions VALUES (OLD.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER IF NOT EXISTS clean_insert AFTER INSERT ON jobs_clean BEGIN
    INSERT INTO job_versions VALUES (NEW.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER IF NOT EXISTS clean_update AFTER UPDATE ON jobs_clean BEGIN
    INSERT INTO job_versions VALUES (OLD.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
    INSERT INTO job_versions VALUES (NEW.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER IF NOT EXISTS clean_delete AFTER DELETE ON jobs_clean BEGIN
    INSERT INTO job_versions VALUES (OLD.org_name, 1)
    ON CONFLICT (org_name) DO UPDATE SET version = version + 1;
END;
