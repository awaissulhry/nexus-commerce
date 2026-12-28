'use client'

/** "Stop…": one row or many. How and where stand above, each row with what stops below, and one press for all of them. After it the same window says what is on its way. */
import { useMemo, useState } from 'react'
import { AlertTriangle, Ban } from 'lucide-react'
import { Banner, Card, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, RadioCard, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { Swap } from '../../../_parts/Swap'
import { Wraps } from '../../../_parts/Wraps'
import { waitWords } from '../../../_parts/stopTime'
import type { RowSaid } from '../../_searches/useActs'
import { Later } from '../parts'
import { LookState, Moved, SentFoot, SentLine, useLook, useSent } from '../windowParts'
import { aMonth, cash, curOf, expectOf, expectSaid, isOwn, isPage, kindWord, nameOf, plural, searches, stopHeld, stopItem, termOf, untilDay, type How, type In, type Row } from './rows'
import { sums } from '../../_searches/words'
import type { WasteTasks } from './useWasteTasks'
import { MOST } from './wasteApi'
import { lookAt, refusedSaid, stepsOf, type Sending } from './wasteCalls'
import type { PreviewStep } from './wasteTypes'
import { dayWords } from '../../bid/_shared/format'
import '../negatives.css'

type Keep = '7' | '30' | 'x'
/** What else a block stops beside its own search, from the server's look. */
export interface Also { terms: number; spend: number | undefined; orders: number; named: Array<{ text: string; adGroup: string; spendCents?: number; orders: number }> }
export function alsoOf(r: Row, step: PreviewStep | undefined): Also | null {
  const x = step?.reach, d = r.w.d
  if (!x || step.refusal) return null
  const named = (x.named ?? x.sold.map((s) => ({ ...s, adGroup: '' }))).filter((n) => !(n.text.toLowerCase() === r.w.text.toLowerCase() && (n.adGroup === r.w.adGroup.name || !n.adGroup)))
  return { terms: Math.max(0, x.terms - 1), spend: x.spendCents === undefined ? undefined : Math.max(0, x.spendCents - (d?.spendCents ?? 0)), orders: Math.max(0, x.orders - (d?.orders ?? 0)), named }
}
const line = (r: Row, a: Also) => `${plural(a.terms, 'more search', 'more searches')}, ${cash(r.w, a.spend)}, ${plural(a.orders, 'order')}`

export function StopWindow({ rows: given, t, onClose, start = {} }: { rows: Row[]; t: WasteTasks; onClose: () => void; start?: { how?: How; in?: In } }) {
  const why = (r: Row) => (r.group === 'waiting' ? 'It waits for your yes or no' : r.w.verb.action === 'REMOVE_NEGATIVE' && !r.w.test.met ? 'It does not waste money: take the bad block away' : stopHeld(r))
  const left = given.filter(why), free = given.filter((r) => !why(r)), rows = free.slice(0, MOST), late = free.slice(MOST)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()), [how, setHow] = useState<How>(start.how ?? 'exact'), [where, setWhere] = useState<In>(start.in ?? (given.length === 1 ? given[0]!.w.verb.where : 'auto')), [keep, setKeep] = useState<Keep>('x'), [busy, setBusy] = useState(false), [moved, setMoved] = useState(false), [done, setDone] = useState<{ rows: Row[]; said: Record<string, RowSaid> } | null>(null)
  const until = keep === 'x' ? null : untilDay(Number(keep)), sending = useMemo((): Sending[] => rows.map((r) => ({ id: r.id, items: [stopItem(r.w, how, where, isOwn(r.w) ? until : null)] })), [rows.map((r) => r.id).join(), how, where, until]) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useLook(done ? [] : sending), stepOf = (r: Row) => { const x = sending.find((s) => s.id === r.id); return seen.look && x ? stepsOf(seen.look, x)[0] : undefined }, refused = (r: Row) => stepOf(r)?.refusal ?? null
  const picked = rows.filter((r) => !off.has(r.id) && !refused(r)), find = rows.filter((r) => !isOwn(r.w) && !isPage(r.w)), own = rows.filter((r) => isOwn(r.w)), one = rows.length === 1 ? rows[0]! : null, strong = how === 'phrase' || where === 'campaign' || (where === 'auto' && find.some((r) => r.w.verb.where === 'campaign'))
  const also = picked.flatMap((r) => { const a = isOwn(r.w) ? null : alsoOf(r, stepOf(r)); return a?.terms ? [{ r, a }] : [] }), hits = also.filter((x) => x.a.orders > 0), more = also.reduce((n, x) => n + x.a.terms, 0), named = also.flatMap((x) => x.a.named.map((n) => ({ ...n, r: x.r }))).sort((a, b) => b.orders - a.orders || (b.spendCents ?? 0) - (a.spendCents ?? 0)), sold = named.filter((x) => x.orders)
  const days = rows[0]?.w.test.windowDays ?? 60, less = sums([...picked.map((r) => ({ currency: r.w.currency, market: r.w.market, cents: r.w.d?.spendCents === undefined ? undefined : aMonth(r.w.d.spendCents, r.w.test.windowDays) })), ...also.map(({ r, a }) => ({ currency: r.w.currency, market: r.w.market, cents: a.spend === undefined ? undefined : aMonth(a.spend, r.w.test.windowDays) }))])
  const after = (r: Row) => (isOwn(r.w) ? `Paused${until ? `, to ${dayWords(until)}` : ', always'}` : `Blocked, ${isPage(r.w) ? 'product' : how === 'phrase' ? 'every search with it' : 'exact'}${(stepOf(r)?.level ?? null) === 'CAMPAIGN' ? ', whole campaign' : ''}`)
  const sent = useSent(t, done?.rows.map((r) => r.id) ?? []), went = done?.rows.filter((r) => done.said[r.id]?.ok) ?? []
  const send = async () => {
    setBusy(true); setMoved(false)
    // A tick that was taken away is another request: it is looked at once more.
    const mine = sending.filter((x) => picked.some((r) => r.id === x.id)), look = mine.length === sending.length && seen.look ? seen.look : await lookAt(mine).then((o) => (o.ok ? o.data : null))
    if (!look) { setBusy(false); setMoved(true); seen.again(); return }
    const out = await t.sendSeen('stop', picked, look)
    setBusy(false)
    if (out.moved) { setMoved(true); seen.again() } else setDone({ rows: picked, said: out.answer.rows })
  }
  const hold = !rows.length ? 'Nexus may not stop any of these' : seen.error ? 'What this does could not be read' : seen.reading ? 'Nexus reads what this does…' : !picked.length ? (rows.every(refused) ? 'Nexus may not stop any of these' : 'Pick at least one') : null
  // Its own window: it starts at its top.
  if (done) return (
    <Modal key="sent" open size="xl" initialFocus="dialog" onClose={onClose} title={<Wraps>{went.length ? (done.rows.length === 1 ? `“${nameOf(done.rows[0]!.w)}” is on its way` : `${went.length} on their way`) : 'Nothing was stopped'}</Wraps>} subtitle={went.length ? <SentLine at={sent.at} /> : 'Each line says why.'} footer={<SentFoot sent={sent} onClose={onClose} />}>
      <div className="ads-col ads-gap">
        {went.length > 0 && <Banner tone="success" title={`${went.length} stopped`}>You find {went.length === 1 ? 'it' : 'them'} in “Stopped”, with the money {went.length === 1 ? 'it saves' : 'they save'}. There you can also switch {went.length === 1 ? 'it' : 'them'} on again.</Banner>}
        <SummaryTable label="What was sent" density="roomy" stackOnPhone columns={['What', 'It cost', 'After', 'State']} widths={[undefined, '114px', '24%', '20%']} align={[undefined, 'right', undefined, 'left']} rows={done.rows.map((r) => { const s = done.said[r.id]; return { id: r.id, cells: [<span key="q" className="ads-two-line ads-h-long"><b>{nameOf(r.w)}</b><em>{r.w.campaign.name}</em></span>, cash(r.w, r.w.d?.spendCents), after(r), s?.ok ? <Tag key="t" tone="info">{sent.at ? 'On its way' : 'Sent'}</Tag> : <span key="t" className="ads-h-wrap">Not sent: {s?.words ?? 'no answer'}</span>] } })} />
      </div>
    </Modal>
  )
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{one && !left.length ? `Stop “${nameOf(one.w)}”` : rows.length ? `Stop ${rows.length} that ${rows.length === 1 ? 'wastes' : 'waste'} money` : 'Nothing here can be stopped'}</Wraps>} subtitle={one && !left.length ? <Wraps>{one.w.campaign.name}</Wraps> : rows.length ? `Take a tick away where you do not agree.${late.length ? ` At most ${MOST} in one go: ${plural(late.length, 'more row')} ${late.length === 1 ? 'stays' : 'stay'} in the list, stop ${late.length === 1 ? 'it' : 'them'} after this.` : ''}` : 'Each line says why.'}
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>{rows.length ? 'Cancel' : 'Close'}</Button>{rows.length > 0 && <Later>{rows.length > 1 && `${picked.length} of ${rows.length} picked. `}{less ? `About ${less} less a month. ` : ''}You can stop it for {waitWords()}.</Later>}<span className="ads-grow" />{rows.length > 0 && <Button variant="primary" heldReason={busy ? 'One moment…' : hold} onClick={() => void send()}><Swap icon={<Ban size={14} aria-hidden />} now={busy ? 'Sending…' : `Stop ${rows.length > 1 ? picked.length : 'it'}${hits.length ? ' anyway' : ''}`} all={['Sending…', `Stop ${rows.length > 1 ? rows.length : 'it'} anyway`]} /></Button>}</>}>
      <div className="ads-col ads-gap">
        <Moved on={moved} />
        {find.length > 0 && <div className="ads-choices" data-n="2"><RadioCard name="how" checked={how === 'exact'} selected={how === 'exact'} onChange={() => setHow('exact')} title={<>Only this search, word for word <Tag tone="info">Careful</Tag></>} description={`“${termOf(find[0]!.w)}” stops. “${termOf(find[0]!.w)} black” still shows your ad.`} /><RadioCard name="how" checked={how === 'phrase'} selected={how === 'phrase'} onChange={() => setHow('phrase')} title="Every search with these words in it" description={`“${termOf(find[0]!.w)} black” stops too. Stronger: below you see what else stops.`} /></div>}
        {(find.length > 0 || own.length > 0) && <div className="ads-row ads-n-picks">{find.length > 0 && <span className="ads-row"><b className="ads-small">Block in</b><SegmentedControl size="sm" overflow="scroll" ariaLabel="Block in" value={where} onChange={(v) => setWhere(v as In)} options={[...(given.length > 1 ? [{ value: 'auto', label: 'Where Nexus says' }] : []), { value: 'adGroup', label: 'This ad group' }, { value: 'campaign', label: 'Whole campaign' }]} /></span>}{own.length > 0 && <span className="ads-row"><b className="ads-small">Keep your {own.length === 1 ? 'keyword' : 'keywords'} paused</b><SegmentedControl size="sm" ariaLabel="Keep paused" value={keep} onChange={(v) => setKeep(v as Keep)} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: 'x', label: 'Always' }]} /></span>}</div>}
        {hits.length > 0 && <Banner tone="danger" icon={<AlertTriangle size={18} aria-hidden />} title={`This would also block ${sold.length === 1 ? 'a search that sold' : 'searches that sold'}`} action={how === 'phrase' ? <Button size="sm" onClick={() => setHow('exact')}>Block only word for word</Button> : where !== 'adGroup' ? <Button size="sm" onClick={() => setWhere('adGroup')}>Block only in this ad group</Button> : undefined}><span className="ads-h-wrap">{sold.slice(0, 3).map((x) => `“${x.text}”: ${plural(x.orders, 'order')}, in ${x.r.w.campaign.name}${x.adGroup ? ` › ${x.adGroup}` : ''}`).join('. ')}.{sold.length > 3 && ` And ${sold.length - 3} more: the lines below say where.`}</span></Banner>}
        {seen.error && <LookState x={seen} />}
        {given.length > 0 && <SummaryTable label="What stops" density="roomy" stackOnPhone columns={['Pick', 'What', 'It cost', 'Sold', 'After']} widths={['56px', undefined, '114px', '104px', '28%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={[...rows.map((r) => { const no = refused(r), a = isOwn(r.w) || isPage(r.w) ? null : alsoOf(r, stepOf(r)); return { id: r.id, ...(no ? { tone: 'muted' as const } : {}), cells: [no ? '' : <Checkbox key="c" checked={!off.has(r.id)} aria-label={`Pick ${nameOf(r.w)}`} onChange={(e) => { const on = e.target.checked; setOff((s) => { const n = new Set(s); if (on) n.delete(r.id); else n.add(r.id); return n }) }} />, <span key="q" className="ads-two-line ads-h-long"><b>{nameOf(r.w)}</b><em>{kindWord(r.w)}, {r.w.campaign.name}, {r.w.adGroup.name}</em></span>, cash(r.w, r.w.d?.spendCents), expectSaid(expectOf(r.w)), <span key="w" className="ads-two-line ads-h-long">{no ? <><b>Left out</b><em>{refusedSaid(no)}</em></> : <><b>{after(r)}</b>{!isOwn(r.w) && !isPage(r.w) && (seen.reading ? <em><Skeleton width={150} height={12} /></em> : a && <em>{a.terms ? `also stops ${line(r, a)}` : 'stops nothing else'}</em>)}{!r.w.test.met && <em>It is no waste now</em>}</>}</span>] } }),
          ...left.map((r) => ({ id: `left:${r.id}`, tone: 'muted' as const, cells: ['', <span key="q" className="ads-two-line ads-h-long"><b>{nameOf(r.w)}</b><em>{kindWord(r.w)}, {r.w.campaign.name}</em></span>, cash(r.w, r.w.d?.spendCents), expectSaid(expectOf(r.w)), <span key="w" className="ads-two-line ads-h-long"><b>Left out</b><em>{why(r)}</em></span>] }))]} />}
        {more > 0 && named.length > 0 && <Card header={`It also stops ${also.length > 1 ? 'up to ' : ''}${searches(more)}`} description={`Together: ${sums(also.map(({ r, a }) => ({ currency: curOf(r.w), market: r.w.market, cents: a.spend })), false) ?? 'money is hidden'} and ${plural(also.reduce((n, x) => n + x.a.orders, 0), 'order')}, in ${days} days.`} headingLevel={3}><SummaryTable label="It also stops" density="roomy" stackOnPhone columns={['Search', 'Where', 'It cost', 'Sold']} widths={[undefined, '36%', '114px', '80px']} align={[undefined, undefined, 'right', 'right']} rows={named.slice(0, 8).map((x, i) => ({ id: `${i}`, cells: [<b key="q" className="ads-h-wrap">{x.text}</b>, <span key="w" className="ads-h-wrap">{x.r.w.campaign.name}{x.adGroup ? ` › ${x.adGroup}` : ''}</span>, cash(x.r.w, x.spendCents), x.orders ? <Tag key="s" tone="danger">{plural(x.orders, 'order')}</Tag> : 0] }))} />{more > Math.min(8, named.length) && <p className="ads-sub">and {(more - Math.min(8, named.length)).toLocaleString('en-GB')} more</p>}</Card>}
        {!strong && find.length > 0 && !seen.reading && !seen.error && <p className="ads-sub">Word for word, in one ad group: it stops nothing else.</p>}
        {own.length > 0 && <p className="ads-sub">While your keyword is kept paused, no rule, plan or Brain can switch it on again. Only you can.</p>}
        {rows.length > 1 && !late.length && <p className="ads-sub">At most {MOST} in one go.</p>}
      </div>
    </Modal>
  )
}
