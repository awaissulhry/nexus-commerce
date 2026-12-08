'use client'

import { Card, EmptyState } from '@nexus/ui/components'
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
      <Refused title={null} body={body ?? null} page={false} />
    </WithMessages>
  )
}

/**
 * gh-b-34 (glitch hunt 2026-12-07, VS9 for the pages gh-b-23 did not reach): a whole PAGE the person's role does not show. Drawn in
 * the page's place, alone — no tiles of "—", no band with New / Export / Publish, no load error with Try again, no title with a gap:
 * "You cannot see this page" (or the page's own title) and the reason (the page's own words, else the catalogue's), in a card. A
 * refused page shows no data: the page asks nothing (its reads are held by the same rights).
 */
export function PageRefused({ title, body }: { title?: string | null; body?: string | null }) {
  return (
    <WithMessages namespaces={['lists']}>
      <Card padded>
        <Refused title={title ?? null} body={body ?? null} page />
      </Card>
    </WithMessages>
  )
}

function Refused({ title, body, page }: { title: string | null; body: string | null; page: boolean }) {
  const t = useT('lists')
  return (
    <div className="fw-list-refused">
      <EmptyState title={title ?? t(page ? 'refused.pageTitle' : 'refused.title')} description={body ?? t(page ? 'refused.pageBody' : 'refused.body')} />
    </div>
  )
}
