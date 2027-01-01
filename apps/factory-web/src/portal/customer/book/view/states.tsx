'use client'

import type { ReactNode } from 'react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { BOOK_NS } from '../model'
import { FootWaits } from '../../../shell/FootWaits'

/** owr-s3-2 — the book's two read states: failed (one line, Try again; the frame stays) and reading (skeleton rows in the grid's shape). */

/** The book could not be read: one line and Try again (the frame and the menu stay). */
export function BookFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT(BOOK_NS)
  return (
    <Card padded>
      <EmptyState title={t('state2.failed')} action={<Button onClick={onRetry}>{t('state2.retry')}</Button>} />
    </Card>
  )
}

/** The page's skeleton while the book is read (the grid's own shape). */
export function BookReading({ children }: { children?: ReactNode }) {
  const t = useT(BOOK_NS)
  return (
    <div className="fw-book-reading" aria-busy="true" aria-label={t('state2.loading')}>
      <FootWaits />
      {children}
      <Skeleton height={40} />
      <Skeleton height={46} />
      <Skeleton height={46} />
      <Skeleton height={46} />
    </div>
  )
}
