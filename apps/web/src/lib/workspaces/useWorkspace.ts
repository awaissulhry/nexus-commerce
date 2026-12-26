'use client'
import { useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { workspaceFromPath, workspaceHref } from './paths'

/** The business of this page's address (`/w/<id>/…`), the same on the server and in the browser; null outside one. */
export function useWorkspaceId(): string | null { return workspaceFromPath(usePathname() ?? '') }
/** Puts the business in front of an address that a design-system part draws itself. A page's own links use `Link`. */
export function useWorkspaceHref(): (href: string) => string {
  const id = useWorkspaceId()
  return useCallback((href: string) => workspaceHref(id, href), [id])
}
