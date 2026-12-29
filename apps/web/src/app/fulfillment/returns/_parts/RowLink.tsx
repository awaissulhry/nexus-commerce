'use client'

/** The title of a phone card: a real address (a long press can open it in a new tab), but a plain press opens the window at once. */
import type { MouseEvent, ReactNode } from 'react'
import Link from '@/lib/workspaces/Link'
import { openReturn, RETURN_WINDOW } from '../_window/returnDoor'

export function RowLink({ href, className, children }: { href: string; className?: string; children?: ReactNode }) {
  const press = (event: MouseEvent) => {
    const id = new URL(href, 'http://local').searchParams.get(RETURN_WINDOW.key)
    if (!id || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    openReturn(id)
  }
  return <Link href={href} className={className} onClick={press}>{children}</Link>
}
