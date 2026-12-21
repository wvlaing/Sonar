import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { getJSON, postJSON, type CompaniesResponse } from '../../api'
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
  // Editing: renames, deletions and a company being added are held here (by the company's
  // current name) and only reach the server on Save.
  const [editing, setEditing] = useState(false)
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [defaults, setDefaults] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  // the company whose pencil was clicked, shown in the pop-out window
  const [editRow, setEditRow] = useState<string | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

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
    setName('')
    setUrl('')
    setResult({ text: '', failed: false })
    setEditing(true)
  }

  function discard() {
    setEditing(false)
    setResult({ text: '', failed: false })
    setRenames({})
    setRemoved(new Set())
    setDefaults({})
    setName('')
    setUrl('')
  }

  function openRow(company: string) {
    setEditRow(company)
    dialog.current?.showModal()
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
  const adding = name.trim() !== '' || url.trim() !== '' // a company typed in the add row
  const dirty = removed.size > 0 || changedNames.length > 0 || changedDefaults.length > 0 || adding

  async function save() {
    if (saving) return
    if (changedNames.some(([, now]) => !now.trim())) {
      fail(new Error("A company can't have a blank name. Fill it in, or delete it from its pencil."))
      return
    }
    if (adding && (!name.trim() || !url.trim())) {
      fail(new Error('To add a company, fill in both its name and a link to one of its job postings.'))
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
    setSaving(true)
    let last: CompaniesResponse | null = null
    let done = 0
    let message = ''
    if (adding) setResult({ text: 'Finding the ATS for the new company…', failed: false })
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
      for (const [name, new_name] of changedNames) {
        last = await postJSON<CompaniesResponse>('/api/companies/rename', { name, new_name })
        done++
      }
      if (adding) {
        const res = await postJSON<CompaniesResponse & { message: string }>('/api/companies/add', {
          name: name.trim(),
          url: url.trim(),
        })
        last = res
        message = res.message
        done++
      }
      if (last) setData(last)
      discard()
      if (message) setResult({ text: message, failed: false })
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
        {editing && dirty && (
          <button type="button" className="btn" disabled={saving} onClick={discard}>
            Discard
          </button>
        )}
        <button
          type="button"
          className={'btn' + (editing && dirty ? ' primary' : '')}
          disabled={saving || (!editing && !data)}
          onClick={editing ? (dirty ? () => void save() : discard) : startEditing}
        >
          {saving ? 'Saving…' : editing ? (dirty ? 'Save' : 'Done') : 'Edit'}
        </button>
      </HeaderPortal>

      {editing && (
        <form
          className="add-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault() // Enter in either box saves, same as the Save button
            if (dirty) void save()
          }}
        >
          <div className="fields">
            <input
              aria-label="Company to add"
              placeholder="Company to add"
              autoComplete="off"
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
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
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
                      <span className="ell">{shown}</span>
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
                    </div>
                  ) : (
                    <div className="cell-flex">
                      <span className="ell">{c.name}</span>
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        aria-label={`Show ${c.name} jobs`}
                        checked={c.enabled}
                        onChange={(e) => setEnabled(c.name, e.target.checked)}
                      />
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

      {/* the pencil's window; clicking the dimmed area outside it closes it. Changes
          go straight into the staged edits, so the window only has to close. */}
      <dialog
        ref={dialog}
        className="org-dialog"
        aria-labelledby="org-dialog-title"
        onClose={() => setEditRow(null)}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      >
        {editRow && (
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault()
              dialog.current?.close()
            }}
          >
            <h2 id="org-dialog-title">Edit {editRow}</h2>
            <label className="org-field">
              Name
              <input
                autoComplete="off"
                value={renames[editRow] ?? editRow}
                onChange={(e) => setRenames((r) => ({ ...r, [editRow]: e.target.value }))}
              />
            </label>
            <label className="org-field">
              Default workplace
              <select
                value={
                  defaults[editRow] ??
                  data?.companies.find((c) => c.name === editRow)?.default_workplace ??
                  ''
                }
                onChange={(e) => setDefaults((d) => ({ ...d, [editRow]: e.target.value }))}
              >
                <option value="">None</option>
                {WORKPLACES.map((w) => (
                  <option key={w}>{w}</option>
                ))}
              </select>
              <span className="org-hint">
                Shown in italics for this company's jobs that don't say. With none, they
                stay Omitted.
              </span>
            </label>
            <div className="org-actions">
              <button type="button" className="btn danger" onClick={() => deleteRow(editRow)}>
                Delete company
              </button>
              <button type="submit" className="btn primary">
                Done
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}
