import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { getJSON, postJSON, type FiltersResponse } from '../../api'
import { HeaderPortal, type HeaderSlots } from '../../components/HeaderPortal'
import { ResizableTable, type Col } from '../../components/ResizableTable'
import { SortButton } from '../../components/SortButton'
import { useLoadWhenShown } from '../../hooks/useLoadWhenShown'
import { ariaSort, byText, fmt } from '../../lib'
import { AddRow } from './AddRow'
import {
  diffRows,
  treeGroups,
  type Pending,
  type Row,
  type SortKey,
  type TreeGroup,
} from './filterTree'
import './filters.css'

// an open company always shows at least this many rows under its sub-heading
const MIN_ROWS = 3

type FilterCol = Col & { key: SortKey }
const COLUMNS: FilterCol[] = [
  { key: 'applies_to', label: 'Company', width: 260 },
  { key: 'keyword', label: 'Filters', width: 700 },
]

type Props = {
  visible: boolean
  showUnused: boolean // the gear's setting
  onChanged: () => void // an edit changed which jobs pass the filters
  slots: HeaderSlots // spots in the page header that this tab draws into
}

export function FiltersTab({ visible, showUnused, onChanged, slots }: Props) {
  // null until the first read; read again each time the tab is shown, so edits to
  // filters.json show
  const { data, setData, loadFailed } = useLoadWhenShown<FiltersResponse>('/api/filters', visible)
  const [message, setMessage] = useState('') // what the last save did, shown in the header
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'applies_to', dir: 1 })
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  // Editing works on a draft copy of the filters; nothing reaches the server until Save.
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Row[]>([])
  const [pending, setPending] = useState<Record<string, Pending>>({}) // by company
  const [saving, setSaving] = useState(false)
  const nextId = useRef(1)

  const deferredSearch = useDeferredValue(search)
  const terms = useMemo(
    () => deferredSearch.toLowerCase().split(/\s+/).filter(Boolean),
    [deferredSearch],
  )
  const shownRows = useMemo<Row[]>(
    () => (editing ? draft : (data?.rows ?? [])),
    [editing, draft, data],
  )
  const unused = useMemo(() => new Set(data?.unused), [data])
  const tree = useMemo(
    () => treeGroups(shownRows, data?.companies ?? [], terms, sort, expanded, editing, unused, showUnused),
    [shownRows, data, terms, sort, expanded, editing, unused, showUnused],
  )
  const searching = terms.length > 0

  // everything the lists should hold if saved now: the draft plus any text typed in an add line
  const wanted = useMemo<Row[]>(
    () => [...draft, ...Object.values(pending).filter((p) => p.keyword !== '')],
    [draft, pending],
  )
  const changes = useMemo(
    () => (editing && data ? diffRows(data.rows, wanted) : { del: [], add: [] }),
    [editing, data, wanted],
  )
  const dirty = changes.del.length + changes.add.length > 0

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function sortBy(key: SortKey) {
    // names: A to Z first; filter counts: most to least first. Click again to reverse.
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'keyword' ? -1 : 1 }))
    setMessage('')
  }

  function startEditing() {
    if (!data) return
    const rows = [...data.rows].sort((x, y) => byText(x.keyword.trim(), y.keyword.trim()))
    setDraft(rows.map((r) => ({ ...r, id: nextId.current++, match: r.keyword })))
    setPending({})
    setMessage('')
    setError('')
    setEditing(true)
  }

  function discard() {
    setEditing(false)
    setDraft([])
    setPending({})
    setError('')
  }

  function changeKeyword(id: number, keyword: string) {
    setDraft((rows) => rows.map((r) => (r.id === id ? { ...r, keyword } : r)))
  }

  function removeRow(id: number) {
    setDraft((rows) => rows.filter((r) => r.id !== id))
  }

  function addPending(g: TreeGroup) {
    const p = pending[g.id]
    if (!p?.keyword) return
    // newest first, so it shows right under the add line
    setDraft((rows) => [{ applies_to: g.name, type: p.type, keyword: p.keyword, id: nextId.current++ }, ...rows])
    setPending((all) => ({ ...all, [g.id]: { ...p, keyword: '' } }))
  }

  async function save() {
    if (!data || saving) return
    if (wanted.some((r) => !r.keyword.trim())) {
      setError("A filter can't be blank. Fill it in, or remove it with the ✕.")
      return
    }
    const { del, add } = changes
    setSaving(true)
    setError('')
    let last: FiltersResponse | null = null
    let done = 0
    try {
      for (const [action, r] of [
        ...del.map((r) => ['delete', r] as const),
        ...add.map((r) => ['add', r] as const),
      ]) {
        const body = { action, applies_to: r.applies_to, type: r.type, keyword: r.keyword }
        last = await postJSON<FiltersResponse>('/api/filters', body)
        done++
      }
      if (last) setData(last)
      setEditing(false)
      setDraft([])
      setPending({})
      setMessage(
        `Saved ${done} change${done === 1 ? '' : 's'}. ` +
          `${fmt.format(last?.kept ?? 0)} roles now pass the filters.`,
      )
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      // keep everything typed (add lines included), and show what the server has now;
      // Save then only does what is still left
      setDraft(wanted.map((r) => ({ ...r, id: r.id ?? nextId.current++ })))
      setPending({})
      try {
        setData(await getJSON<FiltersResponse>('/api/filters'))
      } catch {
        /* keep what we had */
      }
      if (done) onChanged()
    } finally {
      setSaving(false)
    }
  }

  // hidden filters aren't counted
  const total = showUnused ? shownRows.length : shownRows.filter((r) => !unused.has(r.applies_to)).length
  const countText = searching
    ? `${fmt.format(tree.matches)} of ${fmt.format(total)} filters`
    : `${fmt.format(total)} filters`
  const statusText = loadFailed
    ? 'Could not load filters'
    : message ||
      (editing ? 'Editing: click a phrase to change it, ✕ removes it, add new ones under a company' : '')

  const fold = (open: boolean, text: string) => (
    <button type="button" className="fold" aria-expanded={open}>
      <span className="arrow">{open ? '▾' : '▸'}</span>
      <span className="ell">{text}</span>
    </button>
  )

  // one little table per company, so an open company's line can stay pinned at the top
  const groups = tree.groups.length
    ? tree.groups.map((g) => {
        // while editing, the add line is the first row under the sub-heading and counts as
        // one of the rows; blanks pad up to the minimum
        const showAdd = g.open && editing && !searching
        const blanks = g.open && !searching ? Math.max(0, MIN_ROWS - g.items.length - (showAdd ? 1 : 0)) : 0
        return {
          key: g.id,
          rows: (
            <>
              <tr className={'group-row' + (g.open ? ' open' : '') + (g.unused ? ' unused' : '')} onClick={() => toggle('co:' + g.id)}>
                <td title={g.name}>{fold(g.open, g.name)}</td>
                <td className="muted">{g.count === 1 ? '1 filter' : `${g.count} filters`}</td>
              </tr>
              {g.open && (
                <tr className="sub">
                  <td>Filter type</td>
                  <td>Excluded phrases</td>
                </tr>
              )}
              {showAdd && (
                <AddRow
                  value={pending[g.id] ?? { applies_to: g.name, type: 'title', keyword: '' }}
                  onChange={(next) => setPending((all) => ({ ...all, [g.id]: next }))}
                  onAdd={() => addPending(g)}
                />
              )}
              {g.items.map((item) => {
                // quote words with leading or trailing spaces so the space is visible
                const text = item.keyword === item.keyword.trim() ? item.keyword : `"${item.keyword}"`
                const id = item.id
                return (
                  <tr key={id ?? `${item.type}|${item.keyword}`} className={g.unused ? 'unused' : undefined}>
                    <td className="type" title={item.label}>
                      {item.label}
                    </td>
                    <td className="kw" title={text}>
                      {editing && id !== undefined ? (
                        <div className="cell-edit">
                          <input
                            aria-label={`${item.label} phrase`}
                            autoComplete="off"
                            value={item.keyword}
                            onChange={(e) => changeKeyword(id, e.target.value)}
                          />
                          <button
                            type="button"
                            className="del"
                            title="Remove this filter"
                            aria-label={`Remove filter ${text}`}
                            onClick={() => removeRow(id)}
                          >
                            {'✕'}
                          </button>
                        </div>
                      ) : (
                        <span className="ell">{text}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
              {Array.from({ length: blanks }, (_, i) => (
                <tr key={'blank' + i} className="blank">
                  <td>{'\u00a0'}</td>
                  <td>{'\u00a0'}</td>
                </tr>
              ))}
            </>
          ),
        }
      })
    : [
        {
          key: 'empty',
          rows: (
            <tr>
              <td className="empty" colSpan={COLUMNS.length}>
                {total ? 'No rows match' : data === null ? 'Loading filters...' : 'No filters yet'}
              </td>
            </tr>
          ),
        },
      ]

  return (
    <>
      <HeaderPortal slot={slots.search} visible={visible}>
        <input
          type="search"
          placeholder="Search filters"
          aria-label="Search filters"
          autoComplete="off"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setMessage('')
          }}
        />
      </HeaderPortal>
      <HeaderPortal slot={slots.status} visible={visible}>
        <span className="status" aria-live="polite">
          {statusText}
        </span>
      </HeaderPortal>
      <HeaderPortal slot={slots.refresh} visible={visible}>
        <span className="status head-count">{countText}</span>
      </HeaderPortal>

      <ResizableTable
        name="filters2"
        columns={COLUMNS}
        headProps={(c) => ({ 'aria-sort': ariaSort(sort.key === c.key ? sort.dir : null) })}
        renderHead={(c) => (
          <>
            <SortButton
              label={c.label}
              dir={sort.key === c.key ? sort.dir : null}
              onClick={() => sortBy(c.key)}
            />
            {c.key === 'keyword' && (
              <div className="head-actions">
                {editing && dirty && (
                  <button type="button" className="btn" disabled={saving} onClick={discard}>
                    Discard
                  </button>
                )}
                {/* Edit -> Cancel (nothing changed yet) -> Save (once something has) */}
                <button
                  type="button"
                  className={'btn' + (editing ? (dirty ? ' primary' : ' on') : '')}
                  disabled={saving || (!editing && !data)}
                  onClick={editing ? (dirty ? () => void save() : discard) : startEditing}
                >
                  {saving ? 'Saving…' : editing ? (dirty ? 'Save' : 'Cancel') : 'Edit'}
                </button>
              </div>
            )}
          </>
        )}
        groups={groups}
      />

      <p className="error" role="alert" hidden={!error}>
        {error}
      </p>
    </>
  )
}