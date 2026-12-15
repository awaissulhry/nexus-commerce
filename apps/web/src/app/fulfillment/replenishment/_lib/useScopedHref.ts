'use client'

/** An address inside this business (`/w/<id>/…`) for the design system's own links: `RowVerb.href` in `actionsColumn`. */
import { useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'

export function useScopedHref(): (href: string) => string {
  const id = workspaceFromPath(usePathname() ?? '/')
  return useCallback((href: string) => workspaceHref(id, href), [id])
}
