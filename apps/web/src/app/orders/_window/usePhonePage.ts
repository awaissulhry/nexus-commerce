/**
 * A phone reads a record window as one page (`.lead` in orderWindow.module.css): a press on a tab brings the tabs to the top, and what
 * is in it starts right below. The ref belongs on the box above the tabs. Orders and Returns.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'

export function usePhonePage(narrow: boolean, ready: boolean, tab: string): RefObject<HTMLDivElement | null> {
  const top = useRef<HTMLDivElement>(null)
  const opened = useRef(false)
  useLayoutEffect(() => {
    const lead = top.current, page = lead?.closest<HTMLElement>('.nds-modal')
    if (!narrow || !ready || !lead || !page) return
    if (!opened.current && tab === 'overview') { opened.current = true; return }
    opened.current = true
    page.scrollTop += lead.getBoundingClientRect().bottom - page.getBoundingClientRect().top
  }, [narrow, ready, tab])
  return top
}
