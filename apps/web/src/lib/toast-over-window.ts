'use client'

/**
 * A small message with "Undo" must work while a window is open. The design system makes everything beside the window on top `inert`,
 * and the messages stand beside it: they show, but no press and no screen reader reaches them. This takes them out of that rule
 * while the window stands. It goes as soon as `Modal.tsx` leaves the messages out by itself.
 */
import { useEffect } from 'react'

export function useToastOverWindow(): void {
  useEffect(() => {
    const free = () => { for (const element of document.querySelectorAll<HTMLElement>('body > .nds-toasts')) if (element.inert) element.inert = false }
    const watch = new MutationObserver(free)
    free()
    for (const element of document.querySelectorAll('body > .nds-toasts')) watch.observe(element, { attributes: true, attributeFilter: ['inert'] })
    return () => watch.disconnect()
  }, [])
}
