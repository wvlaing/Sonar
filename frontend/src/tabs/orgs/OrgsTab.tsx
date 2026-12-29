import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { getJSON, postJSON, type CompaniesResponse } from '../../api'
import { Icon } from '../../components/Icon'
import { HeaderPortal, type HeaderSlots } from '../../components/HeaderPortal'
import { ResizableTable, type Col } from '../../components/ResizableTable'
import { SortButton } from '../../components/SortButton'
import { useLoadWhenShown } from '../../hooks/useLoadWhenShown'
import { ariaSort, byText, fmt } from '../../lib'
import './orgs.css'

type SortKey = 'name' | 'ats' | 'found' | 'too_old' | 'non_us' | 'filtered' | 'eligible' | 'seconds'
type CompanyCol = Col & { key: SortKey }

// Jobs Found minus the three middle columns is Eligible jobs. The "+N days" label
// follows MAX_AGE_SHOWN_DAYS on the server, so it is built from what the server sends.
const columns = (maxAge: number): CompanyCol[] => [
  { key: 'name', label: 'Company', width: 320 },
  { key: 'ats', label: 'ATS', width: 180 },
  { key: 'found', label: 'Jobs Found', width: 130 },
  { key: 'too_old', label: `+${maxAge} days`, width: 120 },
  { key: 'non_us', label: 'Non U.S.', width: 110 },
  { key: 'filtered', label: 'Filtered Out', width: 130 },
  { key: 'eligible', label: 'Eligible jobs', width: 140 },
  { key: 'seconds', label: 'Refresh time', width: 150 },
]

