import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import './ResizableTable.css'

const MIN_WIDTH = 50 // narrowest a column can be dragged

// bare: an invisible column (no header text, no lines, no resize handle), e.g. for buttons
export type Col = { key: string; label: string; width: number; bare?: boolean }

type HeadProps = {
  className?: string
  'aria-sort'?: 'ascending' | 'descending' | 'none'
}

type Props<C extends Col> = {
  name: string // widths are remembered per table under this name
  columns: C[]
  renderHead: (col: C) => ReactNode
  headProps?: (col: C) => HeadProps
  children?: ReactNode // the <tr>s of one table body
  // Alternative to children: each group is its own little table under the one header, so a
  // sticky row in a group stays pinned only while that group is on screen (freeze panes).
  groups?: { key: string; rows: ReactNode }[]
}

// Column sizes are kept as shares of the table (they add up to 1), so the table can be
// any width and the columns still fill it exactly.
type Shares = Record<string, number>

function defaultShares(flex: Col[]): Shares {
  const total = flex.reduce((sum, c) => sum + c.width, 0)
  return Object.fromEntries(flex.map((c) => [c.key, c.width / total]))
}

function loadShares(name: string, flex: Col[]): Shares {
  const defaults = defaultShares(flex)
  let saved: Record<string, unknown> = {}
  try {
    saved = JSON.parse(localStorage.getItem('sieve:shares:' + name) ?? '{}') ?? {}
  } catch {
    /* storage unavailable or corrupt: use defaults */
  }
  const picked = flex.map((c) => {
    const v = saved[c.key]
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : defaults[c.key]
  })
  const total = picked.reduce((sum, v) => sum + v, 0)
  return Object.fromEntries(flex.map((c, i) => [c.key, picked[i] / total]))
}

function saveShares(name: string, shares: Shares) {
  try {
    localStorage.setItem('sieve:shares:' + name, JSON.stringify(shares))
  } catch {
    /* not worth failing over */
  }
}

/** Turn shares into pixel widths that add up to `avail`, with no column under MIN_WIDTH. */
function layout(shares: number[], avail: number): number[] {
  const out: number[] = new Array(shares.length).fill(MIN_WIDTH)
  let active = shares.map((_, i) => i)
  while (active.length) {
    const total = active.reduce((sum, i) => sum + shares[i], 0)
    const space = avail - MIN_WIDTH * (shares.length - active.length)
    const under = active.filter((i) => (shares[i] / total) * space < MIN_WIDTH)
    if (!under.length) {
      active.forEach((i) => (out[i] = (shares[i] / total) * space))
      break
    }
    active = active.filter((i) => !under.includes(i)) // those stay at MIN_WIDTH
  }
  return out
}

/** An Excel-like frame: drag the edge of a header to resize its column. The table is
 *  always exactly as wide as its frame. Dragging an edge moves it, and the columns to its
 *  right give up (or take back) the space, so the table never grows past the frame and
 *  never scrolls sideways. Bare columns keep their own fixed width. The last resizable
 *  column has no handle: it is whatever the others leave over. Only a frame too narrow
 *  for every column's minimum width scrolls sideways. */
