'use client'

/** The small windows of the Hourly bids list. Each says first what changes, then does it once, and says what came of it. */
import { Fragment, useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import { Button, Checkbox, Input, RadioCard, Skeleton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { NotRead } from '../../../_parts/states'
import { Steady } from '../../../_parts/Steady'
import { notSponsoredSentence, readSaveAnswer } from '../_model/planSave'
import { emitAdsChange } from '../../_shared/adsBus'
import type { LiveOrphanList, LiveOrphanRelease } from '../_model/lowBids'
import { call, useRead } from '../_data/api'
import { acosOf, cents, type Board, type CampaignRow, type Plan } from '../_data/board'
import { pricesOf } from '../_data/plan'
import { whenSaid } from '../_model/clock'
import { clickCosts, levelIn, type Level } from '../_model/levels'
import { CHANGE_NEEDS_MONEY } from '../../../_shared/whole'
import { draftOf, hidesValues, planBody } from '../_model/planDraft'
import { at, changedHours, DAYS, paintSpots, spotsToText, spotWindows, spotWords } from '../_model/week'
import { WeekMini } from './bits'
import { weekSaid } from './TemplatesWindow'
import { NotDone } from '../../../_parts/NotDone'

const NEW_PLAN = '/marketing/ads/rules-automation/dayparting/new'
const n = (count: number, one: string) => `${count.toLocaleString('en-GB')} ${count === 1 ? one : `${one}s`}`
export type Said = { tone: 'success' | 'warning' | 'danger'; title: string; words?: string; again?: { id: string; name: string } }
/** `rank-release.service.ts`: what a plan that stops, or loses a campaign, gave back. */
export interface Release { restored: number; keptByOthers: number; failed: number; deferred: number; deferredWhy: string | null; writes: number }
/** "Nexus gave back 214 bids in 5 campaigns. The place % stays as it was last." */
export function releaseWords(r: Release | null | undefined): { ok: boolean; words: string } {
  if (!r) return { ok: true, words: 'No bid was held low. The place % stays as it was last.' }
  if (r.deferred) return { ok: false, words: `${n(r.deferred, 'campaign')} still ${r.deferred === 1 ? 'holds' : 'hold'} low bids: ${r.deferredWhy ?? 'Nexus is stopped'}. You find them in “Bids still held low”.` }
  if (r.failed) return { ok: false, words: `Nexus gave back ${n(r.writes, 'bid')}, but not all: ${n(r.failed, 'campaign')} did not finish. You find ${r.failed === 1 ? 'it' : 'them'} in “Bids still held low”.` }
  return { ok: true, words: `${r.restored ? `Nexus gave back ${n(r.writes, 'bid')} in ${n(r.restored, 'campaign')}.` : 'No bid was held low.'} The place % stays as it was last.${r.keptByOthers ? ` ${n(r.keptByOthers, 'campaign')} stay low because of another stop.` : ''}` }
}

/** The hours picked in the map → a plan. */
export function AddWindow({ spots, level, plans, levels, onClose, onDone }: { spots: ReadonlySet<string>; level: Level; plans: readonly Plan[]; levels: readonly Level[]; onClose: () => void; onDone: (s: Said) => void }) {
  const router = useRouter(), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const list = plans.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())), [to, setTo] = useState(plans[0]?.id ?? ''), p = plans.find((x) => x.id === to)
  const after = p ? paintSpots(p.week, spots, level.key) : null
  const full = (w: string[][], rest: string) => w.map((r) => r.map((k) => k || rest)), changes = p && after ? changedHours(full(p.week, p.rest), full(after, p.rest)) : 0
  const from = p ? [...new Set([...spots].map((s) => { const [d, h] = s.split('-').map(Number); return at(p.week, p.rest, d!, h!) }).filter((k) => k !== level.key))].map((k) => levelIn(levels, k)) : []
  const prices = p ? pricesOf({ currencies: p.sums.currency ? [p.sums.currency] : [], middleBidCents: p.middleBid }) : { normal: null, money: null }, was = Math.max(0, ...from.map((l) => clickCosts(l, prices.normal ?? 0)))
  const save = async () => {
    setBusy(true); setError('')
    const res = await call('POST', `rank-schedule-groups/${to}/merge-windows`, { windows: spotWindows(spots, level.key) })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    emitAdsChange('ads.schedule.changed')
    onDone({ tone: 'success', title: `${n(changes, 'hour')} of “${p!.name}” ${changes === 1 ? 'is' : 'are'} “${level.name}” now`, words: p!.on ? 'It starts within 15 minutes. To take it back, open the plan and go to Versions.' : 'The plan is off: the hours are saved, nothing is set.' }); onClose()
  }
  return (
    <Modal open onClose={onClose} busy={busy} size="xl" title={`Put ${n(spots.size, 'hour')} in a plan`} subtitle={`${spotWords(spots)} as “${level.name}”.`}
      footer={<><span className="ads-sub">{p?.on ? 'Starts within 15 minutes. You can take it back.' : 'You can take it back.'}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={!p ? 'Choose a plan' : !changes ? 'The plan holds this level in these hours already' : null} onClick={() => void save()}>Put in the plan</Button></>}>
      <div className="ads-col ads-gap">
        {error && <NotDone title="Not saved" words={error} />}
        <div className="ads-pickplan">
          <div className="ads-col" role="radiogroup" aria-label="Plan">
            {plans.length > 6 && <Input size="sm" type="search" leadingIcon={<Search size={14} />} placeholder="Search plans" aria-label="Search plans" value={q} onChange={(e) => setQ(e.target.value)} />}
            {list.map((x) => <RadioCard key={x.id} name="put-in" checked={to === x.id} selected={to === x.id} onChange={() => setTo(x.id)} title={x.name} description={x.on ? n(x.size, 'campaign') : 'Off: the hours are saved, nothing is set'} />)}
            {!plans.length && <p className="ads-sub">No plan yet.</p>}
            <Button size="sm" onClick={() => router.push(`${NEW_PLAN}?hours=${spotsToText(spots)}&level=${encodeURIComponent(level.key)}`)}><Plus size={13} aria-hidden /> New plan with these hours</Button>
          </div>
          {p && after && (
            <div className="ads-col ads-gap">
              <div><div className="ads-h">Before</div><WeekMini size="lg" week={p.week} rest={p.rest} levels={levels} label={`Before. ${weekSaid(p.week, p.rest, levels)}`} /></div>
              <div><div className="ads-h">After</div><WeekMini size="lg" week={after} rest={p.rest} levels={levels} label={`After. ${weekSaid(after, p.rest, levels)}`} /></div>
              {changes ? <p className="ads-sub"><b>{n(changes, 'hour')} {changes === 1 ? 'changes' : 'change'}</b>: {from.length === 1 ? from[0]!.name : `${from.length} levels`} → {level.name}.{prices.money && prices.normal != null && from.length > 0 && ` A click then costs about ${prices.money(clickCosts(level, prices.normal))} and not ${prices.money(was)}.`}</p>
                : <p className="ads-sub"><b>Nothing changes</b>: this plan holds this level in these hours already.</p>}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

interface Without { windowDays: number; total: number; more: number; items: Array<{ id: string; name: string; marketplace: string | null; currency: string | null; status: string; spendCents?: number; salesCents?: number; nightSpendCents?: number; nightOrders: number }>; beside: { withPlan: number; planOff: number; brands: number; display: number; archived: number } }
async function addTo(plan: Plan, ids: readonly string[]): Promise<Said> {
  const res = await call('POST', `rank-schedule-groups/${plan.id}/campaigns`, { campaignIds: ids }), a = readSaveAnswer(res.body)
  if (!res.ok) return { tone: 'danger', title: 'Not added', words: res.error }
  emitAdsChange('ads.schedule.changed')
  return { tone: a.leftOut.length ? 'warning' : 'success', title: `${n(a.added ?? ids.length, 'campaign')} added to “${plan.name}”`, words: [plan.on ? 'They follow it within 15 minutes.' : 'The plan is off, so nothing is set yet.', notSponsoredSentence(a.leftOut)].filter(Boolean).join(' ') }
}
/** The campaigns no plan holds, biggest spenders first. */
export function NoPlanWindow({ markets, plans, onClose, onDone }: { markets: readonly string[] | null; plans: readonly Plan[]; onClose: () => void; onDone: (s: Said) => void }) {
  const router = useRouter(), read = useRead<Without>(`hourly-plans/without?limit=500${markets ? `&markets=${markets.join(',')}` : ''}`), w = read.data
  const [picks, setPicks] = useState<readonly string[] | null>(null), [many, setMany] = useState(8), [to, setTo] = useState(plans[0]?.id ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const yes = picks ?? (w?.items ?? []).slice(0, 3).map((i) => i.id), plan = plans.find((p) => p.id === to)
  const add = async () => { setBusy(true); const s = await addTo(plan!, yes); setBusy(false); if (s.tone === 'danger') setError(s.words ?? ''); else { onDone(s); onClose() } }
  const b = w?.beside, beside = b ? [b.planOff && `${b.planOff} in a plan that is off`, (b.brands || b.display) && `${[b.brands && `${b.brands} Sponsored Brands`, b.display && `${b.display} Display`].filter(Boolean).join(' and ')} campaigns, which cannot have a plan`, b.archived && `${b.archived} archived`].filter(Boolean).join(' · ') : ''
  return (
    <Modal open onClose={onClose} busy={busy} size="xl" title={w ? `${n(w.total, 'campaign')} ${w.total === 1 ? 'has' : 'have'} no plan` : 'Campaigns without a plan'} subtitle="They pay the same price at 3 in the night and at 9 in the evening. Biggest spenders first."
      footer={<>{plans.length > 0 && <Listbox width={250} searchable ariaLabel="Plan" value={to} onChange={setTo} options={plans.map((p) => ({ value: p.id, label: p.name }))} />}<span className="ads-grow" /><Button heldReason={yes.length ? null : 'Pick at least one campaign'} onClick={() => router.push(`${NEW_PLAN}?campaigns=${yes.join(',')}`)}>New plan with {yes.length}…</Button>{plans.length > 0 && <Button variant="primary" heldReason={yes.length ? null : 'Pick at least one campaign'} onClick={() => void add()}>Add {yes.length} to this plan</Button>}</>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not added">{error}</Banner>}
        {!w ? (read.error ? <NotRead what="The campaigns" onRetry={() => void read.again()} /> : <div className="ads-col" role="status" aria-label="Reading the campaigns">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={36} />)}</div>)
          : !w.items.length ? <EmptyState title="Every campaign has a plan" description="Nothing to do here." />
          : (
            <SummaryTable label="Without a plan" density="roomy" stackOnPhone columns={['Pick', 'Campaign', `Spend ${w.windowDays} d`, 'ACoS', 'Spent 01:00–06:00', 'Orders then']} widths={['52px', '38%', '14%', '12%', '19%', '13%']} align={[undefined, undefined, 'right', 'right', 'right', 'right']}
              rows={w.items.slice(0, many).map((c) => { const a = acosOf({ spend: c.spendCents ?? null, sales: c.salesCents ?? null }); return { id: c.id, cells: [
                <Checkbox key="c" checked={yes.includes(c.id)} aria-label={`Pick ${c.name}`} onChange={(e) => setPicks(e.target.checked ? [...yes, c.id] : yes.filter((x) => x !== c.id))} />, <b key="b">{c.name}</b>, cents(c.spendCents, c.currency, 0), a == null ? '–' : `${Math.round(a)}%`, cents(c.nightSpendCents, c.currency, 0), c.nightOrders] } })} />
          )}
        {w && w.items.length > many && <div className="ads-row"><Button size="sm" onClick={() => setMany(many + 25)}>Show {Math.min(25, w.items.length - many)} more</Button><span className="ads-small ads-sub">{(w.total - many).toLocaleString('en-GB')} more below these {many}.</span></div>}
        {beside && <p className="ads-small ads-sub">Also without hours: {beside}.</p>}
      </div>
    </Modal>
  )
}
/** Campaigns ticked in the list → a plan. */
export function PutInPlan({ rows, plans, onClose, onDone }: { rows: readonly CampaignRow[]; plans: readonly Plan[]; onClose: () => void; onDone: (s: Said) => void }) {
  const router = useRouter(), [to, setTo] = useState(plans[0]?.id ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(''), plan = plans.find((p) => p.id === to)
  const fresh = rows.filter((r) => r.plan?.id !== to), move = fresh.filter((r) => r.plan)
  const add = async () => { setBusy(true); const s = await addTo(plan!, fresh.map((r) => r.id)); setBusy(false); if (s.tone === 'danger') setError(s.words ?? ''); else { onDone(s); onClose() } }
  return (
    <Modal open onClose={onClose} busy={busy} size="md" title={`Add ${n(rows.length, 'campaign')} to a plan`} subtitle="They follow its week from then on."
      footer={<><Button onClick={() => router.push(`${NEW_PLAN}?campaigns=${rows.map((r) => r.id).join(',')}`)}><Plus size={13} aria-hidden /> New plan with {rows.length}…</Button><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={!plan ? 'Choose a plan' : !fresh.length ? 'They are all in this plan' : null} onClick={() => void add()}>Add {fresh.length || ''}</Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not added">{error}</Banner>}
        {plans.length ? <Field label="Plan"><Listbox width="100%" searchable ariaLabel="Plan" value={to} onChange={setTo} options={plans.map((p) => ({ value: p.id, label: p.name, note: p.on ? n(p.size, 'campaign') : 'Off: nothing is set yet' }))} /></Field> : <p className="ads-sub">No plan yet. Make a new one with these campaigns.</p>}
        {move.length > 0 && <Banner tone="warning" title={`${move.length === 1 ? '1 campaign leaves' : `${move.length} campaigns leave`} another plan`}>{move.slice(0, 3).map((r) => `“${r.c.name}” is in “${r.plan!.name}”`).join(', ')}{move.length > 3 && `, and ${move.length - 3} more`}. A campaign can be in one plan only.</Banner>}
      </div>
    </Modal>
  )
}
/** Campaigns leave their plans: each plan is saved without them, and their low bids come back. */
export function TakeOut({ rows, onClose, onDone }: { rows: readonly CampaignRow[]; onClose: () => void; onDone: (s: Said) => void }) {
  const seesMoney = usePermission('financials.adspend.view'), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const by = useMemo(() => { const m = new Map<string, { plan: Plan; out: CampaignRow[] }>(); for (const r of rows) if (r.plan) m.set(r.plan.id, { plan: r.plan, out: [...(m.get(r.plan.id)?.out ?? []), r] }); return [...m.values()] }, [rows])
  const whole = by.filter((x) => x.plan.stored.portfolioId), can = by.filter((x) => !x.plan.stored.portfolioId), out = can.reduce((a, x) => a + x.out.length, 0)
  const run = async () => {
    setBusy(true); setError('')
    const failed: string[] = []
    for (const { plan, out: gone } of can) {
      const off = new Set(gone.map((r) => r.id)), d = draftOf(plan.stored)
      const res = await call('PATCH', `rank-schedule-groups/${plan.id}`, planBody(plan.stored, { ...d, campaignIds: d.campaignIds.filter((id) => !off.has(id)), campaignOwn: Object.fromEntries(Object.entries(d.campaignOwn).filter(([id]) => !off.has(id))) }))
      if (!res.ok) failed.push(`${plan.name}: ${res.error}`)
    }
    emitAdsChange('ads.schedule.changed'); setBusy(false)
    if (failed.length) { setError(failed.join(' · ')); return }
    onDone({ tone: 'success', title: `${n(out, 'campaign')} taken out`, words: 'Their low bids go back to your own. The place % stays as it was last.' }); onClose()
  }
  return (
    <Modal open onClose={onClose} busy={busy} size="md" title={`Take ${n(out, 'campaign')} out of ${can.length === 1 ? `“${can[0]!.plan.name}”` : 'their plans'}?`} subtitle="They run with your own bids then, the same in every hour."
      footer={<><span className="ads-grow" /><Button onClick={onClose}>Keep them</Button><Button variant="primary" heldReason={!out ? 'None of them can be taken out here' : can.some((x) => hidesValues(x.plan.stored, seesMoney)) ? CHANGE_NEEDS_MONEY : null} onClick={() => void run()}>Take out {out || ''}</Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not everything was saved">{error}</Banner>}
        {whole.map(({ plan }) => <Banner key={plan.id} tone="info" title={`“${plan.name}” holds a whole portfolio`}>One campaign alone cannot leave it. Open the plan and choose “None, I pick campaigns” first.</Banner>)}
        {can.some((x) => x.plan.size === x.out.length) && <Banner tone="warning">A plan without campaigns stays in the list and does nothing.</Banner>}
        <p className="ads-sub">Every bid the plan holds low goes back to your own value.</p>
      </div>
    </Modal>
  )
}

interface Integrity { clean: boolean; issues: number; emptyGroups: Array<{ id: string; name: string }>; doubleHeld: Array<{ campaignId: string; schedules: number }>; ungrouped: Array<{ id: string; campaignId: string; enabled: boolean }>; archivedHolding: Array<{ scheduleId: string; campaignId: string; campaignName: string | null }>; missingCampaign: Array<{ scheduleId: string; campaignId: string }> }
/** Bids an old plan left low, given back by a person; and what else stands wrong in the plans. */
export function LowWindow({ board, onClose, onDone, onOpen }: { board: Board; onClose: () => void; onDone: (s: Said) => void; onOpen: (planId: string) => void }) {
  const router = useRouter(), read = useRead<LiveOrphanList>('rank-release/enabled-orphans'), fix = useRead<Integrity>('rank-schedule-groups/integrity')
  const phone = useCardList(), items = read.data?.items ?? [], [picks, setPicks] = useState<readonly string[] | null>(null), [see, setSee] = useState<string | null>(null), [ok, setOk] = useState(false), [all, setAll] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const yes = picks ?? items.map((i) => i.campaignId), wait = read.data?.waitWhy ?? null, open = see ?? items[0]?.campaignId ?? null, nameOf = (id: string) => board.campaigns.find((c) => c.id === id)?.name ?? id
  const currency = (id: string) => board.campaigns.find((c) => c.id === id)?.currency ?? null
  // The server leaves a bid out for who may not see the money of the ads.
  const bidWords = (v: number | undefined, id: string) => (v === undefined ? 'Hidden' : cents(v, currency(id)))
  const give = async () => {
    setBusy(true); setError('')
    const bad: string[] = []
    let bids = 0
    for (const id of yes) {
      const res = await call<LiveOrphanRelease>('POST', `rank-release/enabled-orphans/${id}/release`, {}), r = res.body
      if (res.ok && r?.outcome === 'restored') bids += r.writes
      else if (!res.ok || r?.outcome === 'failed' || r?.outcome === 'deferred') bad.push(`${nameOf(id)}: ${!res.ok ? res.error : r?.outcome === 'deferred' ? r.deferredWhy ?? 'it must wait' : 'not every bid went back, try again'}`)
    }
    emitAdsChange('ads.bid.changed'); setBusy(false); void read.again()
    if (bad.length) { setError(bad.join(' · ')); return }
    onDone({ tone: 'success', title: `${n(bids, 'bid')} in ${n(yes.length, 'campaign')} ${bids === 1 ? 'goes' : 'go'} back to your own value`, words: 'Amazon has them in a few minutes. These ads spend again.' }); onClose()
  }
  const drop = async (scheduleId: string) => { setBusy(true); setError(''); const res = await call('DELETE', `schedules/${scheduleId}`); setBusy(false); if (!res.ok) setError(res.error); else { emitAdsChange('ads.schedule.changed'); void fix.again() } }
  const f = fix.data
  const wrong = f ? [
    ...f.emptyGroups.map((g) => ({ id: g.id, cells: ['Plan without campaigns: it can do nothing', <b key="b">{g.name}</b>, <Button key="x" size="sm" onClick={() => router.push(`${NEW_PLAN}?plan=${g.id}`)}>Add campaigns…</Button>] })),
    ...f.doubleHeld.map((d) => ({ id: `d${d.campaignId}`, cells: ['In two plans: the newest one sets it', <b key="b">{nameOf(d.campaignId)}</b>, <Button key="x" size="sm" onClick={() => { const p = board.plans.find((x) => x.campaignIds.includes(d.campaignId)); if (p) onOpen(p.id) }}>Look at it</Button>] })),
    ...f.archivedHolding.map((a) => ({ id: a.scheduleId, cells: ['Archived campaign still in a plan', <b key="b">{a.campaignName ?? a.campaignId}</b>, <Button key="x" size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void drop(a.scheduleId)}>Take it out</Button>] })),
    ...f.missingCampaign.map((a) => ({ id: a.scheduleId, cells: ['A campaign that is not there any more', <span key="b" className="ads-muted">{a.campaignId}</span>, <Button key="x" size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void drop(a.scheduleId)}>Take it out</Button>] })),
    ...(f.ungrouped.length ? [{ id: 'alone', cells: [`${n(f.ungrouped.length, 'campaign')} with hours of ${f.ungrouped.length === 1 ? 'its' : 'their'} own, in no plan of this list`, <b key="b">{f.ungrouped.slice(0, 2).map((u) => nameOf(u.campaignId)).join(', ')}{f.ungrouped.length > 2 && ` and ${f.ungrouped.length - 2} more`}</b>, <Button key="x" size="sm" onClick={() => router.push(`${NEW_PLAN}?campaigns=${f.ungrouped.map((u) => u.campaignId).join(',')}`)}>Put them in a plan…</Button>] }] : []),
  ] : []
  return (
    <Modal open onClose={onClose} busy={busy} size="xl" title={!read.data ? 'Bids still held low' : items.length ? `${items.length === 1 ? '1 campaign still holds' : `${items.length} campaigns still hold`} very low bids` : 'No bid is held low by mistake'} subtitle={items.length ? 'An old plan put their bids down, and it does not hold them any more. Nexus does not raise bids of a running campaign alone, so you decide.' : 'All bids are your own, or a plan of today holds them.'}
      footer={items.length ? <><Checkbox checked={ok} onChange={(e) => setOk(e.target.checked)} label="I understand: these ads will spend again" /><span className="ads-grow" /><Button onClick={onClose}>Not now</Button><Button variant="primary" heldReason={wait ? `It must wait: ${wait}` : !yes.length ? 'Pick at least one campaign' : !ok ? 'Tick “I understand” first' : null} onClick={() => void give()}><span>Give back the bids of <Steady n={yes.length} most={items.length} /></span></Button></> : <><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not everything is done">{error}</Banner>}
        {wait && items.length > 0 && <Banner tone="warning" title="It must wait">{wait[0]!.toUpperCase()}{wait.slice(1)}. A bid that goes up now would be refused. Press Start first.</Banner>}
        {!read.data ? (read.error ? <NotRead what="The low bids" onRetry={() => void read.again()} /> : <Skeleton height={60} />) : items.map((l) => (
          <div className="ads-lowrow" key={l.campaignId}>
            <div className="ads-row"><Checkbox checked={yes.includes(l.campaignId)} onChange={(e) => setPicks(e.target.checked ? [...yes, l.campaignId] : yes.filter((x) => x !== l.campaignId))} label={<b>{l.name}</b>} /><span className="ads-sub" title={l.reasons.join('; ')}>{l.floor ? 'Put down by an old hourly plan' : 'Changed by an old hourly plan'}</span><span className="ads-grow" />{l.floor && <span className="ads-sub">Low since {whenSaid(l.floor.since)}</span>}<Button size="sm" aria-expanded={open === l.campaignId} onClick={() => setSee(open === l.campaignId ? '' : l.campaignId)}>{open === l.campaignId ? 'Hide the bids' : `See the ${n(l.bids.length, 'bid')}`}</Button></div>
            {open === l.campaignId && <SummaryTable label={`Bids of ${l.name}`} columns={['Bid of', 'Now', 'Goes back to']} widths={phone ? ['46%', '22%', '32%'] : undefined} align={[undefined, 'right', 'right']} rows={l.bids.slice(0, all ? undefined : 8).map((b) => ({ id: b.id, cells: [b.kind === 'ad-group' ? `Standard bid of ${b.label}` : <Fragment key="n">{/^\S{1,14}$/.test(b.label) ? <span className="ads-keep">{b.label}</span> : b.label} · {b.adGroup}</Fragment>, bidWords(b.currentCents, l.campaignId), <b key="b">{bidWords(b.backCents, l.campaignId)}</b>] }))} />}
            {open === l.campaignId && l.bids.length > 8 && <Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${l.bids.length} bids`}</Button>}
          </div>
        ))}
        <div className="ads-h">Other things to repair</div>
        {!f ? (fix.error ? <NotRead what="The check of the plans" onRetry={() => void fix.again()} /> : <Skeleton height={40} />) : wrong.length ? <SummaryTable label="Things to repair" density="roomy" stackOnPhone columns={['What', 'Where', '']} widths={['44%', '34%', '22%']} rows={wrong} /> : <p className="ads-sub">Nothing. Every plan has campaigns, and every campaign is in one plan at most.</p>}
      </div>
    </Modal>
  )
}

interface Preview { campaigns: number; restore: number; bids: number; keptByOthers: number; waitWhy: string | null; items: Array<{ campaignId: string; name: string; placements: { top: number; rest: number; product: number } }> }
/** One plan or several go. What it says comes from the server: which bids come back, and what stays. */
export function DeleteWindow({ plans, onClose, onDone, onTemplate }: { plans: readonly Plan[]; onClose: () => void; onDone: (s: Said) => void; onTemplate: (planId: string) => void }) {
  const one = plans.length === 1 ? plans[0]! : null, look = useRead<Preview>(one ? `rank-schedule-groups/${one.id}/release-preview` : null), p = look.data
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), camps = plans.reduce((a, x) => a + x.size, 0), days = plans.reduce((a, x) => a + x.special.length, 0)
  const run = async () => {
    setBusy(true); setError('')
    const failed: string[] = [], all: Release = { restored: 0, keptByOthers: 0, failed: 0, deferred: 0, deferredWhy: null, writes: 0 }
    for (const x of plans) {
      const res = await call<{ release?: Release }>('DELETE', `rank-schedule-groups/${x.id}`), r = res.body?.release
      if (!res.ok) failed.push(`${x.name}: ${res.error}`)
      if (r) { all.restored += r.restored; all.keptByOthers += r.keptByOthers; all.failed += r.failed; all.deferred += r.deferred; all.writes += r.writes; all.deferredWhy ??= r.deferredWhy }
    }
    emitAdsChange('ads.schedule.changed'); setBusy(false)
    if (failed.length) { setError(failed.join(' · ')); return }
    const w = releaseWords(all)
    onDone({ tone: w.ok ? 'success' : 'warning', title: one ? `“${one.name}” is deleted` : `${plans.length} plans are deleted`, words: w.words }); onClose()
  }
  const tops = p ? [...new Set(p.items.map((i) => i.placements.top))] : [], places = p?.items.some((i) => i.placements.top || i.placements.rest || i.placements.product)
  return (
    <Modal open onClose={onClose} busy={busy} size="md" title={one ? `Delete “${one.name}”?` : `Delete ${plans.length} plans?`} subtitle={camps ? `${n(camps, 'campaign')} ${camps === 1 ? 'loses its plan' : `lose their ${one ? 'plan' : 'plans'}`}.` : 'No campaign is in it.'}
      footer={<>{one && <Button onClick={() => onTemplate(one.id)}>Save its week as template first…</Button>}<span className="ads-grow" /><Button onClick={onClose}>Keep it</Button><Button variant="danger" onClick={() => void run()}>Delete the {one ? 'plan' : 'plans'}</Button></>}>
      <div className="ads-col ads-gap">
        {error && <Banner tone="danger" title="Not everything is deleted">{error}</Banner>}
        <SummaryTable label="What happens" density="roomy" align={['left', 'left']} widths={['26%', '74%']} columns={['What', 'After you delete']} rows={[
          { id: 'bids', cells: ['Bids', p?.waitWhy && p.restore ? <span key="a">{n(p.bids, 'bid')} in {n(p.restore, 'campaign')} {p.bids === 1 ? 'stays' : 'stay'} low for now, because {p.waitWhy}.</span> : p && !p.restore ? 'No bid is held low now. All stay as they are.' : <span key="a"><b>Every bid goes back</b> to your own value{p ? `, ${n(p.bids, 'bid')} in ${n(p.restore, 'campaign')}` : ', in all campaigns'}.</span>] },
          { id: 'places', cells: ['Places', p && !places ? 'All stay at 0%.' : `${p && tops.length === 1 ? `Top of search stays at +${tops[0]}%, as in this hour.` : 'The place % stays as in this hour.'} Nexus does not know what was there before.`] },
          { id: 'days', cells: ['Special days', days ? `${n(days, 'special day')} ${days === 1 ? 'is' : 'are'} deleted too.` : 'It has none.'] },
          { id: 'stopped', cells: ['If Nexus is stopped', 'Low bids wait in the tile “Bids still held low”. You give them back there.'] },
        ]} />
      </div>
    </Modal>
  )
}

export function RenameWindow({ plan, plans, onClose, onDone }: { plan: Plan; plans: readonly Plan[]; onClose: () => void; onDone: (s: Said) => void }) {
  const [name, setName] = useState(plan.name), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const twin = plans.some((p) => p.id !== plan.id && p.name.trim().toLowerCase() === name.trim().toLowerCase()), held = !name.trim() ? 'Give the plan a name' : name.trim() === plan.name ? 'It has this name already' : twin ? 'This name is used already' : null
  const save = async () => {
    if (held) return
    setBusy(true); setError('')
    const res = await call('PATCH', `rank-schedule-groups/${plan.id}`, { name: name.trim() })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    emitAdsChange('ads.schedule.changed'); onDone({ tone: 'success', title: `The plan is “${name.trim()}” now` }); onClose()
  }
  return (
    <Modal open onClose={onClose} busy={busy} size="sm" title="Another name for this plan" subtitle="Only the name changes." footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save the name</Button></>}>
      <Field label="Plan name" error={error || (twin ? 'You have a plan with this name' : undefined)}><Input value={name} maxLength={120} autoFocus onChange={(e) => { setName(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field>
    </Modal>
  )
}

/** What a plan does first when it is switched on: "Tonight from 00:00 to 07:00 their bids go to €0.02 and come back at 07:00." */
export function firstLow(p: Plan): string {
  for (let i = 0; i < 168; i++) {
    const h = p.now.hour + i, day = (p.now.day + Math.floor(h / 24)) % 7, l = levelIn(p.levels, at(p.week, p.rest, day, h % 24))
    if (!l.low) continue
    let to = i
    while (to < i + 168 && levelIn(p.levels, at(p.week, p.rest, (p.now.day + Math.floor((p.now.hour + to) / 24)) % 7, (p.now.hour + to) % 24)).low) to++
    const hh = (x: number) => `${String(((p.now.hour + x) % 24 + 24) % 24).padStart(2, '0')}:00`, when = i === 0 ? 'Now' : h < 24 ? 'Today' : h < 30 ? 'Tonight' : h < 48 ? 'Tomorrow' : DAYS[day]
    return to - i >= 168 ? 'Their bids are low in every hour of the week.' : `${when} ${i === 0 ? 'until' : `from ${hh(i)} to`} ${hh(to)} their bids go to ${p.sums.currency ? cents(l.floorCents, p.sums.currency) : 'the lowest bid'}, and come back at ${hh(to)}.`
  }
  return 'No hour of its week has low bids.'
}
