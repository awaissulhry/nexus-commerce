'use client'

/** What happened, and who did it: newest first. */
import type { ReturnEvent, ReturnWindow } from '@nexus/shared/returns'
import { Card, EmptyState, Timeline } from '@/design-system/components'
import { useQuestion } from '../_asks/ask'
import { deskOf, read } from '../_lib/api'
import { moment } from '../_lib/words'
import { Reading } from '../_parts/parts'

export function HistoryPart({ data }: { data: ReturnWindow }) {
  const { row, readAt } = data
  const { data: history, error, again } = useQuestion<{ events: ReturnEvent[] }>(`${row.id}|${readAt}`, () => read(deskOf(row.id, '/history')))
  const now = new Date()
  if (!history) return <Reading error={error} again={again} />
  return (
    <Card header="What happened, and who did it" headingLevel={3}>
      {history.events.length === 0 ? <EmptyState title="Nothing yet" /> : <Timeline label="What happened" steps={history.events.map((one) => ({ key: one.id, label: one.words, tone: one.tone, when: moment(one.at, now), detail: [one.who && `By ${one.who}`, one.sub].filter(Boolean).join(' · ') || undefined }))} />}
    </Card>
  )
}
