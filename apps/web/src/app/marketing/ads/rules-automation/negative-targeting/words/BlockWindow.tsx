'use client'

/** "Block word…": one word or many. Each ad group, what stops there and what is left out with the reason; then one press for all of them. */
import { useMemo, useState } from 'react'
import { Ban } from 'lucide-react'
import { Banner, Card, Disclosure, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, RadioCard, SegmentedControl, Tag } from '@/design-system/primitives'
import { NotRead } from '../../../_parts/states'
import { Swap } from '../../../_parts/Swap'
import { waitWords } from '../../../_parts/stopTime'
import { Wraps } from '../../../_parts/Wraps'
import type { ScopeApi } from '../../_shared/scopeFilter/scopeFilterModel'
import type { RowSaid } from '../../_searches/useActs'
import { Later } from '../parts'
import { ReadingRows } from '../tabs'
import { useDetail } from '../../_searches/useDetail'
import { sums } from '../../_searches/words'
import { aMonth, cash, plural, searches } from '../waste/rows'
import type { WasteTasks, WordItem } from '../waste/useWasteTasks'
import { readWord } from '../waste/wasteApi'
import { lookAt, refusedSaid, stepsOf, type Look, type Sending } from '../waste/wasteCalls'
import type { Where } from '../waste/wasteTypes'
import { LookState, Moved, SentFoot, SentLine, useLook, useSent } from '../windowParts'
import { blockHeld, blockWord, stopsOf, termsOf } from './words'
import { Groups } from './WordWindow'

/** What the blocks of one word do, from the server's look: only the places that go. */
export interface Does { blocks: number; campaigns: number; terms: number; spend: number | undefined; orders: number; left: number; why: string | null }
export function doesOf(look: Look | null, x: Sending | undefined): Does | null {
  if (!look || !x) return null
  const steps = stepsOf(look, x), go = steps.filter((s) => !s.refusal), no = steps.find((s) => s.refusal)?.refusal
  return { blocks: go.length, campaigns: new Set(go.map((s) => s.place.campaign?.id)).size, terms: go.reduce((n, s) => n + (s.reach?.terms ?? 0), 0), spend: go.some((s) => s.reach && s.reach.spendCents === undefined) ? undefined : go.reduce((n, s) => n + (s.reach?.spendCents ?? 0), 0), orders: go.reduce((n, s) => n + (s.reach?.orders ?? 0), 0), left: steps.length - go.length, why: no ? refusedSaid(no) : null }
}

