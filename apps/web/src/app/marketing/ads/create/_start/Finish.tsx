'use client'

/** "Finish it…" for a campaign that is half made: its form is the draft of the person who began it. */
import { Button } from '@/design-system/primitives'
import type { AdsStartDetail } from '@nexus/shared/ads-makers'
import { AdsLink } from '../../_frame'
import { DRAFTS, useRead, type Drafts } from '../_makers/api'
import { CREATE } from '../_makers/MakerShell'
import { makerHref } from '../_makers/starts'

export function Finish({ of }: { of: AdsStartDetail }) {
  const read = useRead<Drafts>(DRAFTS), draft = read.data?.items.find((d) => d.startId === of.id)
  if (draft) return <Button variant="primary" asChild><AdsLink href={makerHref(CREATE, draft.maker, `?draft=${draft.id}`)}>Finish it…</AdsLink></Button>
  return <Button variant="primary" heldReason={read.state === 'reading' ? 'Looking for its form…' : read.state === 'notRead' ? 'Your drafts could not be read' : 'Its form is not kept with you. Add what is missing in the Ad Manager'}>Finish it…</Button>
}
