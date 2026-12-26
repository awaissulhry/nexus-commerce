'use client'

/** One shared money: its parts now and what Nexus would set, how it runs, and what it moved. */
import { useState } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../_frame'
import { Table } from '../../_parts/money/Fit'
import { euro, many } from '../../_parts/money/format'
import { allFailed, Review, type Results } from '../../_parts/money/Review'
import { newPress, pressIn, sendPress, stopAll } from '../../_parts/press'
import { NotRead, ReadingLines } from '../../_parts/states'
import { secondsLeft, waitWords, type Queued } from '../../_parts/stopTime'
import { Planned } from '../../_parts/Planned'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { whenSaid } from '../../rules-automation/dayparting/_model/clock'
import { deadWords, HOW, leastOf, MODE, modesOf, onceHeld, restWords, sumOf, dayOf, type Pool, type PoolHistory, type PoolLook, type PoolMode } from './pools'
import { PartsList, TwoColours } from './parts'
import { editHref, ModeReview, partLines } from './PoolsTab'

export function PoolWindow({ pool: p, ids, tab: t0, held, onTab, onGo, onChanged, onClose }: { pool: Pool; ids: readonly string[]; tab: string | null; held: string | null; onTab: (t: string | null) => void; onGo: (key: string) => void; onChanged: () => void; onClose: () => void }) {
  const tab = t0 === 'moves' ? 'moves' : 'parts', look = useRead<PoolLook>(`money-pages/pools/look?key=${encodeURIComponent(p.key)}`), past = useRead<PoolHistory>(tab === 'moves' ? `money-pages/pools/history?key=${encodeURIComponent(p.key)}` : null)
  const [mode, setMode] = useState<PoolMode>(p.mode), [win, setWin] = useState<'mode' | 'once' | null>(null), dead = deadWords(look.data), least = leastOf(p), lines = partLines(p, look.data), moves = lines.filter((l) => l.next != null && l.next !== l.now), wrong = onceHeld(p, look.data, held)
  return <DetailModal open onClose={onClose} title={p.name} subtitle={`${dayOf(p)} a day for ${many(p.campaigns.length, 'campaign')}. ${HOW[p.how].s}`} meta={<><Tag tone={MODE[mode].tone}>{MODE[mode].w}{mode !== p.mode ? ', not saved' : ''}</Tag><Tag>{HOW[p.how].w}</Tag></>} actions={<Button size="sm" asChild><AdsLink href={editHref(p)}>{held ? 'Look at it' : 'Change'}</AdsLink></Button>}
    nav={{ ids: [...ids], current: p.key, onGo, noun: 'shared amount' }} activeTab={tab} onTabChange={(t) => onTab(t === 'parts' ? null : t)} tabs={[{ id: 'parts', label: 'The parts' }, { id: 'moves', label: 'History' }]}
    footer={tab === 'parts' ? <><span className="ads-sub">{MODE[p.mode].says}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={wrong ?? (moves.length ? null : 'The parts are right already')} onClick={() => setWin('once')}>Set these parts once…</Button></> : undefined}>
    {tab === 'parts' ? <div className="ads-col ads-gap">
      {dead && <Banner tone={look.data?.dead === 'off' ? 'info' : 'warning'} title={dead.t}>{dead.why}</Banner>}
      {look.error && !look.data && <NotRead what="What it would share" onRetry={() => void look.again()}>The budgets of now are right.</NotRead>}
      <div className="ads-row"><span className="ads-sub">How it runs</span><SegmentedControl size="sm" ariaLabel="How it runs" value={mode} onChange={(v) => { if (!held) setMode(v as PoolMode) }} options={modesOf(p.system).map((v) => ({ value: v, label: MODE[v].w }))} />{mode !== p.mode && <Button size="sm" variant="tonal" onClick={() => setWin('mode')}>Look and save…</Button>}<span className="ads-grow" /><span className="ads-sub">At most {p.mostPct}% in one step, then {restWords(p.restMinutes)} rest</span></div>
      <TwoColours now={`Now, ${euro(sumOf(p), p.currency)} together`} then={`What Nexus would set, about ${dayOf(p)} together`} /><PartsList parts={lines} />
      {least > p.dayCents ? <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>The lowest budgets together are {euro(least, p.currency)}. That is more than {dayOf(p)}: the sum will be over.</span></span> : <span className="ads-check ok"><Check size={14} aria-hidden /><span>The lowest budgets together are {euro(least, p.currency)}, under {dayOf(p)}. With at most {p.mostPct}% in one step it can take some looks until the sum is right.</span></span>}
      {p.how === 'stock' && <p className="ads-sub">Old stock is counted for the whole market, not for one product. So campaigns of one market get the same part. By product: <Planned why="Today old stock is counted by market" /></p>}
      {p.system === 'across' && <p className="ads-sub">It holds campaigns of two shops. It moves money only when you press; by itself: <Planned why="Nothing moves money between two shops alone today" /></p>}
    </div> : past.error && !past.data ? <NotRead what="Its history" onRetry={() => void past.again()}>It is still there.</NotRead> : !past.data ? <ReadingLines rows={4} label="its history" /> : !past.data.items.length ? <p className="ads-sub">It has not looked yet.</p> : <Table narrow label="History" density="roomy" stackOnPhone columns={['When', 'What', 'By', 'State']} widths={['20%', '50%', '14%', '16%']}
      rows={past.data.items.map((h) => ({ id: h.id, cells: [whenSaid(h.at), h.moves.length ? <span key="m">{h.moves.slice(0, 6).map((m, i) => <span key={i} style={{ display: 'block' }}><b>{m.name}</b>: {euro(m.fromCents, p.currency)} → {euro(m.toCents, p.currency)}</span>)}{h.moves.length > 6 && `and ${h.moves.length - 6} more`}</span> : 'Nothing to move', h.by === 'you' ? 'You' : 'Nexus', <Tag key="t" tone={h.sent ? 'positive' : 'info'}>{h.sent ? 'Sent' : 'Only noted'}</Tag>] }))} />}
    {win === 'mode' && <ModeReview pools={[{ p, to: mode }]} onSent={onChanged} onClose={() => { setWin(null) }} />}
    {win === 'once' && <Once pool={p} moves={moves.map((l) => ({ id: l.id, name: l.name, now: l.now, next: l.next! }))} onSent={() => { onChanged(); void look.again() }} onClose={() => setWin(null)} />}
  </DetailModal>
}

