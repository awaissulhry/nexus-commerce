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
import { setSteps, startParts, stopParts } from './brainApi'
import { aloneOf, closedOf, heldAlone, heldWords, PART, placeOf, type PartRow } from './brainWords'
import type { BrainActs } from './useBrainActs'

export function Alone({ a, t, held, onOpen }: { a: AdsBrainPageAnswer; t: BrainActs; held: string | null; onOpen: (id: string) => void }) {
  const alone = aloneOf(a.products), paused = heldAlone(a.products), [ask, setAsk] = useState(false), rows = [...alone, ...paused], wait = held ?? (t.busy ? 'One moment…' : null)
  const step = (r: PartRow, to: 'ASK' | 'WATCH') => void t.run('step', [r], () => setSteps([r], () => to)), stop = (list: PartRow[]) => t.run('stop', list, () => stopParts(list)), start = (r: PartRow) => void t.run('start', [r], () => startParts([r]))
  const lower = (r: PartRow): 'ASK' | 'WATCH' => (closedOf(r.part, r.now, 'ASK') ? 'WATCH' : 'ASK')
  return (
    <Card title={<span className="ads-row tight"><IconTile tone={alone.length ? 'warning' : 'success'}>{alone.length ? <Bot size={16} aria-hidden /> : <CheckCircle2 size={16} aria-hidden />}</IconTile>{alone.length ? `The Brain does ${plural(alone.length, 'thing')} alone now` : 'The Brain does nothing alone now'}</span>}
      sub={alone.length ? 'It does not ask you first. It stays inside your limits. You can end each one here, at once.' : a.server === 'on' ? 'It only looks, or asks you first.' : 'The server lets it only watch: nothing that it decides is sent.'}
      right={alone.length > 0 ? <Button variant="danger" heldReason={wait} onClick={() => setAsk(true)}><CircleStop size={14} aria-hidden /> Stop the Brain…</Button> : undefined}>
      <NewsLine t={t} />
      {a.stops.length > 0 && <Banner tone="danger" title={`Stopped for every product: ${[...new Set(a.stops.map((s) => PART[s.part].name))].join(', ')}`} action={a.stops.some((s) => s.part === 'bids') ? <Button size="sm" asChild><AdsLink href="/marketing/ads/rules-automation/bid?rule=brain">Start its bids again…</AdsLink></Button> : undefined}>{a.stops.map((s) => `${PART[s.part].name}${s.market ? ` in ${marketName(s.market)}` : ' in every market'}, by ${s.by}, ${whenCap(s.at)}`).join('. ')}.</Banner>}
      {rows.length > 0 && <Table label="What the Brain does alone" columns={['What', 'Product', 'State', '']} widths={['32%', '26%', '16%', '26%']} align={[undefined, undefined, undefined, 'right']} rows={rows.map((r) => { const does = r.now.does === 'AUTO', busy = t.acts[r.id]?.busy; return { id: r.id, cells: [
        <span key="w" className="ads-two-line ads-i-long"><b>{PART[r.part].name}</b><em>{r.part === 'bids' ? `It ${PART.bids.does} of ${plural(r.product.live, 'campaign')}` : `It ${PART[r.part].does}`}{r.now.by ? `. Set by ${r.now.by}` : ''}</em></span>,
        <Button key="p" size="sm" variant="link" inline wrap onClick={() => onOpen(r.product.id)}>{placeOf(r.product)}</Button>,
        <Tag key="s" tone={busy ? 'info' : does ? 'warning' : r.now.held === 'stopped' ? 'danger' : 'neutral'}>{busy ? t.acts[r.id]!.words : does ? 'Alone' : heldWords(r.now)}</Tag>,
        <span key="b" className="ads-row tight ads-i-end">{does && <Button size="sm" variant="danger-outline" heldReason={wait} onClick={() => void stop([r])}>Stop now</Button>}{r.product.enrolled ? <Button size="sm" heldReason={wait} onClick={() => step(r, lower(r))}>{lower(r) === 'ASK' ? 'Ask me' : 'Only watch'}</Button> : <Button size="sm" onClick={() => onOpen(r.product.id)}>Campaigns…</Button>}{r.now.held === 'stopped' && <Button size="sm" heldReason={wait} onClick={() => start(r)}><Play size={13} aria-hidden /> Start again</Button>}</span>] } })} />}
      <div className="ads-row"><span className="ads-sub ads-grow">What it did, with the way back: bids and a whole look for 24 hours, a budget for 7 days.</span><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?maker=brain">What it did</AdsLink></Button></div>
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
