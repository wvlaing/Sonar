# Sonar

See the jobs you want and none you don't, with no ads or irrelevant "sponsored" listings.

Sonar collects postings straight from company career sites and sorts them newest first by default.

## Design Philosophy

1. **Leave doors open.** Like a submarine's sonar ping, pick up everything out there first, then tune what shows on the return. It's better to throw out 10 irrelevant jobs than to find none.
2. **Take out the trash.** Job titles have no real standard. Assume they are vague, inconsistent, and so stuffed with SEO keywords that a search for "doctor" still returns contract janitorial positions. Rather than hunt for the good ones in that mountain of nonsense, throw out what you know you don't want, then search what's left.
3. **Get there early.** See jobs soon after they're posted, so your application has a better chance of being seen.

The design choices below follow from these.

## How To

### Load the starter data

To add the starter companies and filters, run this from `backend/`:

```sh
uv run sonar sql -f ../scripts/seed.sql
```

These will help you get up and running and can easily be removed later.

### Back up or move your data

Everything is stored in `data/sonar.db`, created on first run. To move Sonar, stop it and copy the `data/` folder along with it.

## Notes and Limitations

### Assumptions

- **United States with no specified office:** Treated as remote, since a country-only requirement very likely means this.
- **Apple:** Treated as hybrid, based on firsthand information from an Apple employee. Apple does not consistently advertise work arrangements.

### Edge case: expired jobs can return as new

Cleaning deletes jobs older than `MAX_AGE_KEPT_DAYS` (set in `config.py`) from `jobs_raw`, which is used to build `jobs_clean`. No record of a deleted job is kept, so if a later pull returns the same `(org_name, role_id)` (the key defined in `tables.sql`), it is saved again as new.

- **Boards with no posted date:** `posted` defaults to the date first seen. A job still listed after `MAX_AGE_KEPT_DAYS` is deleted, then saved on the next pull with a fresh date. This can repeat indefinitely.
- **Boards that return all listings (e.g., Ashby):** Old jobs are saved and then deleted during the same cleaning run, which inflates the pull's "new" count.

This is a deliberate trade-off for simplicity. It lets evergreen roles (high turnover or continuous hiring) resurface, and storage doesn't grow with every job ever deleted. If it becomes a problem, a table of pruned job IDs could prevent re-saving.

## Roadmap

### Soon

- **Dates:** Improve handling for ATS platforms that don't provide a posted date. These jobs are currently treated as just posted. Instead, date them to the earliest time they could have been posted (such as the previous pull), so confirmed dates take priority over estimates.
- **Filters UX:** The `filters` tab is a work in progress and needs a lot of attention, starting with replacing words with symbols.
- **Workplace detection:** Improve consistency and coverage.
- **Locations:** Simplify postings with several locations, keeping only desired ones.
- **Duplicates:** De-duplicate postings that share a title, including across locations.

### Eventually

- **Database:** Consolidate the `database/` folder, which is spread over many small files.
- **ATS integrations:** Support additional ATS platforms.
- **Salary extraction:** Investigate ways to capture salary information.