function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}m ${whole % 60}s`
}

// what a company's default workplace can be; '' = none, so its jobs stay "Omitted"
const WORKPLACES = ['Remote', 'Onsite', 'Hybrid']

// the kinds of site that have options behind "Advanced"
const HAS_ADVANCED = new Set(['workday'])

// what the pencil's window is showing, kept apart until its Save is pressed
type Draft = { company: string; name: string; workplace: string; filters: string }

type Props = {
  visible: boolean
  onChanged: () => void // the jobs on the Jobs tab changed
  slots: HeaderSlots // spots in the page header that this tab draws into
}

export function OrgsTab({ visible, onChanged, slots }: Props) {
  // null until the first read; read again each time the tab is shown so counts follow
  // pulls and filter edits
  const { data, setData, loadFailed } = useLoadWhenShown<CompaniesResponse>('/api/companies', visible)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 })
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [result, setResult] = useState({ text: '', failed: false }) // shown in the header
  // The + row. `tested` is what the test found for `url`; editing the link clears it.
  const [addOpen, setAddOpen] = useState(false)
  const [tested, setTested] = useState<{ url: string; ats: string; uri: string } | null>(null)
  const [busy, setBusy] = useState(false) // testing or adding
  // Editing: renames and deletions are held here (by the company's current name) and
  // only reach the server on Save.
  const [editing, setEditing] = useState(false)
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [defaults, setDefaults] = useState<Record<string, string>>({})
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  // the pop-out window: `opened` is what it started with, `draft` what it shows now
  const [opened, setOpened] = useState<Draft | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  // whether the mouse went down on the dimmed area, not inside the window
  const pressedOutside = useRef(false)

  const fail = (err: unknown) =>
    setResult({ text: err instanceof Error ? err.message : String(err), failed: true })

  async function setEnabled(company: string, enabled: boolean) {
    // flip the switch right away; the server takes a moment to answer
    const flip = (on: boolean) =>
      setData(
        (d) =>
          d && {
            ...d,
            companies: d.companies.map((c) => (c.name === company ? { ...c, enabled: on } : c)),
          },
      )
    flip(enabled)
    try {
      await postJSON<CompaniesResponse>('/api/companies', { name: company, enabled })
      setResult({ text: `${company} is ${enabled ? 'on' : 'off'}.`, failed: false })
      onChanged()
    } catch (err) {
      flip(!enabled)
      fail(err)
    }
  }

  function startEditing() {
    setRenames({})
    setRemoved(new Set())
    setDefaults({})
    setFilters({})
    setResult({ text: '', failed: false })
    setEditing(true)
  }

  function discard() {
    setEditing(false)
    setResult({ text: '', failed: false })
    setRenames({})
    setRemoved(new Set())
    setDefaults({})
    setFilters({})
  }

  function closeAdd() {
    setAddOpen(false)
    setName('')
    setUrl('')
    setTested(null)
    setResult({ text: '', failed: false })
  }

  const ready = name.trim() !== '' && url.trim() !== ''
  const passed = tested !== null && tested.url === url.trim()

  // the form's one submit button: test first, then save what the test found
  async function testOrAdd(e: FormEvent) {
    e.preventDefault()
    if (busy || !ready) return
    setBusy(true)
    try {
      if (passed) {
        const res = await postJSON<CompaniesResponse & { message: string }>('/api/companies/add', {
          name: name.trim(),
          ats: tested.ats,
          uri: tested.uri,
        })
        setData(res)
        closeAdd()
        setResult({ text: res.message, failed: false })
        onChanged()
      } else {
        const link = url.trim()
        setResult({ text: 'Testing the link…', failed: false })
        const found = await postJSON<{ ats: string; uri: string }>('/api/companies/test', {
          name: name.trim(),
          url: link,
        })
        setTested({ url: link, ...found })
        setResult({ text: `Found ${found.ats}. Save to add it.`, failed: false })
      }
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  function openRow(company: string) {
    const c = data?.companies.find((x) => x.name === company)
    if (!c) return
    const start = {
      company,
      name: renames[company] ?? company,
      workplace: defaults[company] ?? c.default_workplace,
      filters: filters[company] ?? c.filters,
    }
    setOpened(start)
    setDraft(start)
    setAdvancedOpen(false)
    dialog.current?.showModal()
  }

  // move the window's values into the edits waiting for the Save button up top
  function keepDraft() {
    if (!draft) return
    const { company } = draft
    setRenames((r) => ({ ...r, [company]: draft.name }))
    setDefaults((d) => ({ ...d, [company]: draft.workplace }))
    setFilters((f) => ({ ...f, [company]: draft.filters }))
  }

  function deleteRow(company: string) {
    setRemoved((s) => new Set(s).add(company))
    dialog.current?.close()
  }

  const changedNames = Object.entries(renames).filter(
    ([old, now]) => !removed.has(old) && now.trim() !== old,
  )
  const changedDefaults = (data?.companies ?? []).filter(
    (c) => !removed.has(c.name) && (defaults[c.name] ?? c.default_workplace) !== c.default_workplace,
  )
  const changedFilters = (data?.companies ?? []).filter(
    (c) => !removed.has(c.name) && (filters[c.name] ?? c.filters).trim() !== c.filters,
  )
  const dirty =
    removed.size > 0 ||
    changedNames.length > 0 ||
    changedDefaults.length > 0 ||
    changedFilters.length > 0
  const draftChanged =
    draft !== null &&
    opened !== null &&
    (draft.name !== opened.name ||
      draft.workplace !== opened.workplace ||
      draft.filters !== opened.filters)
  const draftOrg = data?.companies.find((c) => c.name === draft?.company)

  async function save() {
    if (saving) return
    if (changedNames.some(([, now]) => !now.trim())) {
      fail(new Error("A company can't have a blank name. Fill it in, or delete it from its pencil."))
      return
    }
    const gone = [...removed]
    if (
      gone.length &&
      !window.confirm(
        `Delete ${gone.length === 1 ? gone[0] : `${gone.length} companies`}, ` +
          `${gone.length === 1 ? 'its' : 'their'} filters and saved jobs?`,
      )
    ) {
      return
    }
    if (
      changedFilters.length &&
      !window.confirm(
        `Change the filters for ${changedFilters.map((c) => c.name).join(', ')}? ` +
          'Their saved jobs are cleared until the next refresh.',
      )
    ) {
      return
    }
    setSaving(true)
    const messages: string[] = []
    let last: CompaniesResponse | null = null
    let done = 0
    try {
      for (const name of gone) {
        last = await postJSON<CompaniesResponse>('/api/companies/delete', { name })
        done++
      }
      for (const c of changedDefaults) {
        last = await postJSON<CompaniesResponse>('/api/companies/default_workplace', {
          name: c.name,
          workplace: defaults[c.name],
        })
        done++
      }
      // before the renames, which would change the names these go by
      for (const c of changedFilters) {
        const res = await postJSON<CompaniesResponse & { message: string }>(
          '/api/companies/filters',
          { name: c.name, filters: filters[c.name] },
        )
        last = res
        messages.push(res.message)
        done++
      }
      for (const [name, new_name] of changedNames) {
        last = await postJSON<CompaniesResponse>('/api/companies/rename', { name, new_name })
        done++
      }
      if (last) setData(last)
      discard()
      if (messages.length) setResult({ text: messages.join(' '), failed: false })
    } catch (err) {
      fail(err)
      // show what the server has now and keep the rest of the edits; Save then only
      // does what is still left
      try {
        const res = await getJSON<CompaniesResponse>('/api/companies')
        const have = new Set(res.companies.map((c) => c.name))
        setData(res)
        setRemoved((s) => new Set([...s].filter((n) => have.has(n))))
        setRenames((r) => Object.fromEntries(Object.entries(r).filter(([n]) => have.has(n))))
      } catch {
        /* keep what we had */
      }
    } finally {
      setSaving(false)
      if (done) onChanged()
    }
  }

  function sortBy(key: SortKey) {
    // text: A to Z first; counts: most first. Click again to reverse.
    const first = key === 'name' || key === 'ats' ? 1 : -1
    setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : first }))
  }

  const { key, dir } = sort
  const cols = columns(data?.max_age_days ?? 30)
  const rows = [...(data?.companies ?? [])]
    .filter((c) => !removed.has(c.name))
    .sort((a, b) => {
      const order =
        key === 'name' || key === 'ats'
          ? byText(a[key], b[key])
          : (a[key] ?? -1) - (b[key] ?? -1)
      return order * dir || byText(a.name, b.name)
    })

  // like "488 new" on Jobs: the count, unless there is something to say
  const statusText = result.text || `${fmt.format(rows.length)} orgs`

  return (
    <>
      <HeaderPortal slot={slots.status} visible={visible}>
        <span className={'status' + (result.failed ? ' error' : '')} aria-live="polite">
          {statusText}
        </span>
      </HeaderPortal>
      <HeaderPortal slot={slots.refresh} visible={visible}>
        {editing && dirty ? (
          <>
            <button
              type="button"
              className="btn icon-btn primary"
              title="Save changes"
              aria-label="Save changes"
              disabled={saving}
              onClick={() => void save()}
            >
              <Icon name="save" />
            </button>
            <button
              type="button"
              className="btn icon-btn"
              title="Discard changes"
              aria-label="Discard changes"
              disabled={saving}
              onClick={discard}
            >
              <Icon name="close" />
            </button>
          </>
        ) : (
          <button
            type="button"
            className={'btn icon-btn' + (editing ? ' on' : '')}
            title={editing ? 'Done editing' : 'Edit companies'}
            aria-label="Edit companies"
            aria-pressed={editing}
            disabled={saving || (!editing && !data)}
            onClick={editing ? discard : startEditing}
          >
            <Icon name="pencil" />
          </button>
        )}
        <button
          type="button"
          className={'btn icon-btn' + (addOpen ? ' on' : '')}
          title="Add a company"
          aria-label="Add a company"
          aria-expanded={addOpen}
          disabled={busy}
          onClick={addOpen ? closeAdd : () => setAddOpen(true)}
        >
          <Icon name="plus" />
        </button>
      </HeaderPortal>

      {addOpen && (
        <form className="add-form" onSubmit={testOrAdd}>
          <div className="fields">
            <input
              aria-label="Company to add"
              placeholder="Company to add"
              autoComplete="off"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="grow"
              type="url"
              aria-label="Link to a job posting"
              placeholder="Link to a job posting"
              autoComplete="off"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                setTested(null)
                setResult({ text: '', failed: false })
              }}
            />
          </div>
          <button
            type="submit"
            className={'btn icon-btn' + (passed ? ' primary' : '')}
            title={passed ? 'Save this company' : 'Test the link'}
            aria-label={passed ? 'Save this company' : 'Test the link'}
            disabled={busy || !ready}
          >
            <Icon name={passed ? 'save' : 'test'} />
          </button>
          <button
            type="button"
            className="btn icon-btn"
            title="Discard"
            aria-label="Discard new company"
            disabled={busy}
            onClick={closeAdd}
          >
            <Icon name="close" />
          </button>
        </form>
      )}

      <ResizableTable
        name="companies"
        columns={cols}
        headProps={(c) => ({ 'aria-sort': ariaSort(sort.key === c.key ? sort.dir : null) })}
        renderHead={(c) => (
          <SortButton
            label={c.label}
            dir={sort.key === c.key ? sort.dir : null}
            onClick={() => sortBy(c.key)}
          />
        )}
      >
        {rows.length ? (
          rows.map((c) => {
            const shown = renames[c.name] ?? c.name
            return (
              <tr key={c.name}>
                <td title={c.name}>
                  {editing ? (
                    <div className="cell-flex">
                      <button
                        type="button"
                        className="pencil"
                        title="Edit this company"
                        aria-label={`Edit ${c.name}`}
                        onClick={() => openRow(c.name)}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
                        </svg>
                      </button>
                      <span className="ell">{shown}</span>
                    </div>
                  ) : (
                    <div className="cell-flex">
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        aria-label={`Show ${c.name} jobs`}
                        checked={c.enabled}
                        onChange={(e) => setEnabled(c.name, e.target.checked)}
                      />
                      <span className="ell">{c.name}</span>
                    </div>
                  )}
                </td>
                <td>{c.ats}</td>
                <td className="center">{fmt.format(c.found)}</td>
                <td className="center">{fmt.format(c.too_old)}</td>
                <td className="center">{fmt.format(c.non_us)}</td>
                <td className="center">{fmt.format(c.filtered)}</td>
                <td className="center">{fmt.format(c.eligible)}</td>
                <td className="center">{duration(c.seconds)}</td>
              </tr>
            )
          })
        ) : (
          <tr>
            <td className="empty" colSpan={cols.length}>
              {loadFailed
                ? 'Could not load companies'
                : data === null
                  ? 'Loading companies...'
                  : 'No companies'}
            </td>
          </tr>
        )}
      </ResizableTable>

      {/* the pencil's window. Save keeps the changes for the Save button up top;
          Cancel, Escape and clicking outside leave things as they were. A drag that
          starts inside (selecting text) doesn't count as clicking outside. */}
      <dialog
        ref={dialog}
        className="org-dialog"
        aria-labelledby="org-dialog-title"
        onClose={() => setDraft(null)}
        onPointerDown={(e) => {
          pressedOutside.current = e.target === dialog.current
        }}
        onClick={(e) => {
          if (pressedOutside.current && e.target === dialog.current) dialog.current.close()
        }}
      >
        {draft && (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault()
              if (draftChanged) keepDraft()
              dialog.current?.close()
            }}
          >
            <h2 id="org-dialog-title">Edit {draft.company}</h2>
            <label className="org-field">
              Name
              <input
                autoComplete="off"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label className="org-field">
              <span>
                Default Workplace <small>(When Not Specified)</small>
              </span>
              <select
                value={draft.workplace}
                onChange={(e) => setDraft({ ...draft, workplace: e.target.value })}
              >
                <option value="">None</option>
                {WORKPLACES.map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
            </label>
            {advancedOpen && (
              <div className="org-field" id="org-advanced">
                <label htmlFor="org-filters">Workday Filters</label>
                <textarea
                  id="org-filters"
                  rows={3}
                  autoFocus
                  spellCheck={false}
                  placeholder="Paste new workday URL with desired filters"
                  value={draft.filters}
                  onChange={(e) => setDraft({ ...draft, filters: e.target.value })}
                />
                {draftOrg?.workday_url && (
                  <a
                    className="org-link"
                    href={draftOrg.workday_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Click here to setup workday filters
                  </a>
                )}
              </div>
            )}
            <div className="org-actions">
              <button
                type="button"
                className="btn danger"
                onClick={() => deleteRow(draft.company)}
              >
                Remove
              </button>
              {HAS_ADVANCED.has(draftOrg?.ats ?? '') && (
                <button
                  type="button"
                  className={'btn' + (advancedOpen ? ' on' : '')}
                  aria-expanded={advancedOpen}
                  aria-controls="org-advanced"
                  onClick={() => setAdvancedOpen((open) => !open)}
                >
                  Advanced
                </button>
              )}
              <button type="submit" className={'btn' + (draftChanged ? ' primary' : '')}>
                {draftChanged ? 'Save' : 'Cancel'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}