/** One look of the pool, asked for by a person. The server works the parts out again, so what is sent may differ a little from what stands here. */
function Once({ pool: p, moves, onSent, onClose }: { pool: Pool; moves: ReadonlyArray<{ id: string; name: string; now: number; next: number }>; onSent: () => void; onClose: () => void }) {
  const [fixed] = useState(moves), [queue, setQueue] = useState<Queued[]>([]), id = p.key.slice(2), ids = fixed.map((m) => m.id)
  const send = async (): Promise<Results> => {
    const press = newPress(), amazon = p.system === 'amazon', a = await sendPress(amazon ? `/api/advertising/budget-pools/${encodeURIComponent(id)}/rebalance` : `/api/marketing/os/budgets/${encodeURIComponent(id)}/rebalance/apply?force=1`, press, press).catch(() => null)
    if (!a) return allFailed(ids, 'Nexus did not answer. Look at “Who moved it” before you send it again.')
    if (a.known) { onSent(); return Object.fromEntries(ids.map((x) => [x, a.known!])) }
    const body = a.body as { error?: string; reason?: string; applied?: boolean; outcome?: { applied?: { perAllocation?: Array<{ allocationId: string; status: string; error?: string }> } } } | null, went = pressIn(a.body)
    if (a.status >= 400) return allFailed(ids, body?.reason === 'persons_change' ? 'Not sent: a change of yours is on its way to one of them. Try again in a minute.' : body?.error ?? 'Nexus did not take it.')
    if (!amazon && body?.applied === false) return allFailed(ids, body.reason === 'pool dryRun' ? 'Only noted: it is on Watch.' : 'Not sent: it rested too short. Try again later.')
    if (went?.stopAt) setQueue([{ queueId: `press:${went.pressId}`, pressId: went.pressId, stopAt: went.stopAt }])
    emitAdsChange('ads.budget.changed'); onSent()
    const each = new Map(body?.outcome?.applied?.perAllocation?.map((x) => [x.allocationId, x]) ?? []), ok = went?.stopAt ? `Goes in ${waitWords(secondsLeft(went.stopAt, Date.now()))}` : 'On its way'
    return Object.fromEntries(ids.map((x) => { const r = each.get(x); return [x, r?.status === 'FAILED' ? { ok: false, words: r.error ?? 'Not sent' } : { ok: true, words: ok }] }))
  }
  return <Review title="Set these parts once" saveLabel={`Send ${fixed.length}`} summary={`${dayOf(p)} a day, shared again now. The parts are worked out once more when you send.`} changes={fixed.map((m) => ({ id: m.id, where: m.name, what: 'Budget a day', now: euro(m.now, p.currency), next: euro(m.next, p.currency) }))} send={send} queued={queue}
    back={queue.length ? async () => { const s = [...(await stopAll(queue)).values()][0]; emitAdsChange('ads.budget.changed'); onSent(); return Object.fromEntries(ids.map((x) => [x, s?.ok ? { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' } : { ok: false, words: s?.words ?? 'It has gone already. Take it back under “Who moved it”' }])) } : null} onClose={onClose} />
}
