// Shapes of what backend/web/server.py sends.

export type Job = {
  ats: string;
  company: string;
  title: string;
  url: string | null;
  location: string;
  workplace: string | null;
  assumed: boolean; // workplace is "Omitted" or the company's default, shown in italics
  posted: string;
  new: boolean; // first seen by the last refresh
};

export type Status = {
  running: boolean;
  done: number;
  total: number;
  error: string | null;
  last_run: string | null;
  last_new: number | null;
  last_failed: number;
};

// The gear's settings, saved on the server. max_* are the most each may be set to.
export type Settings = {
  days_shown: number; // show jobs this many days old and newer
  page_size: number; // jobs per page
  show_unused_filters: boolean; // list filters for companies not in Orgs
  max_days: number;
  max_page_size: number;
};

export type FilterRow = { applies_to: string; type: string; keyword: string };

export type FiltersResponse = {
  rows: FilterRow[];
  companies: string[];
  unused: string[]; // companies with filters that aren't in Orgs
  excluded: number; // jobs the filters are keeping off the Jobs tab
};

// Every saved job lands in exactly one of too_old, non_us, filtered or eligible,
// so found = too_old + non_us + filtered + eligible.
export type Company = {
  name: string;
  ats: string;
  found: number; // jobs saved
  too_old: number; // older than max_age_days
  non_us: number; // dropped in cleanup: outside the US
  filtered: number; // dropped in cleanup (contract, intern...) or by your filters
  eligible: number; // what the Jobs tab can show
  enabled: boolean; // false = hidden from Home
  default_workplace: string; // "Remote" / "Onsite" / "Hybrid" for jobs that don't say, "" = none
  seconds: number | null; // how long its last pull took, null = not timed yet
  filters: string; // Workday search filters as a query string, "" = none
  workday_url: string; // the company's Workday search page, "" = not Workday
};

export type CompaniesResponse = {
  max_age_days: number; // the "+N days" column
  companies: Company[];
};

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* no JSON body */
  }
  if (!res.ok) {
    const message = (body as { error?: string } | null)?.error;
    throw new Error(message || "HTTP " + res.status);
  }
  return body as T;
}

export const getJSON = <T>(url: string) => request<T>(url);

export const postJSON = <T>(url: string, data?: object) =>
  request<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data ?? {})
  });
