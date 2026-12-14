'use client'

/**
 * GDS — bind single-key shortcuts to ONE grid (gap G8, the approvals grid, 2026-10-05).
 *
 *   const hostRef = useRef<HTMLDivElement>(null)
 *   const hints = useGridShortcuts(hostRef, [
 *     { key: 'a', label: 'Approve', run: () => approve(focusedRow()) },
 *     { key: 'r', label: 'Reject', run: () => reject(focusedRow()) },
 *     { key: 'Enter', label: 'Open', run: () => open(focusedRow()) },
 *   ])
 *   <div ref={hostRef}><GridCard …><NexusGrid suppressCellFocus={false} … /></GridCard></div>
 *
 * The keys work only while focus is inside `container`, and never while someone is typing, editing a cell, or in a
 * menu or a modal — the rules and their tests are in `gridShortcuts.ts`. Ctrl / ⌘ / Alt combinations are never taken.
 * A key that runs is `preventDefault`ed. The return value is the hint list the page shows (with `Kbd`).
 *
 * The grid must let a cell take focus (`suppressCellFocus={false}`) for a "focused row" to exist; which row a verb
 * acts on is the page's (`api.getFocusedCell()`), not this hook's.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react'

import { gridShortcutHints, matchGridShortcut, type GridShortcut, type GridShortcutHint } from './gridShortcuts'

export interface UseGridShortcutsOptions {
  /** Off while false (a drawer that owns the keys, a busy save). Default true. */
  enabled?: boolean
  /**
   * The keys also work from the page, not only from inside `container` (a page whose key hint lists "1–4 Tabs", "/",
   * "j"): while nothing has the focus (the body, after a click on the page's text) or the page's main landmark has it.
   * When several grids on a page ask for it, the one mounted last takes the page's keys. Default false.
   */
  fromPage?: boolean
}

/** A modal that is open and does NOT contain the grid owns the keyboard, wherever focus is. */
export function modalOutside(container: HTMLElement): boolean {
  if (typeof document === 'undefined') return false
  for (const modal of document.querySelectorAll('[aria-modal="true"], dialog[open]')) {
    if (!modal.contains(container)) return true
  }
  return false
}

/** Focus that belongs to no control: the body, the document, or the page's main landmark itself. */
export function focusOnPage(target: unknown): boolean {
  if (typeof document === 'undefined') return false
  if (target == null || target === document.body || target === document.documentElement || target === document) return true
  const el = target as Element
  return typeof el.matches === 'function' && el.matches('main, #main-content, [role="main"]')
}

/** The grids that take the page's keys (`fromPage`), in mount order: the last one connected takes them. */
const pageOwners: HTMLElement[] = []
const pageOwner = (): HTMLElement | null => {
  for (let i = pageOwners.length - 1; i >= 0; i -= 1) if (pageOwners[i].isConnected) return pageOwners[i]
  return null
}

/**
 * Where a lost focus goes: the grid's first column head (AG Grid takes a head's DOM focus as its own, so the ring shows
 * and the page's j / k start from the first row), else null.
 */
function firstHead(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('.ag-header-cell[col-id]:not([col-id="ag-Grid-SelectionColumn"])')
    ?? container.querySelector<HTMLElement>('.ag-header-cell[col-id]')
}

/**
 * A key whose verb re-draws what had the focus (a tab key swaps the grid) must not leave the focus on the body
 * (WCAG 2.4.3; the next key would do nothing). For a short while after the key, whenever the focus falls to the page
 * it goes to the grid's first column head once one is drawn, else to the container itself (focusable for this,
 * `tabindex=-1`). A focus the person or the page moved meanwhile (a click, a search, the page's own first row) is left alone.
 */
function keepFocus(container: HTMLElement) {
  if (typeof window === 'undefined') return
  const started = Date.now()
  // The focus this put on the container while no grid was drawn: moved on to the head once one is.
  let parked = false
  const tick = () => {
    if (!container.isConnected) return
    const active = document.activeElement
    if (!focusOnPage(active) && !container.contains(active)) return
    if (focusOnPage(active) || (parked && active === container)) {
      const head = firstHead(container)
      if (head) { head.focus({ preventScroll: true }); parked = false }
      else if (focusOnPage(active)) {
        if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1')
        container.focus({ preventScroll: true })
        parked = document.activeElement === container
      }
    }
    // The grid may draw again (its rows answer late): keep watching for a while.
    if (Date.now() - started < 2500) window.setTimeout(tick, 60)
  }
  window.setTimeout(tick, 0)
}

export function useGridShortcuts(
  container: RefObject<HTMLElement | null>,
  shortcuts: readonly GridShortcut[],
  options: UseGridShortcutsOptions = {},
): GridShortcutHint[] {
  const enabled = options.enabled ?? true
  const fromPage = options.fromPage ?? false
  // The latest list without re-binding the listener on every render (pages pass inline arrays).
  const latest = useRef(shortcuts)
  latest.current = shortcuts

  useEffect(() => {
    const el = container.current
    if (!el || !enabled) return
    const run = (event: KeyboardEvent, hit: GridShortcut) => {
      event.preventDefault()
      const hadFocus = el.contains(document.activeElement) || focusOnPage(document.activeElement)
      hit.run(event)
      if (hadFocus) keepFocus(el)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const hit = matchGridShortcut(event, el, latest.current, { modalOpen: modalOutside(el) })
      if (hit) run(event, hit)
    }
    el.addEventListener('keydown', onKeyDown)
    // From the page: the key reaches the document with no control focused; it is matched as if the grid had it.
    const onPageKeyDown = (event: KeyboardEvent) => {
      if (!focusOnPage(event.target) || pageOwner() !== el) return
      const asGrid = { ...pickKeyEvent(event), target: el }
      const hit = matchGridShortcut(asGrid, el, latest.current, { modalOpen: modalOutside(el) })
      if (hit) run(event, hit)
    }
    if (fromPage) {
      pageOwners.push(el)
      document.addEventListener('keydown', onPageKeyDown)
    }
    return () => {
      el.removeEventListener('keydown', onKeyDown)
      if (fromPage) {
        document.removeEventListener('keydown', onPageKeyDown)
        const at = pageOwners.lastIndexOf(el)
        if (at >= 0) pageOwners.splice(at, 1)
      }
    }
  }, [container, enabled, fromPage])

  const signature = shortcuts.map((s) => `${s.key}\u0000${s.label}\u0000${String(s.disabled ?? '')}`).join('\u0001')
  // The hint list keeps its identity until a key, a label or a held state changes.
  return useMemo(() => gridShortcutHints(latest.current), [signature])
}

/** The fields of a keydown the filter reads (a KeyboardEvent's own are getters on its prototype: no spread). */
function pickKeyEvent(e: KeyboardEvent) {
  return { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, isComposing: e.isComposing, defaultPrevented: e.defaultPrevented }
}