export function BlockWindow({ words, start = 'adGroup', lists, held, t, onClose }: { words: WordItem[]; start?: Where; lists: ScopeApi; held: string | null; t: WasteTasks; onClose: () => void }) {
  const can = words.filter((r) => !blockHeld(r, held)), left = words.filter((r) => blockHeld(r, held)), one = words.length === 1 ? words[0]! : null, scope = JSON.stringify(lists)
  const [where, setWhere] = useState<Where>(start), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), [moved, setMoved] = useState(false), [done, setDone] = useState<{ rows: WordItem[]; said: Record<string, RowSaid>; does: Record<string, Does | null> } | null>(null)
  const sending = useMemo((): Sending[] => can.map((r) => ({ id: r.id, items: [blockWord(r.v, where, lists)] })), [can.map((r) => r.id).join(), where, scope]), seen = useLook(done ? [] : sending), of = (r: WordItem) => doesOf(seen.look, sending.find((x) => x.id === r.id)), detail = useDetail(one && can.length ? one.id : null, (id) => readWord(id, lists)) // eslint-disable-line react-hooks/exhaustive-deps
  const picked = can.filter((r) => !off.has(r.id) && (!seen.look || (of(r)?.blocks ?? 0) > 0)), total = picked.map(of), blocks = total.reduce((n, x) => n + (x?.blocks ?? 0), 0), orders = total.reduce((n, x) => n + (x?.orders ?? 0), 0), less = sums(picked.map((r) => { const x = of(r); return { currency: r.v.currency, market: r.v.market, cents: x?.spend === undefined ? undefined : aMonth(x.spend, r.v.test.windowDays) } })), sent = useSent(t, done?.rows.map((r) => r.id) ?? []), went = done?.rows.filter((r) => done.said[r.id]?.ok) ?? []
  const send = async () => {
    setBusy(true); setMoved(false)
    const mine = sending.filter((x) => picked.some((r) => r.id === x.id)), look = mine.length === sending.length && seen.look ? seen.look : await lookAt(mine).then((o) => (o.ok ? o.data : null)), does = Object.fromEntries(picked.map((r) => [r.id, of(r)]))
    if (!look) { setBusy(false); setMoved(true); seen.again(); return }
    const out = await t.sendSeen('word', picked, look)
    setBusy(false)
    if (out.moved) { setMoved(true); seen.again() } else setDone({ rows: picked, said: out.answer.rows, does })
  }
  const stops = detail.a ? stopsOf(detail.a.places) : null, open = new Set(detail.a?.places.filter((p) => p.state === 'OPEN').map((p) => p.adGroupId)), gone = detail.a ? termsOf(detail.a.terms.filter((x) => open.has(x.adGroup.id))) : []
  const hold = !can.length ? blockHeld(words[0]!, held) : seen.error ? 'What this does could not be read' : seen.reading ? 'Nexus reads what this does…' : picked.length ? null : can.length === 1 ? of(can[0]!)?.why ?? 'It wastes in no ad group that is open' : 'Pick at least one word'
  const line = (x: Does | null) => (x ? <span className="ads-two-line ads-h-long"><span>{where === 'campaign' ? plural(x.campaigns, 'whole campaign') : plural(x.blocks, 'ad group')}</span>{x.left > 0 && <em>{x.left} left out: {(x.why ?? '').replace(/^./, (c) => c.toLowerCase())}</em>}</span> : '…')
  const table = (list: WordItem[]) => <SummaryTable label="Words" density="roomy" stackOnPhone columns={done ? ['Word', 'Stops', 'It cost', 'State'] : ['Pick', 'Word', 'Stops', 'It cost', 'Where']} widths={done ? ['30%', '22%', '114px', undefined] : ['56px', '26%', '20%', '114px', undefined]} align={done ? [undefined, undefined, 'right', 'left'] : [undefined, undefined, undefined, 'right', 'left']} rows={[...list.map((r) => { const x = done ? done.does[r.id] ?? null : of(r), s = done?.said[r.id], none = !done && !!x && !x.blocks, cells = [<b key="w" className="ads-h-wrap">{r.v.word}</b>, x ? searches(x.terms) : '…', x ? cash(r.v, x.spend) : '…', done ? (s?.ok ? <Tag key="t" tone="info">{sent.at ? 'On its way' : 'Sent'}</Tag> : <span key="t" className="ads-h-wrap">Not sent: {s?.words ?? 'no answer'}</span>) : none ? <span key="t" className="ads-two-line ads-h-long"><b>Left out</b><em>{x!.why ?? 'It wastes in no ad group that is open'}</em></span> : <span key="t">{line(x)}</span>]; return { id: r.id, ...(none ? { tone: 'muted' as const } : {}), cells: done ? cells : [none ? '' : <Checkbox key="c" checked={!off.has(r.id)} aria-label={`Pick ${r.v.word}`} onChange={(e) => { const on = e.target.checked; setOff((o) => { const n = new Set(o); if (on) n.delete(r.id); else n.add(r.id); return n }) }} />, ...cells] } }),
    ...(done ? [] : left.map((r) => ({ id: r.id, tone: 'muted' as const, cells: ['', <b key="w" className="ads-h-wrap">{r.v.word}</b>, searches(r.v.terms), cash(r.v, r.v.d.spendCents), <span key="p" className="ads-two-line ads-h-long"><b>Left out</b><em>{blockHeld(r, held)}</em></span>] })))]} />
  if (done) return <Modal key="sent" open size="xl" initialFocus="dialog" onClose={onClose} title={went.length ? `${plural(went.length, 'word')} on ${went.length === 1 ? 'its' : 'their'} way` : 'Nothing was sent'} subtitle={went.length ? <SentLine at={sent.at} /> : 'Each line says why.'} footer={<SentFoot sent={sent} onClose={onClose} />}>{table(done.rows)}</Modal>
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{one ? `Block the word “${one.v.word}”` : `Block ${plural(can.length, 'word')}`}</Wraps>} subtitle={<Wraps>{one ? `Every search with “${one.v.word}” in it stops, today and later.` : 'Every search with one of these words stops, only where the word wastes money.'}</Wraps>}
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Cancel</Button><Later>{blocks > 0 && `${plural(blocks, 'block')}${less ? `, about ${less} less a month` : ''}. `}You can stop it for {waitWords()}.</Later><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : hold} onClick={() => void send()}><Swap icon={<Ban size={14} aria-hidden />} now={busy ? 'Sending…' : `Block ${one ? 'word' : plural(picked.length, 'word')}${orders ? ' anyway' : ''}`} all={['Sending…', `Block ${one ? 'word' : plural(can.length, 'word')} anyway`]} /></Button></>}>
      <div className="ads-col ads-gap">
        <Moved on={moved} />
        {orders > 0 && <Banner tone="danger" title={`This would also stop ${plural(orders, 'order')}`}>Searches with {one ? 'this word' : 'these words'} sold there. These sales go away too.</Banner>}
        {one ? <>
          <div className="ads-choices" data-n="2"><RadioCard name="bw" checked={where === 'adGroup'} selected={where === 'adGroup'} onChange={() => setWhere('adGroup')} title={`In the ${plural(stops?.places ?? one.v.places.open, 'ad group')} where it wastes`} description="Other ad groups of the campaign go on" /><RadioCard name="bw" checked={where === 'campaign'} selected={where === 'campaign'} onChange={() => setWhere('campaign')} title="In the whole campaigns" description="New ad groups there are safe too" /></div>
          {seen.error && <LookState x={seen} />}
          {can.length > 0 && (detail.error ? <NotRead what="The ad groups" onRetry={detail.again}>{detail.error}</NotRead> : !detail.a ? <ReadingRows label="the ad groups" /> : <>
            <Card header="Each ad group" description={stops ? `Together it stops ${searches(stops.terms)}, ${cash(one.v, stops.spend)}, ${plural(stops.orders, 'order')}.` : undefined} headingLevel={3}><Groups v={one.v} places={detail.a.places} does />{where === 'campaign' && seen.look && (of(one)?.left ?? 0) > 0 && <p className="ads-sub ads-n-under">{of(one)!.left} left out: {(of(one)!.why ?? '').replace(/^./, (c) => c.toLowerCase())}.</p>}</Card>
            {gone.length > 0 && <Disclosure summary={`The ${searches(gone.length)} that ${gone.length === 1 ? 'stops' : 'stop'}`}><SummaryTable label="These stop" density="roomy" stackOnPhone columns={['Search', 'It cost', 'Sold']} align={[undefined, 'right', 'right']} rows={gone.map((x) => ({ id: x.rowId, cells: [<span key="q" className="ads-h-wrap">{x.text}</span>, cash(one.v, x.spend), x.orders] }))} /></Disclosure>}</>)}
        </> : <><div className="ads-row"><b className="ads-small">Block in</b><SegmentedControl size="sm" ariaLabel="Block in" value={where} onChange={(v) => setWhere(v as Where)} options={[{ value: 'adGroup', label: 'Where it wastes' }, { value: 'campaign', label: 'Whole campaigns' }]} /></div>{seen.error ? <LookState x={seen} /> : table(can)}</>}
      </div>
    </Modal>
  )
}
