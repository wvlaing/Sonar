UPDATE orgs SET default_workplace = NULLIF(?, '') WHERE lower(name) = lower(?)
