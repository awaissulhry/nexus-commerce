'use client'

/** What changed since yesterday afternoon, folded: what Nexus did and what people did, from the Change history. */
import { useState } from 'react'
import { Card, Disclosure, Timeline } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import { plural } from '../orders/_lib/words'
import { momentWords } from '../messages/_lib/timeWords'
import { Unread, type Reading } from './Side'
import { happenedLines, type HistoryRow } from './words'
import s from './today.module.css'

export interface HistoryAnswer { rows: HistoryRow[]; total: number }
export function Happened({ read, narrow, now }: { read: Reading<HistoryAnswer>; narrow: boolean; now: Date }) {
  const [open, setOpen] = useState(false)
  const mayOpen = useMayOpen()
  if (read.noRight) return null
  const data = read.data
  return (
    <Card className={s.feed}>
      <Disclosure open={open} onToggle={(event) => setOpen(event.currentTarget.open)} summary={<><b>What happened since yesterday 17:00</b>{data && ` · ${data.total === 0 ? 'nothing changed' : plural(data.total, 'change')}`}</>}>
        {!data ? <Unread read={read} rows={3} narrow={narrow} /> : (
          <>
            <Timeline label="What happened since yesterday 17:00" steps={happenedLines(data.rows).map((row) => ({
              key: row.id, tone: 'neutral' as const, at: row.at, when: momentWords(row.at, now), detail: `${row.words} · ${row.who}`,
              label: row.href && mayOpen(row.href) ? <Button variant="link" inline wrap className={s.tap} asChild><Link href={row.href}>{row.title}</Link></Button> : row.title,
            }))} />
            {mayOpen('/settings/history') && <Button size={narrow ? 'md' : 'sm'} touch={narrow} asChild><Link href="/settings/history">{data.total > data.rows.length ? `See all ${data.total.toLocaleString('en-GB')}` : 'Open the change history'}</Link></Button>}
          </>
        )}
      </Disclosure>
    </Card>
  )
}
