'use client'

import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { Need } from './model'
import type { OrderRow, Point } from './one-order'

/**
 * One order's row in "Needs you": its next step, and "+ 3 more on this order", which opens the other points under it, in place. `card` draws one
 * point as its card always was; `more` goes into the first one, after what comes next (`then`: "then: Print and start the work").
 */
export function OneOrder({ row, card, after, opened = false }: { readonly row: OrderRow; readonly card: (point: Point, more?: ReactNode) => ReactNode; readonly after: (needs: readonly Need[], first: Point) => ReactNode; /** Drawn open (a test, a picture). */ readonly opened?: boolean }) {
  const t = useT('today')
  const id = useId()
  const [open, setOpen] = useState(opened)
  const then = row.then.length > 0 ? after(row.then, row.first) : null
  if (row.more.length === 0) return card(row.first, then)
  const Icon = open ? ChevronUp : ChevronDown
  const words = t('orders.moreOnOrder', { count: row.more.length })
  return (
    <>
      {card(
        row.first,
        <>
          {then}
          <Button size="sm" variant="quiet" aria-expanded={open} aria-controls={id} onClick={() => setOpen((now) => !now)}>
            {words} <Icon size={14} aria-hidden />
          </Button>
        </>,
      )}
      <div id={id} className="fw-onow-same" role="group" aria-label={words} hidden={!open}>
        {open ? row.more.map((point) => card(point)) : null}
      </div>
    </>
  )
}
