'use client'

import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { RowCards } from '../../../../lib/orders-sheet/view/OfficeCards'

/** Rows that need no press now, counted in one line ("+ 3 wait for somebody else") and opened in place. No rows: nothing is drawn. */
export function Behind({ words, rows }: { readonly words: string; readonly rows: readonly ReactNode[] }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  if (rows.length === 0) return null
  const Icon = open ? ChevronUp : ChevronDown
  return (
    <div className="fw-onow-later">
      <Button size="sm" variant="quiet" aria-expanded={open} aria-controls={id} onClick={() => setOpen((now) => !now)}>
        {words} <Icon size={14} aria-hidden />
      </Button>
      <div id={id} role="group" aria-label={words} hidden={!open}>
        {open ? <RowCards>{rows}</RowCards> : null}
      </div>
    </div>
  )
}
