type Props = {
  label: string
  dir: 1 | -1 | null // which way the table is sorted by this column, null if it is not
  onClick: () => void
}

/** The name in a column header. Clicking it sorts by that column. */
export function SortButton({ label, dir, onClick }: Props) {
  return (
    <button type="button" className="head-main" onClick={onClick}>
      <span className="head-label">{label}</span>
      <span className="head-sort">{dir === null ? '' : dir === 1 ? '▲' : '▼'}</span>
    </button>
  )
}
