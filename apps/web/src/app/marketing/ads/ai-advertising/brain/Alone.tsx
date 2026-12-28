'use client'

/**
 * The first thing on the page: what the Brain does alone right now, and the buttons that end it. For one part, for one product, or for
 * all. A stop works at once and changes nothing at Amazon; "Ask me" and "Watch" are steps, saved after some seconds.
 */
import { useState } from 'react'
import { Bot, CheckCircle2, CircleStop, Play } from 'lucide-react'
import type { AdsBrainPageAnswer } from '@nexus/shared/ads-brain'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { IconTile } from '../../_insight/parts'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { whenCap } from '../../campaigns/_manager/format'
import { NewsLine } from '../../rules-automation/_searches/parts'
import { useRead } from '../../campaigns/_manager/read'
import { saveBrainSteps, startEvery, startParts, stopParts } from './brainApi'
import { aloneOf, closedOf, everyStops, heldAlone, heldWords, otherStop, ownStop, PART, placeOf, reachedBy, type EveryStop, type PartRow } from './brainWords'
import { StartAgain, worksAloneAgain } from './LookSteps'
import type { BrainActs } from './useBrainActs'

export function Alone({ a, t, held, onOpen }: { a: AdsBrainPageAnswer; t: BrainActs; held: string | null; onOpen: (id: string) => void }) {
  const alone = aloneOf(a.products), paused = heldAlone(a.products), [ask, setAsk] = useState(false), [every, setEvery] = useState(false), [again, setAgain] = useState<PartRow | null>(null), rows = [...alone, ...paused], wait = held ?? (t.busy ? 'One moment…' : null)
  const step = (r: PartRow, to: 'ASK' | 'WATCH') => void t.run('step', [r], () => saveBrainSteps([r], () => to)), stop = (list: PartRow[]) => t.run('stop', list, () => stopParts(list)), go = (r: PartRow) => { setAgain(null); void t.run('start', [r], () => startParts([r])) }, start = (r: PartRow) => (worksAloneAgain([r]) ? setAgain(r) : go(r))
  const lower = (r: PartRow): 'ASK' | 'WATCH' => (closedOf(r.part, r.now, 'ASK') ? 'WATCH' : 'ASK')
  return (
    <Card title={<span className="ads-row tight ads-nowrap"><IconTile tone={alone.length ? 'warning' : 'success'}>{alone.length ? <Bot size={16} aria-hidden /> : <CheckCircle2 size={16} aria-hidden />}</IconTile>{alone.length ? `The Brain does ${plural(alone.length, 'thing')} alone now` : 'The Brain does nothing alone now'}</span>}
      sub={alone.length ? 'It does not ask you first. It stays inside your limits. You can end each one here, at once.' : a.server === 'on' ? 'It only looks, or asks you first.' : 'The server lets it only watch: nothing that it decides is sent.'}
      right={alone.length > 0 ? <Button variant="danger" heldReason={wait} onClick={() => setAsk(true)}><CircleStop size={14} aria-hidden /> Stop the Brain…</Button> : undefined}>
      <NewsLine t={t} />
      {a.stops.length > 0 && <Banner tone="danger" title={`Stopped for every product: ${[...new Set(a.stops.map((s) => PART[s.part].name))].join(', ')}`} action={<Button size="sm" heldReason={wait} onClick={() => setEvery(true)}><Play size={13} aria-hidden /> Start again…</Button>}>{a.stops.map((s) => `${PART[s.part].name}${s.market ? ` in ${marketName(s.market)}` : ' in every market'}, by ${s.by}, ${whenCap(s.at)}`).join('. ')}.</Banner>}
      {rows.length > 0 && <Table narrow label="What the Brain does alone" columns={['What', 'Product', 'State', '']} widths={['32%', '26%', '16%', '26%']} align={[undefined, undefined, undefined, 'right']} rows={rows.map((r) => { const does = r.now.does === 'AUTO', busy = t.acts[r.id]?.busy; return { id: r.id, cells: [
        <span key="w" className="ads-two-line ads-i-long"><b>{PART[r.part].name}</b><em>{r.part === 'bids' ? `It ${PART.bids.does} of ${r.product.live ? plural(r.product.live, 'campaign') : 'its campaigns'}` : `It ${PART[r.part].does}`}{r.now.by ? `. Set by ${r.now.by}` : ''}</em></span>,
        <Button key="p" size="sm" variant="link" inline wrap onClick={() => onOpen(r.product.id)}>{placeOf(r.product)}</Button>,
        <Tag key="s" tone={busy ? 'info' : does ? 'warning' : r.now.held === 'stopped' ? 'danger' : 'neutral'}>{busy ? t.acts[r.id]!.words : does ? 'Alone' : heldWords(r.now)}</Tag>,
        <span key="b" className="ads-row tight ads-i-end">{does && <Button size="sm" variant="danger-outline" heldReason={wait} onClick={() => void stop([r])}>Stop now</Button>}{r.product.enrolled ? <Button size="sm" heldReason={wait} onClick={() => step(r, lower(r))}>{lower(r) === 'ASK' ? 'Ask me' : 'Only watch'}</Button> : <Button size="sm" onClick={() => onOpen(r.product.id)}>Campaigns…</Button>}{ownStop(r.now) && <Button size="sm" heldReason={wait} onClick={() => start(r)}><Play size={13} aria-hidden /> Start again</Button>}</span>] } })} />}
      <div className="ads-row"><span className="ads-sub ads-grow">What it did, with the way back: bids and a whole look for 24 hours, a budget for 7 days.</span><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?maker=brain">What it did</AdsLink></Button></div>
      {again && <StartAgain rows={[again]} onStart={() => go(again)} onClose={() => setAgain(null)} />}
      {every && <StartEvery stops={everyStops(a.stops)} onClose={() => setEvery(false)} onStart={(list) => { setEvery(false); void t.run('start', list, () => startEvery(list)) }} />}
      {ask && <StopAllParts rows={alone} onClose={() => setAsk(false)} onStop={async (list) => { setAsk(false); await stop(list) }} />}
    </Card>
  )
}

