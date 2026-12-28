'use client'

/**
 * J, K and X for the list on the screen (rules: `lib/list-letters.ts`). A letter is given to the grid as the key it knows (an arrow,
 * Space), so what follows is the grid's own: the ring, the scrolling, the tick.
 *
 * Never while a person types, in a menu, a window or an open cell. A page that took the key itself is left alone: this looks after
 * every other listener had its turn. Where parcels and goods are scanned (`/fulfillment`) a scanner is a keyboard too: X waits there
 * until it stood alone (Outbound's scan guard), so a code ticks nothing; the page that waits for the code still gets it.
 */
import { useEffect, useRef } from 'react'
import { hrefMatchesPath } from '@/app/_shared/app-rail-active'
import { useShownPageKeys } from '@/lib/page-keys'
import { keyOfLetter, lettersFor } from '@/lib/list-letters'
import { usePathname } from '@/lib/workspaces/navigation'
import type { ScanGuard } from '@/app/fulfillment/outbound/_lib/scanGuard'

const BUSY = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"], [role="dialog"], [role="menu"], [role="listbox"], .ag-popup-editor, .ag-cell-inline-editing'
const WINDOW = '[aria-modal="true"], dialog[open]'

/** The grid of the focus; without one, the first grid on the page that can take the focus. */
function gridOf(at: Element | null): HTMLElement | null {
  const own = at?.closest<HTMLElement>('.ag-root-wrapper')
  if (own) return own
  return [...document.querySelectorAll<HTMLElement>('main .ag-root-wrapper')].find((grid) => grid.offsetParent !== null && grid.querySelector('.ag-row .ag-cell[tabindex]')) ?? null
}

function press(key: 'ArrowDown' | 'ArrowUp' | ' '): void {
  const grid = gridOf(document.activeElement)
  if (!grid || document.querySelector(WINDOW) || document.activeElement?.closest(BUSY)) return
  let cell = document.activeElement?.closest<HTMLElement>('.ag-cell, .ag-header-cell') ?? null
  if (!cell || !grid.contains(cell)) {
    // Nothing of the list has the focus: a move begins at the first row, a tick needs a row.
    if (key === ' ') return
    cell = grid.querySelector<HTMLElement>('.ag-header-cell[col-id]:not([col-id="ag-Grid-SelectionColumn"])')
    cell?.focus({ preventScroll: true })
    key = 'ArrowDown'
  }
  if (key === ' ' && !cell?.classList.contains('ag-cell')) return
  cell?.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key, bubbles: true, cancelable: true }))
}

export function ListLetters() {
  const { move, tick } = lettersFor(useShownPageKeys()), scanned = hrefMatchesPath('/fulfillment', usePathname() ?? '')
  const guard = useRef<ScanGuard | null>(null)
  useEffect(() => {
    if (!tick || !scanned) return
    let alive = true
    void import('@/app/fulfillment/outbound/_lib/scanGuard').then((m) => { if (alive) guard.current = m.createScanGuard() }).catch(() => { /* without the guard X stays off */ })
    return () => { alive = false; guard.current = null }
  }, [tick, scanned])
  useEffect(() => {
    if (!move && !tick) return
    let waits: number | null = null
    const stop = () => { if (waits !== null) window.clearTimeout(waits); waits = null }
    const down = (event: KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || at?.closest(BUSY) || document.querySelector(WINDOW)) { stop(); guard.current?.reset(); return }
      const together = !event.repeat && guard.current ? guard.current.key(event.key, event.timeStamp).together : false
      if (together) stop()
      const key = keyOfLetter(event.key, { move, tick })
      if (!key || (key === ' ' && (event.repeat || together || (scanned && !guard.current)))) return
      stop()
      // After every other listener: what the page did itself is not done again. X: 250 ms, the pause of a scanner (KEY_PAUSE_MS).
      waits = window.setTimeout(() => { waits = null; if (!event.defaultPrevented) press(key) }, key === ' ' && scanned ? 250 : 0)
    }
    window.addEventListener('keydown', down)
    return () => { stop(); window.removeEventListener('keydown', down) }
  }, [move, tick, scanned])
  return null
}
