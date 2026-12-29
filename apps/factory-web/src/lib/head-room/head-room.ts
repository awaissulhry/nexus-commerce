import { useEffect, type RefObject } from 'react'
import { LINE_PX } from '../head-line/head-line'

/** Air between the head and what has the focus. */
const AIR = 8

/** Room for the head that stays at the top while the page moves under it; 0 when it moves along (a phone). */
export const headRoom = (head: { readonly sticks: boolean; readonly height: number } | null): number => (head && head.sticks && head.height > 0 ? Math.ceil(head.height) + AIR : 0)

/**
 * What gets the focus by the keyboard comes into view BELOW the head that stays: the browser is told how high that head is (`scroll-padding-top` on
 * the part that scrolls). Its height is the page's own (one line, or three on a record), so it is measured whenever it changes.
 */
export function useHeadRoom(frame: RefObject<HTMLElement | null>, scrolls: string, head: string, page: string): void {
  useEffect(() => {
    const box = frame.current?.querySelector<HTMLElement>(scrolls)
    const top = box?.querySelector<HTMLElement>(head)
    if (!box || typeof ResizeObserver === 'undefined') return
    const look = () => {
      // On a phone the head of a record becomes one line on the way down: a jump from the top of the page stops below that line too.
      const line = top?.dataset.line ? { sticks: true, height: LINE_PX } : null
      const room = headRoom(line ?? (top ? { sticks: getComputedStyle(top).position === 'sticky', height: top.getBoundingClientRect().height } : null))
      box.style.scrollPaddingTop = room > 0 ? `${room}px` : ''
      // What stands in the head itself is never covered by it (shell/base.css): the browser would bring the page up to show it.
      box.style.setProperty('--fw-head-room', `${room}px`)
      // A panel that stays beside a list is no higher than what is left under the head: its foot is seen too.
      box.style.setProperty('--fw-page-room', `${box.clientHeight - room}px`)
    }
    const watch = new ResizeObserver(look)
    if (top) watch.observe(top)
    // Under 720 px the head moves along with the page.
    watch.observe(box)
    const line = new MutationObserver(look)
    if (top) line.observe(top, { attributes: true, attributeFilter: ['data-line'] })
    return () => {
      watch.disconnect()
      line.disconnect()
      box.style.scrollPaddingTop = ''
      box.style.removeProperty('--fw-head-room')
      box.style.removeProperty('--fw-page-room')
    }
    // Another page may bring another head.
  }, [frame, scrolls, head, page])
}
