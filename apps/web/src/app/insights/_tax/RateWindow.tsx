'use client'

/** "Set rate": the VAT rate of a country, or of a place with its own rules, from a day on. It counts in Insights; prices and invoices keep the rate of the market. */
import { useState } from 'react'
import { Banner, DateField, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { typedAmount } from '@/lib/typed-money'
import { send, tabPath } from '../_lib/api'
import { plural, ratePct } from '../_lib/words'
import { useOffer } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

export interface RateFor { country: string; area: string | null; name: string; orders: number; usual: number | null; rates?: { counts: number; market: number } | null }

export function RateWindow({ of, firstDay, onClose, onChanged }: { of: RateFor; firstDay: string; onClose: () => void; onChanged: () => void }) {
  const offer = useOffer()
  const [typed, setTyped] = useState(of.usual === null ? '' : String(of.usual))
  const [fromDay, setFromDay] = useState(`${firstDay.slice(0, 4)}-01-01`)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const percent = typedAmount(typed.replace('%', ''))
  const wrong = percent === null ? 'Type a rate first' : percent === undefined || percent > 40 ? 'Write a rate from 0 to 40, like 22 or 5,5.' : percent > 0 && percent < 1 ? 'This is less than 1 %. For 22 % write 22.' : !fromDay ? 'Choose the first day' : null
  const save = async () => {
    if (wrong) return
    setBusy(true)
    const answer = await send('PUT', tabPath('/tax/rate'), { country: of.country, area: of.area ?? '', percent, fromDay })
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    onChanged(); onClose()
    offer(`Rate saved: ${of.name} ${ratePct(percent as number)}.`, async () => { const back = await send('DELETE', tabPath('/tax/rate', { country: of.country, area: of.area ?? '', fromDay })); onChanged(); return back.error })
  }
  return (
    <Modal open onClose={onClose} size="sm" sheet title={`VAT rate: ${of.name}`} subtitle={plural(of.orders, 'order')}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : wrong} onClick={() => void save()}>Save rate</Button></>}>
      <div className={s.form}>
        {problem && <Banner tone="danger" title={problem} />}
        {of.rates && <Banner tone="info" title={`${ratePct(of.rates.counts)} counts here, ${ratePct(of.rates.market)} on prices and invoices`}>The first one was set on this page. The second one stands at the market.</Banner>}
        <Field label="Rate, in percent" hint={of.usual === null ? undefined : `The usual rate there is ${ratePct(of.usual)}.`} error={typed && wrong && percent !== null ? wrong : undefined}><Input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !wrong && !busy) void save() }} inputMode="decimal" suffix="%" className={s.short} data-autofocus /></Field>
        <Field label="From this day on" hint="Orders before this day keep the rate they had."><DateField value={fromDay} onChange={setFromDay} /></Field>
        <p className={f.small}>It changes the numbers of Insights. Prices and invoices keep the rate of the market. Ask your accountant when you are not sure.</p>
      </div>
    </Modal>
  )
}
