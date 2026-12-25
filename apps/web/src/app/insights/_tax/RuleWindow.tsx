'use client'

/**
 * "New invoices and takings count shipping and discounts": the look, then one press. What counts today and from now on, one real
 * order with both sums, and from when. The same window turns it off again. A paper with a number never changes.
 */
import { useState } from 'react'
import { Banner, KeyValue, Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { RuleLook } from '../_lib/answers'
import { send, tabPath } from '../_lib/api'
import { ruleRows } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { dayWords, euros, px, rangeWords, roomFor } from '../_lib/words'
import { useInsights, useOffer } from '../_shell/InsightsShell'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

const GOODS = 'The goods at their full price. Shipping and discounts are not on it.'
const PAID = 'What the buyer paid, with shipping and less discounts.'
const longDay = (day: string) => rangeWords(day, day, { long: true, year: true })

export function RuleWindow({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { tick } = useInsights()
  const offer = useOffer()
  const read = useAnswer<RuleLook>(tabPath('/tax/paper-rule'), tick)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const a = read.data
  const press = async () => {
    if (!a) return
    setBusy(true)
    const answer = await send<{ on: boolean }>('PUT', tabPath('/tax/paper-rule'), { on: !a.on, nextDay: a.nextDay })
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); read.again(); return }
    onChanged(); onClose()
    offer(answer.data.on ? `New invoices count shipping and discounts from now on. Takings from ${dayWords(a.nextDay)} on.` : `New invoices say the goods only from now on. Takings from ${dayWords(a.nextDay)} on.`)
  }
  const held = !a ? 'Reading…' : !a.canChange ? 'You need the right to change the settings of the business. Ask an owner.' : busy ? 'One moment…' : null
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" sheet title={a?.on ? 'Count the goods only again?' : 'Count shipping and discounts?'} subtitle="For new invoices, credit notes and takings"
      footer={<><Button data-autofocus onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void press()}><SteadyWords now={busy ? 'One moment…' : a?.on ? 'Turn off' : 'Turn on'} all={['Turn off', 'Turn on', 'One moment…']} /></Button></>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title="Nothing was changed">{problem}</Banner>}
        {!a && (read.error ? <Banner tone="danger" title="This could not be read">{read.error}</Banner> : <p className={`${s.note} ${s.readingLong}`} role="status">Reading…</p>)}
        {a && (
          <>
            <KeyValue columns={1} labelCase="sentence" items={[{ label: 'Today a paper says', value: a.on ? PAID : GOODS }, { label: 'From now on it says', value: a.on ? GOODS : PAID }]} />
            {a.example
              ? <div>
                  <p className={f.small}>One of your orders: {a.example.channel} {a.example.number}, {longDay(a.example.day)}. With VAT.</p>
                  <SummaryTable label="One order, both ways" columns={['On the paper', 'Today', 'From now on']} align={['left', 'right', 'right']} widths={[undefined, px(roomFor([euros(a.example.goods), euros(a.example.paid)], 104)), px(roomFor([euros(a.example.goods), euros(a.example.paid)], 112))]}
                    rows={ruleRows(a.example, a.on).map((r) => ({ id: r.id, ...(r.id === 'all' ? { tone: 'total' as const } : {}), cells: [r.name, ...[r.today, r.then].map((v, i) => (v === null ? <span key={i} className={f.quiet}>not on it</span> : <span key={i} className={f.num}>{euros(v)}</span>))] }))} />
                </div>
              : <p className={s.note}>None of your last orders has shipping or a discount. For goods of €100.00 with €8.90 shipping, the two sums are €100.00 and €108.90.</p>}
            <KeyValue columns={1} labelCase="sentence" items={[{ label: 'Invoices and credit notes', value: 'From your press on' }, { label: 'Takings', value: `From ${longDay(a.nextDay)} on, so no day is counted in two ways` }, { label: 'Papers with a number', value: a.on ? 'They do not change. The days until then keep their sums too' : 'They do not change' }]} />
            {!a.on && <Banner tone="info" title="Ask your accountant first">Nexus does not know if your accountant agrees. You can turn it off again, but a paper with a number stays as it is.</Banner>}
          </>
        )}
      </div>
    </Modal>
  )
}
