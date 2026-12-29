import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * The bar over a list keeps its height when rows are ticked. Filters often need two lines and the bar over ticked rows one: the first
 * tick pulled the whole list up, and the next click landed on another row.
 *
 *   useSteadyBar(hostRef, ticked > 0)      hostRef = any element around the list
 *
 * It only keeps room (min-height): a bar that needs more still grows. The room is measured each time the filters are drawn, so another
 * window width or another filter counts at once.
 */
export function useSteadyBar(host: RefObject<HTMLElement | null>, ticking: boolean) {
  const height = useRef(0)
  useLayoutEffect(() => {
    const bar = host.current?.querySelector<HTMLElement>('.nds-toolbar')
    if (!bar) return
    if (ticking) { bar.style.minHeight = height.current ? `${height.current}px` : ''; return }
    bar.style.minHeight = ''
    height.current = bar.offsetHeight
  })
}
