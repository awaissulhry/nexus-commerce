import { useLayoutEffect, type RefObject } from 'react'
import type { ChatLayout } from './width'

/** The room of the open panel in the page around it: for the panel (view/ChatPanel.tsx), and for its place while its program comes (office: PanelComes.tsx). */
export function usePanelRoom(panel: RefObject<HTMLElement | null>, layout: ChatLayout): void {
  // Over the page and on a phone: from under the top bar (measured as RecordFrame measures its dock) to the bottom edge — owr-s1-10
  // (item 2): on a phone the open chat covers the bottom bar, its composer at the screen's bottom (chat-panel.css).
  useLayoutEffect(() => {
    const element = panel.current
    if (!element || layout === 'beside' || layout === 'big') return
    const measure = () => {
      const bar = document.querySelector<HTMLElement>('header[role="banner"]')
      element.style.setProperty('--fw-cp-top', `${Math.round(bar?.getBoundingClientRect().bottom ?? 0)}px`)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [layout])

  // Beside: the office's body draws the page and the panel side by side (chat-panel.css). A mark, not `:has()`: see lib/door-mark.
  useLayoutEffect(() => {
    const body = panel.current?.parentElement
    if (layout !== 'beside' || !body) return
    body.dataset.chat = 'beside'
    return () => {
      delete body.dataset.chat
    }
  }, [layout])
}
