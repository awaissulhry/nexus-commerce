'use client'

/** The windows of the Calendar: one date with its check list, a plan that starts later, a new date. */
import { useState } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import type { AdsCalClash, AdsCalDate, AdsCalReady } from '@nexus/shared/ads-calendar'
import { DateField, Field, Listbox, Modal } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { serverWords } from '../../_shared/serverWords'
import { LookAndSave } from '../../rules-automation/control-room/_room/LookAndSave'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import { checkWords, inDays, KIND, longDay, saysOf, spanWords } from './model'
import { NotDone } from '../../_parts/NotDone'
import { Swap } from '../../_parts/Swap'

const MARKETS = ['IT', 'DE', 'FR', 'ES', 'UK']
export function DateWindow({ d, ready, during, today, onOpen, onClose }: { d: AdsCalDate; ready: AdsCalReady | null; during: readonly AdsCalDate[]; today: string; onOpen: (d: AdsCalDate) => void; onClose: () => void }) {
  const ok = ready?.checks.filter((c) => c.ok).length ?? 0
  return (
    <DetailModal open onClose={onClose} title={d.name} subtitle={`${spanWords(d)}. ${saysOf(d)}.`} meta={<><Tag tone="info">{KIND[d.kind].one}</Tag>{d.to >= today && <Tag>{inDays(d, today)}</Tag>}{ready && <Tag tone={ok === ready.checks.length ? 'positive' : 'warning'}>{ok} of {ready.checks.length} ready</Tag>}</>}
      footer={<><span className="ads-sub">Nothing changes at the shops from here.</span><span className="ads-grow" />{d.id.startsWith('event:') && <Button asChild><AdsLink href="/fulfillment/replenishment">Change it in Commerce</AdsLink></Button>}<Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {ready ? <div><h4 className="ads-h">Check list</h4><ul className="ads-c-checks">{ready.checks.map((c) => { const w = checkWords(c, d); return <li key={c.id} data-ok={c.ok || undefined}><span className="ic">{c.ok ? <Check size={13} aria-label="Ready" /> : <i role="img" aria-label="Not ready" />}</span><span className="t"><b>{w.name}</b><em>{w.says}</em></span>{!c.ok && w.fix && <Button size="sm" variant="tonal" asChild><AdsLink href={w.fix.href}>{w.fix.label}</AdsLink></Button>}</li> })}</ul></div> : <p className="ads-sub">{d.to < today ? 'It is over.' : d.off ? 'It is switched off in Commerce.' : 'The check list comes three months before.'}</p>}
        <div><h4 className="ads-h">On these days</h4>{during.length ? <ul className="ads-c-checks">{during.slice(0, 12).map((x) => <li key={x.id}><span className="t"><b>{x.name}</b><em>{spanWords(x)}. {saysOf(x)}</em></span><Button size="sm" aria-label={`Open ${x.name}`} onClick={() => onOpen(x)}><ArrowRight size={14} aria-hidden /></Button></li>)}</ul> : <p className="ads-sub">No plan, no goods and no gap.</p>}</div>
        <p className="ads-sub">A budget plan and special days are two yeses, each in its own maker. <b>Planned:</b> one yes for both, and “again next year”.</p>
      </div>
    </DetailModal>
  )
}
/** A budget plan for a product that is gone starts when its goods are here. The end stays. */
export function LaterWindow({ x, d, onClose, onChanged }: { x: AdsCalClash; d: AdsCalDate | null; onClose: () => void; onChanged: () => void }) {
  const [was] = useState(d?.from ?? null), move = async (day: string | null): Promise<string | null> => { const a = await call<{ error?: string }>('PATCH', `budget-schedules/${encodeURIComponent(x.schedule!)}`, { startDate: day }); emitAdsChange('ads.budget.changed'); return a.ok ? null : serverWords(a.error, { status: a.status }) }
  const others = d?.products.filter((p) => p.id !== x.product.id) ?? []
  if (!x.free || !x.schedule || !was) return null
  return <LookAndSave title={`Start “${x.name}” later`} saveLabel="Yes, start it later" summary="Only the first day moves. Its hours, its money and its last day stay." ack={others.length ? `I understand: it holds for ${others.map((p) => p.name).join(', ')} too: they are in the same plan.` : undefined} lines={[{ change: { id: x.id, where: x.name, what: 'First day', now: longDay(was), next: longDay(x.free), ...(others.length ? { raise: true } : {}) }, save: () => move(x.free), back: () => move(was) }]} held={d && x.free > d.to ? `It ends on ${longDay(d.to)}, before the goods are here. Change the plan itself` : null} check={async () => []} onClose={onClose} onChanged={onChanged} />
}
/** A date of an own: it is an event of Commerce, so that both see the same one. */
export function NewDateWindow({ today, onClose, onMade }: { today: string; onClose: () => void; onMade: () => void }) {
  const [name, setName] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [market, setMarket] = useState('all'), [orders, setOrders] = useState(false), [lift, setLift] = useState('1.5'), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), times = Number(lift.replace(',', '.'))
  const held = !name.trim() ? 'Give it a name' : !from || !to ? 'Choose both days' : to < from ? 'The last day is before the first' : to < today ? 'These days are over' : orders && !(times > 1 && times <= 10) ? 'Type a number from 1.1 to 10' : null
  const save = async () => {
    setBusy(true); setBad(null)
    const a = await call<{ error?: string }>('POST', '../fulfillment/replenishment/events', { name: name.trim(), startDate: from, endDate: to, ...(market === 'all' ? {} : { marketplace: market }), ...(orders ? { expectedLift: times } : {}) })
    setBusy(false); if (a.ok) onMade(); else setBad(serverWords(a.error, { status: a.status }))
  }
  return (
    <Modal open sheet onClose={() => { if (!busy) onClose() }} size="md" title="New date" subtitle="Sale days, a fair, a week when the shop is closed. It stands in Commerce too." footer={<><span className="ads-sub">No ad changes from it.</span><span className="ads-grow" /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={held ?? undefined} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save it'} all={['Saving…', 'Save it']} /></Button></>}>
      <div className="ads-col ads-gap">
        {bad && <NotDone title="Not saved" words={bad} />}
        <Field label="Name"><Input data-autofocus value={name} maxLength={120} placeholder="Spring sale" onChange={(e) => setName(e.target.value)} /></Field>
        <div className="ads-two"><Field label="First day"><DateField value={from} onChange={(v) => { setFrom(v); if (!to || to < v) setTo(v) }} /></Field><Field label="Last day"><DateField value={to} onChange={setTo} /></Field></div>
        <Field label="Market"><Listbox ariaLabel="Market" value={market} onChange={(v) => setMarket(String(v))} options={[{ value: 'all', label: 'All markets' }, ...MARKETS.map((m) => ({ value: m, label: marketName(m) }))]} /></Field>
        <Checkbox checked={orders} onChange={(e) => setOrders(e.target.checked)} label="Order more goods for it" />
        {orders ? <Field label="How many times a normal week" hint="Commerce proposes bigger orders with this number"><Input inputMode="decimal" suffix="×" value={lift} onChange={(e) => setLift(e.target.value)} aria-label="How many times a normal week" /></Field> : <p className="ads-sub">Without this tick the date changes nothing in what Commerce proposes to order.</p>}
      </div>
    </Modal>
  )
}
