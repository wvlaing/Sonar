import type { FilterRow } from "../../api";
import { byText } from "../../lib";

export const ALL = "All Companies";
// [type, label shown in the first column of a filter row]
export const SECTIONS = [
  ["title", "Title"],
  ["exact", "Exact title"],
  ["location", "Location"]
] as const;

export type SortKey = "applies_to" | "keyword";

// A filter as the table handles it. While editing, rows also carry an id (so the text box
// keeps focus as you type) and `match`, the phrase as it was when editing began (so a
// search keeps showing a row while you retype it).
export type Row = FilterRow & { id?: number; match?: string };
export type Pending = { applies_to: string; type: string; keyword: string }; // text typed in an add line

type Section = { type: string; label: string; items: Row[] };
type Group = { id: string; name: string; sections: Section[]; count: number };

export type Item = {
  type: string;
  label: string;
  keyword: string;
  id?: number;
};
// One company in the table: its line, plus its filters when it is open.
export type TreeGroup = {
  id: string;
  name: string;
  count: number;
  open: boolean;
  unused: boolean; // not in Orgs, so its filters do nothing
  items: Item[];
};

export const companyId = (name: string) =>
  /^(global|all companies)$/i.test(name) ? "all" : name.toLowerCase();

const keyOf = (r: FilterRow) =>
  `${r.applies_to}\u0000${r.type}\u0000${r.keyword}`;

/** What has to happen on the server to turn `server` into `wanted`. A rename is a
 *  delete plus an add. Comparing whole lists keeps this safe to repeat after a failure. */
export function diffRows(server: FilterRow[], wanted: FilterRow[]) {
  const have = new Map(server.map((r) => [keyOf(r), r]));
  const want = new Map(wanted.map((r) => [keyOf(r), r]));
  return {
    del: [...have].filter(([k]) => !want.has(k)).map(([, r]) => r),
    add: [...want].filter(([k]) => !have.has(k)).map(([, r]) => r)
  };
}

/** Server rows -> companies, each with its filters grouped by type. While editing the
 *  order is kept as is, so rows don't jump around under the cursor as you type. */
function groupFilters(
  rows: Row[],
  companies: string[],
  keepOrder: boolean
): Group[] {
  const entries = new Map<
    string,
    { name: string; types: Map<string, Row[]> }
  >();
  const everyone = { name: ALL, types: new Map<string, Row[]>() };
  entries.set("all", everyone);
  // every company gets a line, with or without filters
  for (const name of companies) {
    entries.set(companyId(name), { name, types: new Map<string, Row[]>() });
  }
  for (const r of rows) {
    const id = companyId(r.applies_to);
    const entry = entries.get(id) ?? {
      name: r.applies_to,
      types: new Map<string, Row[]>()
    };
    entries.set(id, entry);
    entry.types.set(r.type, [...(entry.types.get(r.type) ?? []), r]);
  }
  for (const [type] of SECTIONS)
    if (!everyone.types.has(type)) everyone.types.set(type, []);

  return [...entries].map(([id, entry]) => {
    const sections = SECTIONS.filter(([type]) => entry.types.has(type)).map(
      ([type, label]) => {
        const items = [...(entry.types.get(type) ?? [])];
        if (!keepOrder)
          items.sort((x, y) => byText(x.keyword.trim(), y.keyword.trim()));
        return { type, label, items };
      }
    );
    return {
      id,
      name: entry.name,
      sections,
      count: sections.reduce((n, s) => n + s.items.length, 0)
    };
  });
}

/** The companies the table shows right now: respects folding, the search box and the sort. */
export function treeGroups(
  rows: Row[],
  names: string[],
  terms: string[],
  sort: { key: SortKey; dir: 1 | -1 },
  expanded: ReadonlySet<string>,
  keepOrder: boolean,
  unused: ReadonlySet<string>,
  showUnused: boolean
) {
  const groups = groupFilters(rows, names, keepOrder);
  const everyone = groups.filter((g) => g.id === "all");
  const companies = groups
    .filter((g) => g.id !== "all")
    .sort((a, b) =>
      sort.key === "keyword"
        ? (a.count - b.count) * sort.dir || byText(a.name, b.name)
        : byText(a.name, b.name) * sort.dir
    );
  const searching = terms.length > 0; // a search opens everything it finds
  const out: TreeGroup[] = [];
  let matches = 0;
  for (const g of [...everyone, ...companies]) {
    const isUnused = unused.has(g.name);
    // setting off: also hide companies with no filters, except while editing,
    // so a first filter can still be added
    const empty = g.id !== "all" && !g.count && !keepOrder;
    if ((isUnused || empty) && !showUnused) continue;
    const sections = g.sections
      .map((sec) => ({
        sec,
        items: searching
          ? sec.items.filter((w) =>
              terms.every((t) =>
                `${g.name} ${sec.label} ${w.match ?? w.keyword}`
                  .toLowerCase()
                  .includes(t)
              )
            )
          : sec.items
      }))
      .filter(({ items }) => !searching || items.length);
    const nameMatches = terms.every((t) => g.name.toLowerCase().includes(t));
    if (searching && !sections.length && !nameMatches) continue;
    const count = sections.reduce((n, s) => n + s.items.length, 0);
    matches += count;
    const open = searching || expanded.has("co:" + g.id);
    const items: Item[] = open
      ? sections.flatMap(({ sec, items }) =>
          items.map((w) => ({
            type: sec.type,
            label: sec.label,
            keyword: w.keyword,
            id: w.id
          }))
        )
      : [];
    out.push({
      id: g.id,
      name: g.name,
      count,
      open,
      unused: isUnused,
      items
    });
  }
  return { groups: out, matches };
}
