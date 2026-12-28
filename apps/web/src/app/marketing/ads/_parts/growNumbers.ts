/**
 * A number is never cut: each column of numbers gets what its longest number lacks, when the rows are drawn and when others come
 * into view. A column of numbers stands at the right; numbers at the left say so themselves (`data-grows`).
 */
import type { GridApi } from '@/design-system/grid'

const MOST = 420
/** How much wider a column has to be: what stands out at the left, at the right, or behind the dots. */
export const lackOf = (cell: { left: number; right: number }, words: { left: number; right: number }, behindDots: number): number => Math.max(0, Math.ceil(Math.max(Math.max(0, cell.left - words.left) + Math.max(0, words.right - cell.right), behindDots) - 0.5))
export const grown = (width: number, lack: number): number => (lack > 0 ? Math.max(width, Math.min(MOST, width + lack + 2)) : width)

/** `sized`: a column that a person made wide or narrow stays as they made it. */
export function growNumbers<T>(api: GridApi<T>, sized: ReadonlySet<string>) {
  if (api.isDestroyed()) return
  const root = document.querySelector(`[grid-id="${CSS.escape(api.getGridId())}"]`), need = new Map<string, number>(), edges = new Map<string, [number, number]>(), range = document.createRange()
  for (const cell of root?.querySelectorAll<HTMLElement>('[role="gridcell"][col-id]') ?? []) {
    const id = cell.getAttribute('col-id')!, of = cell.classList.contains('ag-right-aligned-cell') ? cell : cell.querySelector<HTMLElement>('[data-grows]')
    if (!of || sized.has(id)) continue
    const r = cell.getBoundingClientRect()
    if (!r.width) continue
    if (!edges.has(id)) { const s = getComputedStyle(cell); edges.set(id, [parseFloat(s.paddingLeft) || 0, parseFloat(s.paddingRight) || 0]) }
    const [l, e] = edges.get(id)!, words = { left: Infinity, right: -Infinity }
    let dots = 0
    const texts = document.createTreeWalker(of, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const t = texts.currentNode, p = t.parentElement
      if (!t.nodeValue?.trim() || !p) continue
      range.selectNodeContents(t); const w = range.getBoundingClientRect()
      // Words for a screen reader stand in a box of one pixel.
      if (p.clientWidth === 1 || !w.width) continue
      words.left = Math.min(words.left, w.left); words.right = Math.max(words.right, w.right)
      for (let x: HTMLElement | null = p; x && x !== cell; x = x.parentElement) dots = Math.max(dots, x.scrollWidth - x.clientWidth > 1 && getComputedStyle(x).display !== 'inline' ? x.scrollWidth - x.clientWidth : 0)
    }
    const lack = words.right < words.left ? 0 : lackOf({ left: r.left + l, right: r.right - e }, words, dots)
    if (lack > 0) need.set(id, Math.max(need.get(id) ?? 0, lack))
  }
  const wider = [...need].flatMap(([key, lack]) => { const now = api.getColumn(key)?.getActualWidth(), to = now ? grown(now, lack) : 0; return now && to > now ? [{ key, newWidth: to }] : [] })
  if (wider.length) api.setColumnWidths(wider, true)
}
