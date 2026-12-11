'use client'

/**
 * The sheet's dock under a pinned band (moved from Bulk operations' frame, Stock UI PR 0, 2026-12-09; Owner D16).
 *
 * A page whose band stays pinned at the top of the app's scroll container (`main`) docks its DS sheet right under it:
 * `useSheetDock` measures the band's bottom from the top of the viewport, and `sheetDockStyle` stamps it as the DS's
 * `--nds-grid-sheet-dock` on the sheet's slot (read by `.nds-grid-sheet` in `grid/theme/grid.css`), so the sheet is exactly
 * the viewport below the band. `AreaFrame kind="sheet"` uses both.
 */
import { useLayoutEffect, useState, type CSSProperties } from 'react'

/**
 * The pinned band's bottom, from the top of the viewport: the top of the app's scroll container (under the top bar) plus
 * the band's height. Measured again whenever the band, the scroll container or the window changes size. `null` until
 * measured (the DS sheet then keeps its own height).
 */
export function useSheetDock(band: { current: HTMLElement | null }, enabled: boolean): number | null {
  return useMeasured(band, enabled, (element, scroller) => Math.round(scroller.getBoundingClientRect().top + element.getBoundingClientRect().height))
}

/**
 * The room the viewport keeps BELOW the app's scroll container (Outbound v2 sweep, 2026-12-11): the shell gives up a bottom
 * strip for the floating Ask AI button (R11, `#main-content` ends 72 px above the viewport), so "the viewport below the
 * band" ends there, not at the window's edge. `0` when `main` reaches the bottom; `null` until measured.
 */
export function useSheetDockEnd(band: { current: HTMLElement | null }, enabled: boolean): number | null {
  return useMeasured(band, enabled, (_element, scroller) => Math.max(0, Math.round(window.innerHeight - scroller.getBoundingClientRect().bottom)))
}

function useMeasured(band: { current: HTMLElement | null }, enabled: boolean, read: (element: HTMLElement, scroller: HTMLElement) => number): number | null {
  const [value, setValue] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = band.current
    const scroller = element?.closest('main')
    if (!enabled || !element || !scroller) return
    const measure = () => setValue(read(element, scroller))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(scroller)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
    // `read` is one of the two pure readers above, fixed per hook: not a dependency.
  }, [band, enabled])
  return value
}

/**
 * The sheet slot's style for a measured dock: `--nds-grid-sheet-dock: <n>px`, or nothing until it is measured. With the
 * measured `end` (`useSheetDockEnd`) also `--nds-grid-sheet-dock-end: <n>px`, read by a docked `GridCard`.
 */
export function sheetDockStyle(dock: number | null, end: number | null = null): CSSProperties | undefined {
  if (dock === null) return undefined
  return { ['--nds-grid-sheet-dock' as string]: `${dock}px`, ...(end !== null ? { ['--nds-grid-sheet-dock-end' as string]: `${end}px` } : {}) } as CSSProperties
}
