'use client'

import { Columns3, List } from 'lucide-react'
import { SegmentedControl } from '@nexus/ui/primitives'
import { viewOf, type ProductionView } from '../../model'
import '../board.css'

/** The switch's words: given by the page (the band draws it outside the page's own words). */
export interface ViewSwitchWords {
  readonly label: string
  readonly list: string
  readonly board: string
}

/** N20 — "List | Board" of My production: in the band on a PC, on its own row in the page on a phone (`wide`). */
export function ViewSwitch({ view, words, wide, onView }: { view: ProductionView; words: ViewSwitchWords; wide?: boolean; onView?: (view: ProductionView) => void }) {
  return (
    <SegmentedControl
      className={wide ? 'fw-pboard-switch is-wide' : 'fw-pboard-switch'}
      ariaLabel={words.label}
      value={view}
      onChange={(next) => onView?.(viewOf(next))}
      options={[
        { value: 'list', label: words.list, icon: <List size={14} aria-hidden /> },
        { value: 'board', label: words.board, icon: <Columns3 size={14} aria-hidden /> },
      ]}
    />
  )
}
