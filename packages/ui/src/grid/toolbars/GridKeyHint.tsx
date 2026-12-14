'use client'

/**
 * Outbound v2 (P1 §1a, ruling R-7) — the ONE place a grid page names its keys. Never above the grid, beside the count
 * or in the header; none on a phone (the page leaves it out).
 *
 *   placement="sheet" — GridSheet: the round `?` at the right of the footer strip. Hover or focus shows the keys; a click
 *     pins them open (aria-expanded), Esc or a second click closes them (they stay closed until the next hover or focus).
 *     Board O02ShipQueue.
 *   placement="pager" — GridCard: the info glyph left of the pager (pass it as GridPager `left`). Boards O24b, O25, O33.
 *
 * The words come from `keyHintWords`: "Keys: / Search · j Next row · …". Hints from `gridShortcutHints` fit as they are.
 */
import { memo, useState } from 'react'

import { Button } from '../../primitives/Button'
import { InfoTip } from '../../primitives/InfoTip'
import { keyHintShown, keyHintWords, type KeyHint } from './keyHintWords'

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

/**
 * The pager glyph: hover or focus shows the keys; Esc hides them while the glyph keeps focus (WCAG 1.4.13 — a tip must
 * be dismissable without moving focus), until the next hover or focus. The keydown bubbles up from InfoTip's own glyph.
 */
function PagerKeyHint({ words }: { words: string }) {
  const [near, setNear] = useState({ hover: false, focus: false })
  const [dismissed, setDismissed] = useState(false)
  const shown = (near.hover || near.focus) && !dismissed
  return (
    <span
      onMouseEnter={() => { setNear(n => ({ ...n, hover: true })); setDismissed(false) }}
      onMouseLeave={() => setNear(n => ({ ...n, hover: false }))}
      onFocus={() => { setNear(n => ({ ...n, focus: true })); setDismissed(false) }}
      onBlur={() => setNear(n => ({ ...n, focus: false }))}
      onKeyDown={e => { if (e.key === 'Escape' && shown) { e.stopPropagation(); setDismissed(true) } }}
    >
      <InfoTip tip={words} shown={shown} />
    </span>
  )
}

export const GridKeyHint = memo(function GridKeyHint({ hints, placement, labels }: GridKeyHintProps) {
  const [near, setNear] = useState({ hover: false, focus: false })
  const [pinned, setPinned] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const words = keyHintWords(hints)
  if (!words) return null
  if (placement === 'pager') return <PagerKeyHint words={words} />
  const l = { ...GRID_KEY_HINT_LABELS, ...labels }
  const shown = keyHintShown({ ...near, pinned, dismissed })
  const close = () => { setPinned(false); setDismissed(true) }
  return (
    <span className="nds-grid-sheet-noteslot">
      <InfoTip tip={words} shown={shown}>
        {/* 18px round, which no Button size offers: `size="xs"` and the class are COUPLED in grid.css. */}
        <Button
          variant="quiet"
          size="xs"
          className="nds-grid-sheet-help"
          aria-expanded={shown}
          aria-label={shown ? l.hide : l.show}
          onClick={() => (pinned ? close() : (setPinned(true), setDismissed(false)))}
          onKeyDown={e => { if (e.key === 'Escape' && shown) { e.stopPropagation(); close() } }}
          onMouseEnter={() => { setNear(n => ({ ...n, hover: true })); setDismissed(false) }}
          onMouseLeave={() => setNear(n => ({ ...n, hover: false }))}
          onFocus={() => { setNear(n => ({ ...n, focus: true })); setDismissed(false) }}
          onBlur={() => setNear(n => ({ ...n, focus: false }))}
        >
          ?
        </Button>
      </InfoTip>
    </span>
  )
})
