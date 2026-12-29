'use client'

/**
 * Phase S3/S5 — client route guard. Renders a clean in-content 403 (keeping
 * the app chrome so the user can navigate away) when a signed-in user opens
 * a page their role doesn't permit — instead of the page shell filling with
 * "HTTP 403" errors and empty widgets. Reuses the same href→page-permission
 * map as the nav filter, so what's hidden in the nav is also blocked on
 * direct navigation. The server remains the real boundary; this is UX.
 */

import { useEffect, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { usePathname } from '@/lib/workspaces/navigation'
import { useAuth, isPublicPath } from './AuthProvider'
import { navPagePermission } from './nav-permissions'

/** Read only when a page is closed: this guard stands around every page. */
const NoRight = dynamic(() => import('@/app/_outside/NoRightInside'), { ssr: false })

/** Their own account is open to everybody: who may not open Settings gets the same page without a business around it. */
function OwnAccount() {
  useEffect(() => { window.location.replace(`/settings/profile${window.location.search}`) }, [])
  return null
}

export function PageGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/'
  const { status, has } = useAuth()

  // Only gate a resolved, signed-in user on a route with a known permission.
  // Anonymous (login redirect handles enforce) and public routes pass through.
  if (status === 'authed' && !isPublicPath(pathname)) {
    const required = navPagePermission(pathname)
    if (required && !has(required)) {
      if (pathname === '/settings' || pathname === '/settings/my-account') return <OwnAccount />
      return <NoRight page={pathname} />
    }
  }
  return <>{children}</>
}
