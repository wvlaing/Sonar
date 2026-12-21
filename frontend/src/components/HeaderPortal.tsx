import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The spots in the page header that a tab draws its search box, status text and
 *  buttons into (they are made in App.tsx). */
export type HeaderSlots = {
  search: HTMLElement | null
  status: HTMLElement | null
  refresh: HTMLElement | null
}

type Props = {
  slot: HTMLElement | null
  visible: boolean // only the tab being shown draws into the header
  children: ReactNode
}

export function HeaderPortal({ slot, visible, children }: Props) {
  return visible && slot ? createPortal(children, slot) : null
}
