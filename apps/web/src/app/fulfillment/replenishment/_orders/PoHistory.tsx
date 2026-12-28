'use client'

/** Purchase orders › an order › Changes after sending, and History: who did what, and who may. */
import { Link2 } from 'lucide-react'
import { Banner, Card, KeyValue, SummaryTable, Timeline } from '@/design-system/components'
import { Pill } from '@/design-system/primitives'
import { amount, clock, relativeDay, shortDay, signed, SOURCE_WORDS } from '../_buying/buyingWords'
import type { OrderWindow } from '../_buying/types'
import { changeAnswer, changeWords, historyWords } from './poWindowModel'
import s from '../_buying/buying.module.css'

const when = (at: string) => `${relativeDay(at)}, ${clock(at)}`

export function ChangesTab({ w }: { w: OrderWindow }) {
  if (w.group === 'to-send') return <Banner tone="info" title="No changes yet">Nothing was sent. You can still change everything on Lines.</Banner>
  const sent = w.history.find((h) => h.key === 'sent')
  const start = w.changes.length ? w.changes[w.changes.length - 1].fromCents : w.totalCents
  return (
    <Card header="Changes after sending" description="A change goes to the supplier with a new PDF and a new link. The old link stops.">
      <SummaryTable label="Changes" stackOnPhone density="roomy" columns={['When', 'Who', 'What', 'Value', 'Supplier']} align={[undefined, undefined, undefined, 'right', 'right']} widths={['15%', '12%', undefined, '13%', '18%']}
        rows={[
          ...w.changes.map((c) => {
            const answer = changeAnswer[c.supplier.state]
            const d = c.toCents != null && c.fromCents != null ? c.toCents - c.fromCents : null
            return { id: c.id, cells: [when(c.at), c.by ?? '—', <span key="w" className={s.stackLines}>{changeWords(c, w.rows, w.currency).map((words) => <span key={words}>{words}</span>)}{c.reason && <span className={s.sub}>{c.reason}</span>}</span>, d === null ? amount(c.toCents === undefined ? undefined : null) : d === 0 ? 'the same' : signed(d, w.currency), <Pill key="a" tone={answer.tone} size="sm" dot>{answer.words}{c.supplier.at && c.supplier.state === 'yes' ? `, ${shortDay(c.supplier.at)}` : ''}</Pill>] }
          }),
          { id: 'first', cells: [sent ? when(sent.at) : '—', sent?.by ?? '—', 'First version sent', amount(start, w.currency), w.changes.length ? '' : <Pill key="b" tone={w.answer.word === 'yes' ? 'success' : w.answer.word === 'no' ? 'danger' : 'neutral'} size="sm" dot>{w.answer.word === 'yes' ? `Yes, ${shortDay(w.answer.at)}` : w.answer.word === 'other_date' ? `Yes, for ${shortDay(w.answer.date)}` : w.answer.word === 'no' ? `No, ${shortDay(w.answer.at)}` : 'No answer yet'}</Pill>] },
        ]} />
    </Card>
  )
}

export function HistoryTab({ w }: { w: OrderWindow }) {
  const approved = w.history.find((h) => h.key === 'approved')
  const steps = [
    ...(w.due.lateDays > 0 ? [{ key: 'late', label: `Should have come on ${shortDay(w.due.date)}`, tone: 'danger' as const, when: `${w.due.lateDays} days late` }] : w.group === 'on-the-way' && w.due.date ? [{ key: 'due', label: `Should come on ${shortDay(w.due.date)}`, tone: 'neutral' as const, when: 'on time so far' }] : []),
    ...[...w.history].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((h, i) => { const x = historyWords(w, h); return { key: `${h.key}-${i}`, label: x.label, tone: x.tone, when: when(h.at), detail: (h.key === 'made' && h.detail ? SOURCE_WORDS[h.detail] : h.detail) ?? undefined } }),
  ]
  return (
    <div className={s.half}>
      <Card header="History"><Timeline label={`History of ${w.number}`} steps={steps} /></Card>
      <Card header="Who may see and do this"><KeyValue labelCase="sentence" items={[
        { label: 'Made by', value: w.made.by ?? 'Not known' }, { label: 'Approved by', value: approved ? approved.by ?? 'Not known' : 'Nobody yet' },
        { label: 'Limit without a second yes', value: w.yes.reason === 'ALWAYS' ? 'Every order needs a second yes' : w.yes.limitCents === null ? 'No limit is set' : amount(w.yes.limitCents, 'EUR', 'auto'), hint: 'Settings › Company' },
        { label: 'Supplier link', value: w.link ? <span className={s.row}><Link2 size={13} aria-hidden /> Good until {shortDay(w.link.until)}</span> : w.group === 'to-send' ? 'Starts when you send' : 'No link is open now' },
      ]} /></Card>
    </div>
  )
}
