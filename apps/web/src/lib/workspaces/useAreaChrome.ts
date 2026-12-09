'use client'

/**
 * The app's side of an area's subheader (moved from Bulk operations' frame, Stock UI PR 0, 2026-12-09): the DS
 * `WorkspaceSubheader` (inside the DS `AreaFrame`) stays app-free, so the area's web frame passes it these two.
 *
 *   const root = useRef<HTMLDivElement>(null)
 *   const chrome = useAreaChrome(root)        // <AreaFrame ref={root} …><WorkspaceSubheader chrome={chrome} …
 *   const navigate = useAreaNavigate()        // <WorkspaceSubheader onNavigate={navigate} …
 */
import { useEffect, useState, type MouseEvent, type RefObject } from 'react'
import type { WorkspaceNavItem, WorkspaceSubheaderProps } from '@/design-system/patterns'
import { useRouter } from './navigation'

/** The app's top bar and main sidebar around the frame (`.nds-topbar`; the `.h10-rail` of its `.app-rail-host`), found once mounted. */
export function useAreaChrome(root: RefObject<HTMLElement | null>): WorkspaceSubheaderProps['chrome'] {
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()
  useEffect(() => {
    setChrome({
      header: document.querySelector<HTMLElement>('.nds-topbar'),
      primaryNavigation: root.current?.closest('.app-rail-host')?.querySelector<HTMLElement>('.h10-rail') ?? null,
    })
  }, [])
  return chrome
}

/** A plain click stays in the app (the router keeps the /w/<business> prefix); a modified click (new tab, new window) follows the native link. */
export function useAreaNavigate(): (event: MouseEvent<HTMLAnchorElement>, destination: WorkspaceNavItem) => void {
  const router = useRouter()
  return (event, destination) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    router.push(destination.href)
  }
}
