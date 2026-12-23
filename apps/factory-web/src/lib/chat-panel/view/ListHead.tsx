'use client'

import type { ReactElement, ReactNode } from 'react'
import { ChevronLeft, Maximize2, PanelRight, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'

/** The list's head: its title, the one "New", big or small (where the window has room) (drawn only for who may make something), close. While a new group is made: back to the chats and its name. The floor door: the title alone. */
export function ListHead({ title, newGroup, back = null, size = null, closeLabel, onClose }: { title: string; newGroup?: ReactNode; back?: { readonly label: string; readonly onBack: () => void } | null; size?: { readonly big: boolean; readonly label: string; readonly onSize: () => void } | null; closeLabel: string; onClose: (() => void) | null }): ReactElement {
  return (
    <div className="fw-cp-head is-list">
      {back ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={back.label} title={back.label} onClick={back.onBack}>
          <ChevronLeft size={18} aria-hidden />
        </Button>
      ) : null}
      <h2 className="fw-cp-title">{title}</h2>
      {newGroup}
      {size ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn fw-cp-size" aria-label={size.label} title={size.label} aria-pressed={size.big} onClick={size.onSize}>
          {size.big ? <PanelRight size={18} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
        </Button>
      ) : null}
      {onClose ? (
        <Button size="sm" variant="quiet" className="icon fw-cp-hbtn" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
          <X size={18} aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
