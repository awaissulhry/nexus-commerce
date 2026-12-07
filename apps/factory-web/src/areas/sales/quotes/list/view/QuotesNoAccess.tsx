'use client'

import { Card, EmptyState } from '@nexus/ui/components'
import { useT } from '../../../../../lib/i18n/provider'

/**
 * gh-s1-quotes-held (glitch hunt 12-07, BASE sweep P3; the shape of owr-a-gh10): Sales › Quotes for a role without quotes.view (the
 * Planner) — said at once, and the page reads NOTHING (before: the list, its tiles and the customer search, each answered 403, behind
 * "Couldn't load quotes" with a Try again that could never work).
 */
export function QuotesNoAccess() {
  const t = useT('sales')
  return (
    <Card padded>
      <EmptyState title={t('list.noAccess')} description={t('record.state.forbidden.body')} />
    </Card>
  )
}
