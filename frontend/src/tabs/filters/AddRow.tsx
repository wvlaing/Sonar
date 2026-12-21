import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { SECTIONS, type Pending } from './filterTree'

/** The "add a phrase" line shown under an open company while editing. */
export function AddRow({
  value,
  onChange,
  onAdd,
}: {
  value: Pending
  onChange: (next: Pending) => void
  onAdd: () => void
}) {
  const input = useRef<HTMLInputElement>(null)

  function add() {
    if (value.keyword) onAdd()
    input.current?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTableRowElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      add()
    } else if (e.key === 'Escape') {
      onChange({ ...value, keyword: '' })
    }
  }

  return (
    <tr className="add-row" onKeyDown={onKeyDown}>
      <td className="type">
        <select
          aria-label="Filter type"
          value={value.type}
          onChange={(e) => onChange({ ...value, type: e.target.value })}
        >
          {SECTIONS.map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <div className="cell-flex">
          <input
            ref={input}
            className="ell"
            aria-label="Phrase to exclude"
            placeholder="Add a phrase to exclude"
            title="Enter adds it to the list. Spaces at the start or end are kept."
            autoComplete="off"
            value={value.keyword}
            onChange={(e) => onChange({ ...value, keyword: e.target.value })}
          />
          <button type="button" className="btn" disabled={!value.keyword} onClick={add}>
            Add
          </button>
        </div>
      </td>
    </tr>
  )
}

