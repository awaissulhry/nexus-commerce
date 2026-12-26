'use client'

/**
 * Keeps the marks of `cellMarks.ts` true on every cell of a grid, whatever draws it: a page's own renderer, a cell that
 * reads its value late, an editor that opens and closes, a row AG makes while scrolling.
 *
 * A `MutationObserver`, because that is the only place that sees all of those. It runs after the change and BEFORE the
 * browser paints, so nobody ever sees a cell without its marks, and it looks only at the cells that changed. Elements
 * that come and go are the whole input: words that change inside an element change no mark, and the DS `Tooltip` draws an
 * element of its own.
 */
import { useLayoutEffect, type RefObject } from 'react'
import { HEADER, LOADING, MARKED, SKELETON, STICKY, TICKS, TICK_COLUMNS, markContent, putMark } from '../cellMarks'

function markBox(box: Element): void {
  if (box.matches(LOADING)) {
    putMark(box, SKELETON, box.querySelector('.nds-grid-skel') !== null)
    for (const child of Array.from(box.children)) putMark(child, SKELETON, Array.from(child.children).some((el) => el.classList.contains('nds-grid-skel')))
    return
  }
  if (box.matches(HEADER)) {
    for (const wrapper of Array.from(box.children)) {
      if (wrapper.classList.contains('ag-header-cell-comp-wrapper')) for (const root of Array.from(wrapper.children)) putMark(root, STICKY, root.querySelector('.nds-grid-group-sticky') !== null)
    }
    return
  }
  markContent(box)
}

/** The column of tick boxes the header shows, on the wrapper: the row under an open row starts after it (`.nds-grid-noterow`). */
function markTicks(wrap: HTMLElement): void {
  const ticks = TICK_COLUMNS.find((id) => wrap.querySelector(`.ag-header-cell[col-id='${id}']`)) ?? null
  if (ticks === wrap.getAttribute(TICKS)) return
  if (ticks) wrap.setAttribute(TICKS, ticks)
  else wrap.removeAttribute(TICKS)
}

export function useCellMarks(wrapRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || typeof MutationObserver === 'undefined') return
    const look = (records: MutationRecord[]) => {
      const boxes = new Set<Element>()
      let header = false
      for (const { target, addedNodes } of records) {
        // Taken out again before we looked: AG's auto-size measures copies of the cells.
        if (!(target instanceof Element) || !target.isConnected) continue
        const box = target.closest(MARKED)
        if (box) { boxes.add(box); continue }
        if (!header && target.closest('.ag-header')) header = true
        for (const node of Array.from(addedNodes)) {
          if (!(node instanceof Element) || !node.isConnected) continue
          if (node.matches(MARKED)) boxes.add(node)
          else for (const inner of Array.from(node.querySelectorAll(MARKED))) boxes.add(inner)
        }
      }
      for (const box of boxes) {
        if (box.matches('.ag-header-cell')) header = true
        markBox(box)
      }
      if (header) markTicks(wrap)
    }
    const observer = new MutationObserver(look)
    observer.observe(wrap, { childList: true, subtree: true })
    for (const box of Array.from(wrap.querySelectorAll(MARKED))) markBox(box)
    markTicks(wrap)
    return () => observer.disconnect()
  }, [wrapRef])
}
