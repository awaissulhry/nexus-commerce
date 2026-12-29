import { useEffect, type RefObject } from 'react'

/** Under this width a record's head is a third of the screen. */
export const PHONE = '(max-width: 719px)'
/** The height of the one line (head-line.css). */
export const LINE_PX = 56
/** A head that is hardly higher than one line stays as it is. */
const WORTH_PX = 24

/** Whether a head of this height becomes one line at all on a phone. */
export const becomesLine = (whole: number): boolean => whole >= LINE_PX + WORTH_PX
/** It is the line as soon as the page has taken the rest of the head away: what comes after it is never covered, and nothing jumps. */
export const isLine = (scrolled: number, whole: number): boolean => scrolled > whole - LINE_PX

/**
 * On a phone the head of a record moves away with the page, and its last line stays: back, the number, the one button that is needed now, and ⋯. At the
 * top of the page the head is whole again; also while the keyboard is in it, so nothing is lost for who has no mouse and no finger (head-line.css).
 * The page keeps its height the whole time: the line leaves the room that the whole head had.
 *
 *   `scrolls`   the part that scrolls, inside `frame`
 *   `head`      the head in it
 *   `record`    what only the head of a record has: any other head stays as it is
 *   `page`      another page may bring another head
 */
export function useHeadLine(frame: RefObject<HTMLElement | null>, scrolls: string, head: string, record: string, page: string): void {
  useEffect(() => {
    const box = frame.current?.querySelector<HTMLElement>(scrolls)
    if (!box || typeof ResizeObserver === 'undefined' || typeof matchMedia !== 'function') return
    const phone = matchMedia(PHONE)
    let top: HTMLElement | null = null
    let whole = 0
    const say = (line: 'yes' | 'no' | null) => {
      if (!top) return
      if (line === null) {
        delete top.dataset.line
        top.style.removeProperty('--fw-head-gone')
      } else if (top.dataset.line !== line) {
        const was = top.dataset.line
        if (line === 'yes') top.style.setProperty('--fw-head-gone', `${whole - LINE_PX}px`)
        top.dataset.line = line
        if (was === 'yes' && line === 'no') {
          // It changed while it was a line (another state, a longer name): what one reads stays where it is.
          const now = top.getBoundingClientRect().height
          if (Math.abs(now - whole) >= 1) box.scrollTop += now - whole
          whole = now
        }
      }
    }
    const look = () => {
      if (!top) return
      if (!phone.matches || !top.querySelector(record)) return say(null)
      // Its own height is known only while it is whole.
      if (top.dataset.line !== 'yes') whole = top.getBoundingClientRect().height
      say(becomesLine(whole) ? (isLine(box.scrollTop, whole) ? 'yes' : 'no') : null)
    }
    const sizes = new ResizeObserver(look)
    // The head of a record is drawn a moment after its page, and another one may take its place.
    const find = () => {
      const now = box.querySelector<HTMLElement>(head)
      if (now !== top) {
        say(null)
        sizes.disconnect()
        top = now
        if (top) sizes.observe(top)
      }
      look()
    }
    const born = new MutationObserver(find)
    born.observe(box, { childList: true })
    find()
    box.addEventListener('scroll', look, { passive: true })
    phone.addEventListener('change', look)
    return () => {
      born.disconnect()
      sizes.disconnect()
      box.removeEventListener('scroll', look)
      phone.removeEventListener('change', look)
      say(null)
    }
  }, [frame, scrolls, head, record, page])
}
