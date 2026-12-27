'use client'

/** "Set rate": the VAT rate of a country, or of a place with its own rules, from a day on. It counts in Insights; prices and invoices keep the rate of the market. */
import { useState } from 'react'
import { Banner, DateField, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { typedAmount } from '@/lib/typed-money'
import { send, tabPath } from '../_lib/api'
import { dayWords, plural, ratePct } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

export interface RateFor { country: string; area: string | null; name: string; orders: number; usual: number | null; rates?: { counts: number; market: number } | null; /** The rate that a person set and that counts now: change it, or take it away. */ set?: { percent: number; fromDay: string } }

export function RateWindow({ of, firstDay, onClose, onChanged }: { of: RateFor; firstDay: string; onClose: () => void; onChanged: () => void }) {
  const offer = useOffer()
  const [typed, setTyped] = useState(of.set ? String(of.set.percent) : of.usual === null ? '' : String(of.usual))
  const [fromDay, setFromDay] = useState(of.set?.fromDay ?? `${firstDay.slice(0, 4)}-01-01`)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const percent = typedAmount(typed.replace('%', ''))
  const wrong = percent === null ? 'Type a rate first' : percent === undefined || percent > 40 ? 'Write a rate from 0 to 40, like 22 or 5,5.' : percent > 0 && percent < 1 ? 'This is less than 1 %. For 22 % write 22.' : !fromDay ? 'Choose the first day' : null
  const same = !!of.set && percent === of.set.percent && fromDay === of.set.fromDay
  const put = (rate: number, day: string) => send<{ before: number | null }>('PUT', tabPath('/tax/rate'), { country: of.country, area: of.area ?? '', percent: rate, fromDay: day })
  const drop = (day: string) => send('DELETE', tabPath('/tax/rate', { country: of.country, area: of.area ?? '', fromDay: day }))
  const save = async () => {
    if (wrong || same) return
    setBusy(true)
    const answer = await put(percent as number, fromDay)
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    const { before } = answer.data
    onChanged(); onClose()
    // Undo gives back what stood for that day: another rate, or none.
    offer(`Rate saved: ${of.name} ${ratePct(percent as number)}.`, async () => { const back = before === null ? await drop(fromDay) : await put(before, fromDay); onChanged(); return back.error })
  }
  const takeAway = async () => {
    const { percent: was, fromDay: day } = of.set!
    setBusy(true)
    const answer = await drop(day)
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    onChanged(); onClose()
    offer(`Rate taken away: ${of.name}.`, async () => { const back = await put(was, day); onChanged(); return back.error })
  }
  return (
    <Modal open onClose={onClose} size="sm" sheet title={`VAT rate: ${of.name}`} subtitle={plural(of.orders, 'order')}
      footer={<>{of.set && <Button variant="quiet" heldReason={busy ? 'Saving…' : null} onClick={() => void takeAway()}>Take away</Button>}<Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : wrong ?? (same ? 'Nothing is changed yet' : null)} onClick={() => void save()}><SteadyWords now={busy ? 'Saving…' : 'Save rate'} all={['Save rate', 'Saving…']} /></Button></>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title={problem} />}
        {of.rates && <Banner tone="info" title={`${ratePct(of.rates.counts)} counts here, ${ratePct(of.rates.market)} on prices and invoices`}>The first one was set on this page. The second one stands at the market.</Banner>}
        <Field label="Rate, in percent" hint={of.usual === null ? undefined : `The usual rate there is ${ratePct(of.usual)}.`} error={typed && wrong && percent !== null ? wrong : undefined}><Input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !wrong && !busy) void save() }} inputMode="decimal" suffix="%" className={s.short} data-autofocus /></Field>
        <Field label="From this day on" hint={of.set && fromDay !== of.set.fromDay ? `The ${ratePct(of.set.percent)} from ${dayWords(of.set.fromDay)} ${of.set.fromDay.slice(0, 4)} on stays until this day.` : 'Orders before this day keep the rate they had.'}><DateField value={fromDay} onChange={setFromDay} /></Field>
        <p className={f.small}>It changes the numbers of Insights. Prices and invoices keep the rate of the market. Ask your accountant when you are not sure.</p>
      </div>
    </Modal>
  )
}
