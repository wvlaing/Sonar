UPDATE orgs SET default_workplace = NULLIF(%s, '') WHERE lower(name) = lower(%s)
