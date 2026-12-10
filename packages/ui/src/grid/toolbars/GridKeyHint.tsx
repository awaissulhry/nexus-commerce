'use client'

/**
 * Outbound v2 (P1 §1a, ruling R-7) — the ONE place a grid page names its keys. Never above the grid, beside the count
 * or in the header; none on a phone (the page leaves it out).
 *
 *   placement="sheet" — GridSheet: the round `?` at the right of the footer strip. Hover or focus shows the keys; a click
 *     pins them open (aria-expanded), Esc or a second click closes. Board O02ShipQueue.
 *   placement="pager" — GridCard: the info glyph left of the pager (pass it as GridPager `left`). Boards O24b, O25, O33.
 *
 * The words come from `keyHintWords`: "Keys: / Search · j Next row · …". Hints from `gridShortcutHints` fit as they are.
 */
import { memo, useState } from 'react'

import { Button } from '../../primitives/Button'
import { InfoTip } from '../../primitives/InfoTip'
import { keyHintWords, type KeyHint } from './keyHintWords'

export interface GridKeyHintLabels {
  show: string
  hide: string
}

export const GRID_KEY_HINT_LABELS: GridKeyHintLabels = { show: 'Show the keyboard shortcuts', hide: 'Hide the keyboard shortcuts' }

export interface GridKeyHintProps {
  hints: readonly KeyHint[]
  placement: 'sheet' | 'pager'
  labels?: Partial<GridKeyHintLabels>
}

export const GridKeyHint = memo(function GridKeyHint({ hints, placement, labels }: GridKeyHintProps) {
  const [pinned, setPinned] = useState(false)
  const words = keyHintWords(hints)
  if (!words) return null
  if (placement === 'pager') return <InfoTip tip={words} />
  const l = { ...GRID_KEY_HINT_LABELS, ...labels }
  return (
    <span className="nds-grid-sheet-noteslot">
      <InfoTip tip={words} pinned={pinned}>
        {/* 18px round, which no Button size offers: `size="xs"` and the class are COUPLED in grid.css. */}
        <Button
          variant="quiet"
          size="xs"
          className="nds-grid-sheet-help"
          aria-expanded={pinned}
          aria-label={pinned ? l.hide : l.show}
          onClick={() => setPinned(p => !p)}
          onKeyDown={e => { if (e.key === 'Escape' && pinned) { e.stopPropagation(); setPinned(false) } }}
        >
          ?
        </Button>
      </InfoTip>
    </span>
  )
})
