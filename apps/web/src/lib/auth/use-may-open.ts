/** May this person open the page behind a link? No link stands on a page to a door that is closed to them. The rule of the menu. */
import { useCallback } from 'react'
import { useAuth } from './AuthProvider'
import { navPagePermission, settingsNavPermission } from './nav-permissions'

export function useMayOpen(): (href: string) => boolean {
  const { status, has } = useAuth()
  return useCallback((href) => {
    const path = href.split(/[?#]/)[0]
    const right = settingsNavPermission(path) ?? navPagePermission(path)
    return status !== 'authed' || right === null || has(right)
  }, [status, has])
}
