'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import './empty.css'

/** The press that fills a page: a place, or an act of the page itself. */
export type FillPress = { readonly words: ReactNode } & ({ readonly href: string } | { readonly onPress: () => void })

/**
 * A page with nothing on it yet: what stands here one day, in one line, and the ONE press that brings it. Who may not press it reads the
 * line alone. (A page that is empty because of its filters says that itself: NoRowsWithFilters.)
 */
export function EmptyStart({ title, line, press, also }: { readonly title: ReactNode; readonly line: ReactNode; readonly press?: FillPress | null | undefined; readonly also?: ReactNode }) {
  return (
    <EmptyState
      title={title}
      description={line}
      action={
        press || also ? (
          <span className="fw-empty-acts">
            {press ? 'href' in press ? (
              <Button size="sm" variant="primary" asChild>
                <Link href={press.href}>{press.words}</Link>
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={press.onPress}>
                {press.words}
              </Button>
            ) : null}
            {also}
          </span>
        ) : undefined
      }
    />
  )
}
