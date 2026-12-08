'use client'

import { EmptyState } from '@nexus/ui/components'
import { useT } from '../lib/i18n/provider'
import { WithMessages } from '../record-panels/i18n'

/**
 * gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS9): a list the person may not see. It was drawn as a LOAD error — "Couldn't
 * load this list" with a "Try again" that cannot help, the list's search, Columns and Export still on — while nothing failed: the
 * role does not show it. Now ONE plain state: "You cannot see this list" and the reason in words (the refusal's own, else the
 * frame's), never Try again. Drawn where a list's state goes (the frame's `state`, a card's body); the frame around it then draws no
 * toolbar, count, views, Export or keys (list-frame.css `.fw-list-refused`). The page's own actions stay held by their rights.
 */
export function ListRefused({ body }: { body?: string | null }) {
  return (
    <WithMessages namespaces={['lists']}>
      <Refused body={body ?? null} />
    </WithMessages>
  )
}

function Refused({ body }: { body: string | null }) {
  const t = useT('lists')
  return (
    <div className="fw-list-refused">
      <EmptyState title={t('refused.title')} description={body ?? t('refused.body')} />
    </div>
  )
}
