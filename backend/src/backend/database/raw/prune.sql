-- Delete jobs posted before the cutoff.
DELETE FROM jobs_raw WHERE posted < ?
