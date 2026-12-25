import { useLayoutEffect, useState, type RefObject } from 'react'

/** A sheet of paper on the screen, 210 mm wide in the 96 dots per inch of every browser. */
const PAPER_PX = (210 / 25.4) * 96

/**
 * How small the sheet is drawn so that it stands in this room as a WHOLE: everything on it is in millimetres and points, so a narrower sheet of the
 * same words would show other cards than the paper. Never bigger than the paper. On paper itself nothing is scaled (print-sheet.css).
 */
export const paperScaleOf = (roomPx: number): number => (roomPx > 0 ? Math.min(1, Math.floor((roomPx / PAPER_PX) * 1000) / 1000) : 1)

/** The scale for the room of this list of sheets, and at every change of it (a phone that is turned). */
export function usePaperScale(list: RefObject<HTMLElement | null>, there: boolean): number {
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    const look = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(element)
      setScale(paperScaleOf(element.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)))
    }
    look()
    const room = new ResizeObserver(look)
    room.observe(element)
    return () => room.disconnect()
  }, [list, there])
  return scale
}