export function ResizableTable<C extends Col>({
  name,
  columns,
  renderHead,
  headProps,
  children,
  groups,
}: Props<C>) {
  const flex = columns.filter((c) => !c.bare)
  const fixedTotal = columns.reduce((sum, c) => sum + (c.bare ? c.width : 0), 0)

  const [shares, setShares] = useState(() => loadShares(name, flex))
  const [frameWidth, setFrameWidth] = useState(0) // 0 until the frame is shown and measured
  const [dragging, setDragging] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const headTableRef = useRef<HTMLTableElement>(null)
  const drag = useRef<{ index: number; startX: number; startPx: number[] } | null>(null)
  const latest = useRef<Shares>(shares)
  const scroll = useRef({ top: 0, left: 0 })
  const headRef = useRef<HTMLTableSectionElement>(null)

  // Measure the room the table has (the frame minus its scrollbar). A hidden tab measures
  // as 0, which is ignored so it keeps the size it had.
  useEffect(() => {
    const wrap = wrapRef.current
    const table = headTableRef.current
    if (!wrap || !table) return
    const measure = () => {
      if (wrap.clientWidth) setFrameWidth(wrap.clientWidth)
    }
    const watch = new ResizeObserver(measure)
    watch.observe(wrap)
    watch.observe(table) // a scrollbar appearing narrows the table, not the frame
    measure()
    return () => watch.disconnect()
  }, [])

  // Publish the header's height as --head-h, so a row can stick right under the header.
  useEffect(() => {
    const wrap = wrapRef.current
    const head = headRef.current
    if (!wrap || !head) return
    const publish = () => {
      if (head.offsetHeight) wrap.style.setProperty('--head-h', head.offsetHeight + 'px')
    }
    const watch = new ResizeObserver(publish)
    watch.observe(head)
    publish()
    return () => watch.disconnect()
  }, [])

  // A hidden tab (display: none) forgets how far it was scrolled. Remember it while
  // the frame is showing, and put it back when it shows again.
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const remember = () => {
      if (wrap.clientWidth) scroll.current = { top: wrap.scrollTop, left: wrap.scrollLeft }
    }
    const restore = new ResizeObserver(() => {
      if (!wrap.clientWidth) return // hidden
      wrap.scrollTop = scroll.current.top
      wrap.scrollLeft = scroll.current.left
    })
    wrap.addEventListener('scroll', remember)
    restore.observe(wrap)
    return () => {
      wrap.removeEventListener('scroll', remember)
      restore.disconnect()
    }
  }, [])

  // Room for the resizable columns: what is left of the frame after the bare ones, but
  // never less than every column's minimum (below that the frame scrolls sideways).
  const defaultTotal = flex.reduce((sum, c) => sum + c.width, 0)
  const avail = Math.max(
    flex.length * MIN_WIDTH,
    frameWidth ? frameWidth - fixedTotal : defaultTotal,
  )
  const flexPx = layout(
    flex.map((c) => shares[c.key]),
    avail,
  )
  const pxByKey = Object.fromEntries(flex.map((c, i) => [c.key, flexPx[i]]))

  function startDrag(e: PointerEvent<HTMLSpanElement>, index: number, key: string) {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { index, startX: e.clientX, startPx: flexPx }
    setDragging(key)
  }

  function moveDrag(e: PointerEvent<HTMLSpanElement>) {
    const d = drag.current
    if (!d) return
    const px = [...d.startPx]
    const delta = e.clientX - d.startX
    const i = d.index
    if (delta > 0) {
      // widen this column by taking from the ones to its right, nearest first
      let want = delta
      for (let j = i + 1; j < px.length && want > 0; j++) {
        const take = Math.min(want, px[j] - MIN_WIDTH)
        px[j] -= take
        px[i] += take
        want -= take
      }
    } else if (delta < 0) {
      // narrow this column and hand the room to its right neighbour
      const give = Math.min(-delta, px[i] - MIN_WIDTH)
      px[i] -= give
      px[i + 1] += give
    }
    const total = px.reduce((sum, v) => sum + v, 0)
    const next = Object.fromEntries(flex.map((c, k) => [c.key, px[k] / total]))
    latest.current = next
    setShares(next)
  }

  function endDrag() {
    if (!drag.current) return
    drag.current = null
    setDragging(null)
    saveShares(name, latest.current)
  }

  const tableStyle = { width: '100%', minWidth: fixedTotal + flex.length * MIN_WIDTH }
  const colgroup = (
    <colgroup>
      {columns.map((c) => (
        <col key={c.key} style={{ width: c.bare ? c.width : pxByKey[c.key] }} />
      ))}
    </colgroup>
  )

  return (
    <div className="grid-wrap" ref={wrapRef}>
      <table className={groups ? 'grid-head' : undefined} style={tableStyle} ref={headTableRef}>
        {colgroup}
        <thead ref={headRef}>
          <tr>
            {columns.map((c) => {
              const hp = headProps?.(c) ?? {}
              const className = [hp.className, c.bare ? 'bare' : ''].filter(Boolean).join(' ')
              const index = flex.findIndex((f) => f.key === c.key)
              const resizable = index >= 0 && index < flex.length - 1
              return (
                <th
                  key={c.key}
                  scope="col"
                  {...hp}
                  className={className || undefined}
                  aria-label={c.bare ? c.label : undefined}
                >
                  <div className="head">{c.bare ? null : renderHead(c)}</div>
                  {resizable && (
                    <span
                      className={'resizer' + (dragging === c.key ? ' active' : '')}
                      title="Drag to resize"
                      onPointerDown={(e) => startDrag(e, index, c.key)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                    />
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        {!groups && <tbody>{children}</tbody>}
      </table>
      {groups?.map((g) => (
        <table key={g.key} className="grid-group" style={tableStyle}>
          {colgroup}
          <tbody>{g.rows}</tbody>
        </table>
      ))}
    </div>
  )
}
