'use client'

/**
 * A cell whose words are cut shows them whole (glitch hunt 2026-12-07, gh-b-19 VS2; the rules: `cutCells.ts`).
 *
 *  - Under the pointer: the cell carries a `title` with the cut words while the pointer is on it — the engine's answer
 *    for a header cut short (grid audit A11, NexusGrid), read at hover time so a resize or a refresh never leaves a
 *    stale one behind.
 *  - On keyboard focus (a cell the arrows moved to, never one a click focused): the DS tooltip's bubble
 *    (`.nds-tooltip--portal`, primitives.css) over the cell, until the focus or a key moves on. Esc closes it.
 *
 * Never a second tooltip: a column with its own (`tooltipField` / `tooltipValueGetter` / `tooltipComponent`, AG's), a
 * cell that already carries a `title` or a DS tooltip, and the controls inside a cell (buttons, fields, checkboxes) are
 * left alone (`renderers/cellTooltip.ts`: one tooltip per cell).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { GridApi } from 'ag-grid-community'
import { cutsWords, cutText, hasOwnTooltip, tipPlace, type TipPlace } from '../cutCells'

/** Marks a `title` this hook wrote, so it only ever removes its own. */
const OWN_TITLE = 'data-nds-cut-title'
const CONTROL = 'button, input, select, textarea, [role="button"], [role="checkbox"], [role="switch"], [contenteditable="true"]'
const HAS_TIP = '[title], .nds-tooltip, [role="tooltip"]'

/** The text of each box in the cell that cut its words, outermost first (a box inside a cut box is part of it). */
function cutParts(cell: HTMLElement): string[] {
  const parts: string[] = []
  const walk = (el: HTMLElement) => {
    if (el !== cell && el.matches(CONTROL)) return
    const style = getComputedStyle(el)
    if (cutsWords({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, overflowX: style.overflowX, overflowY: style.overflowY })) {
      parts.push(el.innerText ?? el.textContent ?? '')
      return
    }
    for (const child of Array.from(el.children)) if (child instanceof HTMLElement) walk(child)
  }
  walk(cell)
  return parts
}

/** The cut words of a cell, or '' when nothing is cut or the cell already has a tooltip of its own. */
function cutWordsOf<T>(cell: HTMLElement, api: GridApi<T> | null): string {
  const colId = cell.getAttribute('col-id')
  const col = colId && api && !api.isDestroyed() ? api.getColumn(colId)?.getColDef() : undefined
  if (hasOwnTooltip(col)) return ''
  const own = cell.hasAttribute(OWN_TITLE)
  if ((!own && cell.matches(HAS_TIP)) || cell.querySelector(HAS_TIP)) return ''
  return cutText(cutParts(cell))
}

interface Tip { text: string; anchor: HTMLElement }

export function useCutCells<T>(wrapRef: RefObject<HTMLElement | null>, apiRef: RefObject<GridApi<T> | null>): ReactNode {
  const [tip, setTip] = useState<Tip | null>(null)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    let hovered: HTMLElement | null = null
    let pointer = false
    const clearTitle = (cell: HTMLElement | null) => {
      if (cell?.hasAttribute(OWN_TITLE)) {
        cell.removeAttribute('title')
        cell.removeAttribute(OWN_TITLE)
      }
    }
    const cellOf = (target: EventTarget | null): HTMLElement | null => {
      const el = target instanceof Element ? target.closest<HTMLElement>('.ag-cell') : null
      return el && wrap.contains(el) ? el : null
    }
    const onOver = (event: PointerEvent) => {
      const cell = cellOf(event.target)
      if (cell === hovered) return
      clearTitle(hovered)
      hovered = cell
      if (!cell) return
      const words = cutWordsOf(cell, apiRef.current)
      if (words) {
        cell.setAttribute('title', words)
        cell.setAttribute(OWN_TITLE, '')
      }
    }
    const onOut = (event: PointerEvent) => {
      if (!hovered || (event.relatedTarget instanceof Node && hovered.contains(event.relatedTarget))) return
      clearTitle(hovered)
      hovered = null
    }
    const onFocus = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      // Only the cell itself: a field or a button inside it (an editor, a link) speaks for itself.
      if (!target || pointer || !target.matches('.ag-cell') || !target.matches(':focus-visible')) { setTip(null); return }
      const words = cutWordsOf(target, apiRef.current)
      setTip(words ? { text: words, anchor: target } : null)
    }
    const onBlur = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !wrap.contains(event.relatedTarget)) setTip(null)
    }
    const onPointer = () => { pointer = true; setTip(null) }
    // A key moves on: the bubble goes, and the cell the key focuses (if any) shows its own.
    const onKey = () => { pointer = false; setTip(null) }
    wrap.addEventListener('pointerover', onOver)
    wrap.addEventListener('pointerout', onOut)
    wrap.addEventListener('focusin', onFocus)
    wrap.addEventListener('focusout', onBlur)
    wrap.addEventListener('pointerdown', onPointer, true)
    wrap.addEventListener('keydown', onKey, true)
    return () => {
      clearTitle(hovered)
      wrap.removeEventListener('pointerover', onOver)
      wrap.removeEventListener('pointerout', onOut)
      wrap.removeEventListener('focusin', onFocus)
      wrap.removeEventListener('focusout', onBlur)
      wrap.removeEventListener('pointerdown', onPointer, true)
      wrap.removeEventListener('keydown', onKey, true)
    }
  }, [wrapRef, apiRef])
  return tip ? <CutTip tip={tip} onGone={() => setTip(null)} /> : null
}

/**
 * The hook in a component of its own, so the bubble's state changes re-render this layer only, never the grid around it
 * (NexusGrid draws `<CutCells />` beside its wrapper).
 */
export function CutCells<T>({ wrapRef, apiRef }: { wrapRef: RefObject<HTMLElement | null>; apiRef: RefObject<GridApi<T> | null> }) {
  return <>{useCutCells(wrapRef, apiRef)}</>
}

/** The DS tooltip's bubble (`.nds-tooltip--portal`) over a focused cell; it follows the cell while anything scrolls. */
function CutTip({ tip, onGone }: { tip: Tip; onGone: () => void }) {
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const [place, setPlace] = useState<TipPlace | null>(null)
  const gone = useRef(onGone)
  gone.current = onGone
  useLayoutEffect(() => {
    const measure = () => {
      const bubble = ref.current
      if (!tip.anchor.isConnected) { gone.current(); return }
      if (!bubble) return
      const box = bubble.getBoundingClientRect()
      setPlace(tipPlace(tip.anchor.getBoundingClientRect(), { width: box.width, height: box.height }, { width: document.documentElement.clientWidth, height: window.innerHeight }))
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [tip])
  useEffect(() => {
    // Esc closes the bubble and leaves the key to everyone else (a dialog around the grid stays open on the next one).
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') gone.current() }
    document.addEventListener('keydown', esc, true)
    return () => document.removeEventListener('keydown', esc, true)
  }, [])
  if (typeof document === 'undefined') return null
  return createPortal(
    <span
      className="nds-tooltip nds-tooltip--portal nds-ag-cut-tip"
      data-placement={place?.below ? 'bottom' : 'top'}
      style={{ left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden', '--nds-tooltip-arrow-x': `${place?.arrow ?? 0}px` } as CSSProperties}
    >
      <span ref={ref} id={id} className="tip" role="tooltip">{tip.text}</span>
    </span>,
    document.body,
  )
}