/** One product, some of them, or all: every part that works alone there. */
function StopAllParts({ rows, onStop, onClose }: { rows: readonly PartRow[]; onStop: (list: PartRow[]) => Promise<void>; onClose: () => void }) {
  const products = [...new Map(rows.map((r) => [r.product.id, r.product])).values()], [off, setOff] = useState<ReadonlySet<string>>(new Set()), list = rows.filter((r) => !off.has(r.product.id))
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="Stop the Brain?" subtitle="It stops at once. Bids, budgets and words stay as they are. Rules, plans and your own changes go on." footer={<><Button onClick={onClose}>Keep it on</Button><span className="ads-grow" /><Button variant="danger" heldReason={list.length ? null : 'Tick a product first'} onClick={() => void onStop(list)}><CircleStop size={13} aria-hidden /> Stop {list.length === rows.length ? 'all' : list.length}</Button></>}>
      <div className="ads-col ads-gap">{products.map((p) => <Checkbox key={p.id} checked={!off.has(p.id)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(p.id); else n.add(p.id); return n })} label={`${placeOf(p)}: ${rows.filter((r) => r.product.id === p.id).map((r) => PART[r.part].name.toLowerCase()).join(', ')}`} />)}<p className="ads-sub">You can start each part again at any time.</p></div>
    </Modal>
  )
}

const GOES_ON: Readonly<Record<PartRow['now']['step'], string>> = { AUTO: 'Works alone again', ASK: 'Asks you again', WATCH: 'Only watches', OFF: 'Stays off' }
/** A stop for every product ends for every product: each one it reaches stands here, also outside the markets of the page, and nothing is ticked before you look. */
function StartEvery({ stops, onStart, onClose }: { stops: readonly EveryStop[]; onStart: (list: EveryStop[]) => void; onClose: () => void }) {
  const read = useRead<AdsBrainPageAnswer>('/advertising/automation/brain/page', { strict: true }), [on, setOn] = useState<ReadonlySet<string>>(new Set()), list = stops.filter((s) => on.has(s.id)), all = read.data?.products
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Start it again for every product?" subtitle="This stop holds for more than one product. When it ends, each of them goes on with the step it had." footer={<><Button onClick={onClose}>Leave it stopped</Button><span className="ads-grow" /><Button variant="primary" heldReason={!all ? 'Still reading which products it reaches' : list.length ? null : 'Tick what may start again'} onClick={() => onStart(list)}><Play size={13} aria-hidden /> Start again</Button></>}>
      <div className="ads-col ads-gap">
        {read.error && !all && <Banner tone="danger" title="The products could not be read" action={<Button size="sm" onClick={() => read.again()}>Try again</Button>}>Without them nobody can say what starts again, so it stays stopped.</Banner>}
        {stops.map((s) => { const rows = all ? reachedBy(all, s) : null, still = (r: PartRow) => otherStop(r, s, stops, on), alone = rows?.filter((r) => r.now.step === 'AUTO' && !still(r)).length ?? 0; return (
          <div key={s.id} className="ads-col">
            <Checkbox checked={on.has(s.id)} disabled={!rows} onChange={(e) => setOn((x) => { const n = new Set(x); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n })} label={<><b>{s.name}</b>{rows ? `: ${plural(rows.length, 'product')}${alone ? `, ${alone} of them ${alone === 1 ? 'works' : 'work'} alone again` : ''}` : ''}</>} />
            <span className="ads-sub">Stopped by {s.by}, {whenCap(s.at)}. It {PART[s.part].does}.</span>
            {rows && rows.length > 0 && <Table narrow label={`What starts again: ${s.name}`} columns={['Product', 'After the start']} widths={['64%', '36%']} rows={rows.map((r) => ({ id: r.id, cells: [<b key="p">{placeOf(r.product)}</b>, still(r) ? <Tag key="s" tone="danger">Stays stopped: the other stop holds it</Tag> : <Tag key="s" tone={r.now.step === 'AUTO' ? 'warning' : r.now.step === 'ASK' ? 'info' : 'neutral'}>{GOES_ON[r.now.step]}</Tag>] }))} />}
            {rows?.length === 0 && <span className="ads-sub">No product is with the Brain there now. New ones are not held back any more.</span>}
          </div>) })}
        <p className="ads-sub">For one product only: leave this stop, and stop or set the others one by one first.</p>
      </div>
    </Modal>
  )
}
