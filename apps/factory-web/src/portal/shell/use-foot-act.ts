'use client'

import { useLayoutEffect } from 'react'

const HEIGHT = '--fw-foot-act'

/**
 * How high the bar with the page's own act is, over the phone's menu (`--fw-foot-act` on the page's root; 0: this page has none, or the screen is
 * wide). Measured, because a reason why it waits makes it higher. What sticks to the foot of a page stands over both (shell/base.css).
 */
export function useFootAct(there: boolean): void {
  useLayoutEffect(() => {
    const { style } = document.documentElement
    const bar = there ? document.querySelector<HTMLElement>('.fw-portal .nds-pab') : null
    const measure = () => style.setProperty(HEIGHT, `${Math.round(bar?.getBoundingClientRect().height ?? 0)}px`)
    measure()
    const watch = bar && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    if (bar) watch?.observe(bar)
    return () => {
      watch?.disconnect()
      style.removeProperty(HEIGHT)
    }
  }, [there])
}
