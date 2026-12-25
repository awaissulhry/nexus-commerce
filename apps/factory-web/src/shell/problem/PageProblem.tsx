'use client'

import { FileQuestion, TriangleAlert } from 'lucide-react'
import { EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../lib/i18n/provider'

/**
 * gh-b-8 (glitch hunt 12-07, BASE B9): the app's own page for a page that threw while it was drawn (app/error.tsx) and for
 * an address that leads nowhere (app/not-found.tsx). Before, Next's built-in screens showed — English only, no way back.
 * Our words (shell `problem.*`, en + it), Try again (the error: Next's `reset`), and the start of the part of the app the
 * address belongs to (model.ts startOf).
 */
export function PageProblem({ kind, startHref, onRetry }: { kind: 'error' | 'notFound'; startHref: string; onRetry?: () => void }) {
  const t = useT('shell')
  const error = kind === 'error'
  return (
    <main id="main-content" className="fw-office-unavailable">
      <EmptyState
        icon={error ? <TriangleAlert size={28} aria-hidden /> : <FileQuestion size={28} aria-hidden />}
        title={t(error ? 'problem.errorTitle' : 'problem.notFoundTitle')}
        description={t(error ? 'problem.errorBody' : 'problem.notFoundBody')}
        action={
          <div className="fw-problem-actions">
            {error && onRetry && (
              <Button variant="primary" onClick={onRetry}>
                {t('problem.retry')}
              </Button>
            )}
            <Button variant={error && onRetry ? 'secondary' : 'primary'} onClick={() => window.location.assign(startHref)}>
              {t('problem.start')}
            </Button>
          </div>
        }
      />
    </main>
  )
}
