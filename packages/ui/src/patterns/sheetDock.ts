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
  const [dock, setDock] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = band.current
    const scroller = element?.closest('main')
    if (!enabled || !element || !scroller) return
    const measure = () => setDock(Math.round(scroller.getBoundingClientRect().top + element.getBoundingClientRect().height))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(scroller)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [band, enabled])
  return dock
}

/** The sheet slot's style for a measured dock: `--nds-grid-sheet-dock: <n>px`, or nothing until it is measured. */
export function sheetDockStyle(dock: number | null): CSSProperties | undefined {
  return dock !== null ? { ['--nds-grid-sheet-dock' as string]: `${dock}px` } as CSSProperties : undefined
}
