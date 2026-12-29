'use client'

/**
 * The router of the Fulfillment pages. Tabs, filters, sorting and the open window live in the address; `router.replace` asks
 * the server for the whole page again on every such press (0.4–0.8 s before the tab moved, 2026-12-24), and a second press
 * inside that time was built from the old address and undid the first one.
 *
 * So a change of the query alone (`{ scroll: false }`, the page stays the same) is written with the browser's history: Next
 * hands it to `useSearchParams` at once and asks the server nothing (the orders window does the same, orders/_window/orderDoor.ts).
 * These pages read their data in the browser, from that query. Another page still goes through the router.
 */
import { useMemo } from 'react'
import { useRouter } from '@/lib/workspaces/navigation'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'

type Router = ReturnType<typeof useRouter>

/** The full address when `href` is the page that is open with another query or hash; null when it is another page. */
export function samePage(openPath: string, href: string, workspaceId: string | null): string | null {
  const full = workspaceHref(workspaceId, href)
  return full.startsWith('/') && full.split(/[?#]/)[0] === openPath ? full : null
}

export function usePageRouter(): Router {
  const router = useRouter()
  return useMemo(() => {
    const quiet = (step: 'pushState' | 'replaceState', other: Router['push']): Router['push'] => (href, options) => {
      const full = options?.scroll === false ? samePage(window.location.pathname, href, browserWorkspaceId()) : null
      if (full === null) { other(href, options); return }
      if (full !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history[step](null, '', full)
    }
    return { ...router, push: quiet('pushState', router.push), replace: quiet('replaceState', router.replace) }
  }, [router])
}
