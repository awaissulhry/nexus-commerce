'use client'

/** One plan with everything about it: its week, the next 24 hours, what it did, its campaigns, its special days, its versions. */
import { useMemo, useState, type ReactNode } from 'react'
import { Copy, Pencil, Undo2 } from 'lucide-react'
import { Banner, Listbox, MetricStrip, Modal, Sparkline, SummaryTable } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { askedBack } from '../../../_shared/askedBack'
import { normalBackWords } from '../../../_shared/normalBack'
import { plainWords } from '../../../_shared/serverWords'
import { CHANGE_NEEDS_MONEY } from '../../../_shared/whole'
import { hidesValues } from '../_model/planDraft'
import { AdsLink } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Table } from '../../../_parts/Table'
import { fmtChangeMove } from '../../../_shared/changeValue'
import { emitAdsChange } from '../../_shared/adsBus'
import { call, useRead } from '../_data/api'
import { acosOf, cents, levelNow, moneyIn, statusOf, type Board, type CampaignRow, type Plan } from '../_data/board'
import { pricesOf, type Touch, type Writes } from '../_data/plan'
import { clockOf, daySaid, whenSaid } from '../_model/clock'
import { addUp, bestOf, hourCell, hourGrid, shareIn } from '../_model/hourNumbers'
import { clickCosts, isLow, levelIn, levelOf, levelSays, levelShort, nameInText, ownWords, priceWords, pushes, withOwn, type LevelRow } from '../_model/levels'
import { oneLevel, type SpecialDraft } from '../_model/special'
import { at, engineDayBegins, hh, HOURS, levelThatRuns, lostLowHours, whenWords, type Week } from '../_model/week'
import type { PlanTab } from '../_model/address'
import { Lv } from './bits'
import { InWords } from './PlanLive'
import { SpecialWindow } from './SpecialWindow'
import { Versions } from './Versions'
import { WeekPainter, type Bars } from './WeekPainter'
import { NotDone } from '../../../_parts/NotDone'

export const planPage = (id: string) => `/marketing/ads/rules-automation/dayparting/new?plan=${encodeURIComponent(id)}`
export interface PlanWindowProps {
  plan: Plan; board: Board; rows: readonly LevelRow[]; campaigns: readonly CampaignRow[]
  writes: Writes | null
  tab: PlanTab; onTab: (t: PlanTab) => void
  nav: { ids: string[]; onGo: (id: string) => void }
  may: boolean
  onClose: () => void; onChanged: () => void
  onCopy: () => void; onEdit: () => void
}

export function PlanWindow({ plan: p, board, rows, campaigns, writes, tab, onTab, nav, may, onClose, onChanged, onCopy, onEdit }: PlanWindowProps) {
  const mine = useMemo(() => campaigns.filter((c) => c.plan?.id === p.id), [campaigns, p.id])
  const touch = useRead<Touch>('hourly-plans/touch', { body: { campaignIds: p.stored.campaignIds, timezone: p.timezone }, keep: false })
  const events = useRead<{ items: Array<SpecialDraft & { id: string }> }>(`rank-schedule-groups/${p.id}/events`, { keep: false })
  const specials = events.data?.items ?? [], now = levelNow(p)
  return (
    <DetailModal open onClose={onClose} title={p.name}
      subtitle={!p.on ? 'Off: it sets nothing.' : <span className="ads-any">Now: {nameInText(now.name)}.{p.next && <> Then {nameInText(levelIn(p.levels, p.next.key || p.rest).name)} at {whenWords(p.now, p.next)}.</>}</span>}
      meta={<><Tag tone={p.on ? 'positive' : 'neutral'}>{p.on ? 'Auto' : 'Off'}</Tag>{p.markets.map((m) => <Tag key={m}>{m}</Tag>)}<Tag>{p.size} {p.size === 1 ? 'campaign' : 'campaigns'}</Tag></>}
      actions={<><Button size="sm" heldReason={may ? null : 'You may look, not change'} onClick={onCopy}><Copy size={13} aria-hidden /> Copy</Button><Button size="sm" variant="primary" onClick={onEdit}><Pencil size={13} aria-hidden /> {may ? 'Change the plan' : 'Look at the plan'}</Button></>}
      nav={{ ids: nav.ids, current: p.id, onGo: nav.onGo, noun: 'plan' }} activeTab={tab} onTabChange={(t) => onTab(t as PlanTab)}
      tabs={[{ id: 'week', label: 'The week' }, { id: 'next', label: 'Next 24 hours' }, { id: 'did', label: 'What it did' }, { id: 'camps', label: 'Campaigns', count: p.size }, { id: 'special', label: 'Special days', count: events.data ? specials.length || undefined : p.special.length || undefined }, { id: 'versions', label: 'Versions' }]}>
      {tab === 'week' && <WeekTab p={p} touch={touch.data} writes={writes} mine={mine} onEdit={onEdit} onTab={onTab} />}
      {tab === 'next' && <NextTab p={p} touch={touch.data} mine={mine} />}
      {tab === 'did' && <DidTab p={p} mine={mine} may={may} onChanged={onChanged} />}
      {tab === 'camps' && <CampsTab p={p} mine={mine} board={board} rows={rows} may={may} onChanged={onChanged} />}
      {tab === 'special' && (events.data ? <SpecialTab p={p} touch={touch.data} specials={specials} may={may} onChanged={() => { void events.again(); onChanged() }} /> : events.error ? <NotRead what="The special days" onRetry={() => void events.again()} /> : <Lines />)}
      {tab === 'versions' && <Versions planId={p.id} levels={p.levels} timezone={p.timezone} held={may ? null : 'You may look, not change'} onBack={onChanged} />}
    </DetailModal>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={34} /><Skeleton height={34} /><Skeleton height={34} /></div>

function WeekTab({ p, touch, writes, mine, onEdit, onTab }: { p: Plan; touch: Touch | null; writes: Writes | null; mine: readonly CampaignRow[]; onEdit: () => void; onTab: (t: PlanTab) => void }) {
  const prices = pricesOf(touch), s = p.sums, acos = acosOf(s), refused = mine.find((c) => c.c.today.refusedAt)
  const grid = useMemo(() => hourGrid(touch?.hours.cells), [touch])
  const fit = shareIn(grid, (d, h) => pushes(levelIn(p.levels, at(p.week, p.rest, d, h))))
  const bars = useMemo((): Bars | null => {
    if (!touch || !grid.flat().some((c) => c.orders > 0)) return null
    const top = Math.max(...grid.flat().map((c) => c.orders)) || 1, cols = HOURS.map((h) => addUp(grid.map((r) => r[h]!)).orders), high = Math.max(...cols) || 1, days = grid.map(addUp), best = bestOf('Orders', days)
    return { of: 'Orders', days: `in ${touch.hours.weeks} weeks`, at: (d, h) => ({ v: grid[d]![h]!.orders / top, words: hourCell('Orders', grid[d]![h]!).words }), hour: (h) => cols[h]! / high, end: (d) => ({ words: String(days[d]!.orders), best: d === best }) }
  }, [touch, grid])
  const w = p.works
  return (
    <div className="ads-col ads-gap">
      {w.word === 'Out of budget' && <Banner tone="warning" title={w.why} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/rules-automation/budget">Give more budget</AdsLink></Button>}>Nexus never raises a place while the budget is empty.</Banner>}
      {w.word === 'At your limit' && <Banner tone="info" title={w.why} action={<Button size="sm" onClick={onEdit}>Change the highest price…</Button>}>That is on purpose: you set the limit.</Banner>}
      {w.word === 'Refused' && <Banner tone="danger" title={w.why} action={<Button size="sm" onClick={() => onTab('did')}>Look at it</Button>}>{refused?.c.name}</Banner>}
      {['Nexus may not', 'Another plan', 'No campaigns', 'Not running', 'Not checked'].includes(w.word) && <Banner tone="warning" title={w.why} action={w.word === 'Nexus may not' ? <Button size="sm" onClick={() => onTab('camps')}>Which ones?</Button> : w.word === 'No campaigns' ? <Button size="sm" onClick={onEdit}>Add campaigns…</Button> : undefined} />}
      <MetricStrip size="sm" metrics={[
        { label: 'Spend, 30 days', value: s.mixed ? 'Two currencies' : cents(s.spend, s.currency, 0) }, { label: 'Sales from ads', value: s.mixed ? 'Two currencies' : cents(s.sales, s.currency, 0) }, { label: 'ACoS', value: acos == null ? '–' : `${Math.round(acos)}%` },
        { label: 'Orders in the push hours', value: !touch ? '…' : fit.orders == null ? '–' : `${fit.orders}%` }, { label: 'Changes a day', value: !p.on ? '0' : writes ? `about ${writes.perDay.toLocaleString('en-GB')}` : '–' },
      ]} />
      <WeekPainter week={p.week} rest={p.rest} levels={p.levels} prices={prices} brush="" bars={bars} now={p.on ? p.now : null} />
      <div className="ads-live"><section><InWords week={p.week} rest={p.rest} levels={p.levels} /></section></div>
    </div>
  )
}

interface Next24 { hours: Array<{ at: string; hour: number; dow: number; targetKey: string | null; source: string; eventName: string | null; missingTarget?: boolean }> }
function NextTab({ p, touch, mine }: { p: Plan; touch: Touch | null; mine: readonly CampaignRow[] }) {
  const read = useRead<Next24>(`rank-schedule-groups/${p.id}/next-24h`, { keep: false }), prices = pricesOf(touch)
  if (!read.data) return read.error ? <NotRead what="The next 24 hours" onRetry={() => void read.again()} /> : <Lines />
  const hours = read.data.hours, late = lostLowHours(p.week, p.rest, (k) => isLow(levelIn(p.levels, k)), engineDayBegins(p.timezone))
  const runs: Array<{ from: number; to: number; day: number; key: string; event: string | null; /** Low, but the engine leaves the bids. */ lost: boolean }> = []
  for (const h of hours) {
    const last = runs.at(-1), key = h.targetKey ?? '', to = (h.hour + 1) % 24, day = (h.dow + 6) % 7, lost = !h.eventName && late.has(`${day}-${h.hour}`)
    if (last && last.key === key && last.event === h.eventName && last.lost === lost) last.to = to
    else runs.push({ from: h.hour, to, day, key, event: h.eventName, lost })
  }
  const event = p.special.find((e) => e.enabled), held = mine.filter((c) => c.run?.ceiling?.binding)
  const note = (r: (typeof runs)[number], i: number): ReactNode => {
    const l = levelIn(p.levels, r.key)
    if (l.gone) return <Tag tone="warning">Level is deleted: bids stay</Tag>
    if (!r.key) return <span className="ads-sub">No level: bids stay</span>
    if (i === 0 && held.length) return <Tag tone="info">{held.length} {held.length === 1 ? 'campaign' : 'campaigns'} held by your price limit</Tag>
    if (r.lost) return <span className="ads-sub">Not low: already low 2 times that day. Bids stay as before</span>
    if (isLow(l)) return <span className="ads-sub">Bids go back at {hh(r.to)}</span>
    return r.event ? <span className="ads-sub">Special day “{r.event}”</span> : ''
  }
  const known = prices.normal != null && prices.money
  return (
    <div className="ads-col ads-gap">
      {!p.on ? <Banner tone="info" title="The plan is off">This is what it would do. It sets nothing now.</Banner> : event && <Banner tone="info" title={`${event.name} rules from ${daySaid(event.startsAt, p.timezone)}`}>{new Date(event.startsAt) > new Date() ? 'Until then the week below counts.' : `Until ${daySaid(event.endsAt, p.timezone, true)}. Then the week goes on.`}</Banner>}
      {known && <Sparkline values={hours.map((h) => clickCosts(levelIn(p.levels, h.eventName ? h.targetKey ?? '' : late.has(`${(h.dow + 6) % 7}-${h.hour}`) ? levelThatRuns(p.week, p.rest, late, (h.dow + 6) % 7, h.hour) : h.targetKey ?? ''), prices.normal!))} label="Price of a click, next 24 hours" format={prices.money!} fluid height={64} domain={[0, null]} />}
      <Table label="Next 24 hours" columns={['From', 'To', 'Level', 'What Nexus sets', 'A click costs about', 'Note']} align={[undefined, undefined, undefined, undefined, 'right', undefined]}
        rows={runs.map((r, i) => { const l = levelIn(p.levels, r.key); return { id: String(i), cells: [i === 0 ? <b key="n">Now</b> : hh(r.from), hh(r.to), <Lv key="l" level={l} />, r.lost ? 'Nothing' : levelSays(l, prices.money ?? ((c) => (c / 100).toFixed(2))), r.key && !l.gone && !r.lost ? priceWords(l, prices) || '–' : '–', note(r, i)] } })} />
    </div>
  )
}

interface Change { id: string; at: string; campaign: { id: string; name: string | null } | null; entity: { type: string; name: string | null }; field: string; oldValue: string | null; newValue: string | null; reason: string | null; marketplace?: string | null; delivery: { state: string; lastError: string | null } | null; undoable?: boolean; undoActionLogId?: string | null; undoBlockedReason?: string | null }
const FIELD: Record<string, string> = { PLACEMENT_TOP: 'Top', PLACEMENT_REST_OF_SEARCH: 'Rest', PLACEMENT_PRODUCT_PAGE: 'Product pages', bid: 'Bid', defaultBid: 'Standard bid', dailyBudget: 'Day budget' }
type State = 'done' | 'wait' | 'no' | 'none'
const stateOf = (c: Change): State => (!c.delivery ? 'none' : c.delivery.state === 'APPLIED' ? 'done' : c.delivery.state === 'FAILED' ? 'no' : /PENDING|IN_FLIGHT/.test(c.delivery.state) ? 'wait' : 'none')
function DidTab({ p, mine, may, onChanged }: { p: Plan; mine: readonly CampaignRow[]; may: boolean; onChanged: () => void }) {
  const [campaign, setCampaign] = useState('all'), [state, setState] = useState('all'), [ask, setAsk] = useState<{ c: Change; can: boolean; words: string } | null>(null), [why, setWhy] = useState<string | null>(null)
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null), [many, setMany] = useState(50)
  const read = useRead<{ items: Change[] }>(`changes?${new URLSearchParams({ groupId: p.id, limit: '200', ...(campaign === 'all' ? {} : { campaignId: campaign }) })}`)
  const currency = (c: Change) => mine.find((m) => m.id === c.campaign?.id)?.c.currency ?? null
  const items = (read.data?.items ?? []).filter((c) => state === 'all' || stateOf(c) === state)
  const start = async (c: Change) => {
    if (!c.undoActionLogId) { setAsk({ c, can: false, words: c.undoBlockedReason ?? 'Nexus does not know for sure what was there before.' }); return }
    const res = await call<{ eligible: boolean; reason?: string; groupedWith?: number }>('GET', `changes/${c.undoActionLogId}/undo-preview`)
    setAsk({ c, can: !!res.body?.eligible, words: res.body?.eligible ? ((res.body.groupedWith ?? 1) > 1 ? `${res.body.groupedWith} changes that were made together go back.` : 'The value before it is sent to Amazon.') : res.body?.reason ?? res.error })
  }
  const back = async () => {
    if (!ask?.c.undoActionLogId) return
    setBusy(true)
    const res = await askedBack((yes) => call<{ reversed?: number; reason?: string }>('POST', `changes/${ask.c.undoActionLogId}/undo`, { reason: 'taken back from the hourly plan', ...yes }))
    setBusy(false); setAsk(null)
    setSaid(res.ok && res.body?.reversed ? { ok: true, words: `${res.body.reversed} ${res.body.reversed === 1 ? 'change is' : 'changes are'} taken back. ${normalBackWords(res.body) ?? 'It lasts until the next level starts'}.` } : { ok: false, words: plainWords(res.body?.reason ?? res.error) || 'It was not taken back' })
    if (res.ok) { emitAdsChange('ads.bid.changed'); void read.again(); onChanged() }
  }
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row">
        <Listbox size="sm" width={250} searchable ariaLabel="Campaign" value={campaign} onChange={setCampaign} options={[{ value: 'all', label: `All ${p.size} campaigns` }, ...mine.map((c) => ({ value: c.id, label: c.c.name }))]} />
        <SegmentedControl size="sm" ariaLabel="State" value={state} onChange={setState} options={[{ value: 'all', label: 'All' }, { value: 'done', label: 'Done' }, { value: 'wait', label: 'On the way' }, { value: 'no', label: 'Refused' }]} />
        <span className="ads-grow" /><AdsLink className="ads-link" href="/marketing/ads/changelog">Open in the Change log</AdsLink>
      </div>
      {said && <Banner tone={said.ok ? 'success' : 'warning'} title={said.ok ? undefined : 'Not taken back'} onDismiss={() => setSaid(null)}>{said.words}</Banner>}
      {why && <Banner tone="danger" title="Amazon refused it" onDismiss={() => setWhy(null)}>“{why}” Nexus tries again at its next look.</Banner>}
      {ask && <Banner tone={ask.can ? 'info' : 'warning'} title={ask.can ? 'Take this change back?' : 'This one cannot be taken back'} action={ask.can ? <span className="ads-row tight"><Button size="sm" onClick={() => setAsk(null)}>No</Button><Button size="sm" variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void back()}>Yes, take it back</Button></span> : <Button size="sm" onClick={() => setAsk(null)}>Close</Button>}>{ask.words}</Banner>}
      {!read.data ? (read.error ? <NotRead what="What it did" onRetry={() => void read.again()} /> : <Lines />) : !items.length ? <p className="ads-sub">{state === 'all' ? 'Nothing in the last 30 days. A line comes when a level changes a bid or a place.' : 'Nothing like this in the last 30 days.'}</p> : (
        <>
          <Table label="What it did" columns={['When', 'Campaign', 'From → to', 'Why', 'At Amazon', '']} widths={['12%', '25%', '18%', '19%', '13%', '13%']}
            rows={items.slice(0, many).map((c) => { const s = stateOf(c), money = currency(c); return { id: c.id, cells: [
              whenSaid(c.at, p.timezone), <b key="b">{c.campaign?.name ?? '–'}</b>, <span key="f" title={c.entity.name ?? undefined}>{FIELD[c.field] ?? c.field} {fmtChangeMove(c.oldValue, c.newValue, c.field, money)}</span>, c.reason ?? '–',
              s === 'done' ? <Tag key="t" tone="positive">Done</Tag> : s === 'wait' ? <Tag key="t" tone="warning">On the way</Tag> : s === 'no' ? <Tag key="t" tone="danger">Refused</Tag> : <Tag key="t">{c.delivery ? 'Replaced' : 'Only in Nexus'}</Tag>,
              s === 'no' ? <Button key="u" size="sm" onClick={() => setWhy(c.delivery?.lastError ?? 'Amazon gave no reason.')}>Why?</Button> : s === 'wait' ? '' : <Button key="u" size="sm" heldReason={!may ? 'You may look, not change' : c.undoable === false && !c.undoActionLogId ? c.undoBlockedReason ?? 'It cannot be taken back' : null} onClick={() => void start(c)}><Undo2 size={13} aria-hidden /> Take back</Button>] } })} />
          {items.length > many && <Button size="sm" onClick={() => setMany(many + 50)}>Show {Math.min(50, items.length - many)} more</Button>}
        </>
      )}
      <p className="ads-small ads-sub">Take back lasts until the next level starts. To keep it, turn the plan off or change the week.</p>
    </div>
  )
}

function CampsTab({ p, mine, board, rows, may, onChanged }: { p: Plan; mine: readonly CampaignRow[]; board: Board; rows: readonly LevelRow[]; may: boolean; onChanged: () => void }) {
  const seesMoney = usePermission('financials.adspend.view'), [look, setLook] = useState<CampaignRow | null>(null), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const closed = mine.filter((c) => c.c.whyNoWrite), byKey = new Map(rows.map((r) => [r.key, r]))
  const clear = async (c: CampaignRow) => {
    setBusy(c.id); setError('')
    // The plan's own value stays under it: the row takes the plan's values alone.
    const members = await call<{ members: Array<{ id: string; campaignId: string }> }>('GET', `rank-schedule-groups/${p.id}`), row = members.body?.members.find((m) => m.campaignId === c.id)
    const res = row ? await call('PATCH', `schedules/${row.id}`, { targetOverrides: p.own }) : { ok: false, error: members.error || 'This campaign is not in the plan any more.' }
    setBusy('')
    if (!res.ok) { setError(res.error); return }
    emitAdsChange('ads.schedule.changed'); onChanged()
  }
  const own = (c: CampaignRow) => Object.entries(c.own ?? {}).flatMap(([key, v]) => { const r = byKey.get(key); return r ? [{ short: `${r.name}: ${levelShort(levelOf(r, p.own[key], v), moneyIn(c.c.currency))}`, words: `${r.name}: ${ownWords(withOwn(r, p.own[key]), v, moneyIn(c.c.currency)) || 'other settings'}` }] : [] })
  return (
    <div className="ads-col ads-gap">
      {closed.length > 0 && <Banner tone="warning" title={`Nexus may not change ${closed.length} of the ${p.size} campaigns`} action={<Button size="sm" asChild><AdsLink href="/settings/advertising">Let Nexus in</AdsLink></Button>}>{closed.slice(0, 3).map((c) => c.c.name).join(', ')}{closed.length > 3 && ` and ${closed.length - 3} more`}. The plan does nothing there.</Banner>}
      {p.stored.elsewhere.length > 0 && <Banner tone="warning" title={`A plan for the whole product runs ${p.stored.elsewhere.length} of them`}>This plan does nothing there.</Banner>}
      {error && <NotDone title="Not changed" words={error} onDismiss={() => setError('')} />}
      <Table label="Campaigns" columns={['Campaign', 'A click costs now', 'Changes today', 'Own value', 'Spend 30 d', 'ACoS', 'At Amazon']} align={[undefined, 'right', 'right', undefined, 'right', 'right', undefined]} widths={['27%', '12%', '11%', '19%', '10%', '7%', '14%']}
        rows={[...mine.map((c) => { const acos = acosOf({ spend: c.c.spendCents ?? null, sales: c.c.salesCents ?? null }), words = own(c); return { id: c.id, cells: [
          <AdsLink key="a" className="ads-link" href={`/marketing/ads/campaigns/${c.id}`}>{c.c.name}</AdsLink>,
          c.c.whyNoWrite || !p.on || !c.level || c.c.middleBidCents == null ? '–' : cents(clickCosts(c.level, c.c.middleBidCents), c.c.currency), c.c.today.changes,
          words.length ? <span key="o" className="ads-row tight" title={words.map((w) => w.words).join(' · ')}><Tag tone="info">{words[0]!.short}</Tag>{words.length > 1 && <span className="ads-sub">+{words.length - 1}</span>}{may && <Button size="xs" heldReason={busy ? 'One moment…' : hidesValues(p.stored, seesMoney) ? CHANGE_NEEDS_MONEY : null} onClick={() => void clear(c)} aria-label={`Take the own values of ${c.c.name} away`}>Take it away</Button>}</span> : <span key="o" className="ads-muted">None</span>,
          cents(c.c.spendCents, c.c.currency, 0), acos == null ? '–' : `${Math.round(acos)}%`, <AtAmazon key="t" row={c} timezone={p.timezone} onLook={() => setLook(c)} />] } }),
        ...p.strays.map((c) => ({ id: c.id, cells: [c.name, '–', 0, '', '–', '–', <Tag key="t">{statusOf(c.status) === 'archived' ? 'Archived' : 'Not possible here'}</Tag>] }))]} />
      {look && <CampaignLook row={look} test={board.test} onClose={() => setLook(null)} />}
    </div>
  )
}

/** The state of one campaign, in one tag: what stops the plan there comes first. A press opens what waits and what the plan would do now. */
export function campaignState(r: CampaignRow): { words: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' | 'info' } {
  if (!r.plan) return { words: 'No plan', tone: 'neutral' }
  if (!r.plan.on) return { words: 'Plan is off', tone: 'neutral' }
  if (r.plan.stored.elsewhere.includes(r.id)) return { words: 'Another plan', tone: 'warning' }
  if (r.c.whyNoWrite) return { words: 'Nexus may not', tone: 'warning' }
  if (r.c.today.refusedAt) return { words: 'Refused', tone: 'danger' }
  if (statusOf(r.c.status) === 'paused') return { words: 'Campaign paused', tone: 'neutral' }
  if (r.c.outOfBudget) return { words: 'Out of budget', tone: 'warning' }
  return { words: r.c.today.lastAt ? 'Set' : 'As before', tone: 'positive' }
}
export function AtAmazon({ row, timezone, onLook }: { row: CampaignRow; timezone: string; onLook: () => void }) {
  const s = campaignState(row), time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  if (!row.plan || !row.plan.on) return <span className="ads-muted">Nothing to set</span>
  const words = s.words === 'Set' ? `Set at ${time(row.c.today.lastAt!)}` : s.words === 'Refused' ? `Refused at ${time(row.c.today.refusedAt!)}` : s.words
  return <Button variant="link" inline onClick={onLook} aria-label={`${row.c.name}: ${words}. Look closer`} title={row.c.whyNoWrite ?? row.c.today.refusedWhy ?? row.c.outOfBudget ?? 'What waits, and what the plan would do now'}><Tag tone={s.tone}>{words}</Tag></Button>
}

interface Pending { pending?: Array<{ queueId: string; entityType: string | null; fieldChanges: Array<{ field: string; oldValue: string | null; newValue: string | null }>; holdUntil: string | null }>; recent?: Array<{ id: string; status?: string; syncStatus?: string; error?: string | null; errorMessage?: string | null; at?: string; updatedAt?: string }>; gate?: { allowed: boolean; reason?: string } }
/** What the engine would do now, asked without doing it. */
interface DryRun { decisions?: Array<{ campaignId: string; reason: string; currentPct: number; nextPct: number; lanes?: Array<{ placement: string; fromPct: number; toPct: number }> }> }
const wouldDo = (d: NonNullable<DryRun['decisions']>[number]) => {
  const steps = d.lanes?.length ? d.lanes.filter((l) => l.fromPct !== l.toPct).map((l) => `${FIELD[l.placement] ?? l.placement} ${l.fromPct}% → ${l.toPct}%`) : d.currentPct !== d.nextPct ? [`${d.currentPct}% → ${d.nextPct}%`] : []
  return `${steps.length ? steps.join(', ') : 'Nothing: it is as the plan says'}. ${d.reason}`
}
export function CampaignLook({ row, test, onClose }: { row: CampaignRow; test: boolean; onClose: () => void }) {
  const pending = useRead<Pending>(`campaigns/${row.id}/pending-writes`), dry = useRead<DryRun>('rank-defend/run-now?dryRun=1', { body: { dryRun: true } })
  const p = pending.data, mine = dry.data?.decisions?.find((d) => d.campaignId === row.id), wait = p?.pending ?? []
  return (
    <Modal open onClose={onClose} size="lg" title={row.c.name} subtitle="What waits for Amazon, and what the plan would do at this moment. Looking changes nothing." footer={<><span className="ads-grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {test && <Banner tone="info">Amazon is in test mode: nothing goes to Amazon.</Banner>}
        {row.c.whyNoWrite && <Banner tone="warning" title="Nexus may not change it">{row.c.whyNoWrite}</Banner>}
        {row.c.today.refusedAt && <Banner tone="danger" title="Amazon refused a change">{row.c.today.refusedWhy ?? 'Amazon gave no reason.'}</Banner>}
        {row.run?.ceiling && <p className="ads-sub"><b>Highest price:</b> {row.run.ceiling.label}</p>}
        {row.run && <p className="ads-sub"><b>Now:</b> {row.run.mode.detail}</p>}
        <div className="ads-h">What the plan would do now</div>
        {dry.data ? <p className="ads-sub">{mine ? wouldDo(mine) : 'Nothing: no plan sets it now.'}</p> : dry.error ? <p className="ads-sub">It could not be asked now. {dry.error}</p> : <Skeleton width="60%" />}
        <div className="ads-h">Waiting for Amazon</div>
        {!p ? (pending.error ? <p className="ads-sub">It could not be read. {pending.error}</p> : <Skeleton width="60%" />) : !wait.length ? <p className="ads-sub">Nothing waits.</p> : (
          <SummaryTable label="Waiting for Amazon" columns={['What', 'From → to', 'Goes']} rows={wait.slice(0, 20).map((w) => ({ id: w.queueId, cells: [w.entityType === 'CAMPAIGN' ? 'Campaign' : w.entityType === 'AD_GROUP' ? 'Ad group' : 'Keyword', w.fieldChanges.map((f) => fmtChangeMove(f.oldValue, f.newValue, f.field, row.c.currency, `${FIELD[f.field] ?? 'A value'} changes`)).join(', '), w.holdUntil && new Date(w.holdUntil) > new Date() ? whenSaid(w.holdUntil) : 'Soon'] }))} />
        )}
      </div>
    </Modal>
  )
}

function SpecialTab({ p, touch, specials, may, onChanged }: { p: Plan; touch: Touch | null; specials: ReadonlyArray<SpecialDraft & { id: string }>; may: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<SpecialDraft | null>(null), [error, setError] = useState('')
  const off = async (s: SpecialDraft) => { const res = await call('PATCH', `rank-schedule-groups/${p.id}/events/${s.id}`, { enabled: false }); if (!res.ok) { setError(res.error); return } emitAdsChange('ads.schedule.changed'); onChanged() }
  return (
    <div className="ads-col ads-gap">
      {error && <NotDone title="Not changed" words={error} onDismiss={() => setError('')} />}
      <Table label="Special days" columns={['Special day', 'From', 'To', 'Does', 'Works']} rows={specials.length ? specials.map((s) => { const one = oneLevel(s); return { id: s.id, cells: [
        may ? <Button key="b" variant="link" inline wrap onClick={() => setOpen(s)}><b>{s.name}</b></Button> : <b key="b">{s.name}</b>, daySaid(s.startsAt, p.timezone), daySaid(s.endsAt, p.timezone, true), one !== null ? <Lv key="l" level={levelIn(p.levels, one)} /> : 'Another week',
        new Date(s.endsAt) <= new Date() ? <Tag key="t">Over</Tag> : <Toggle key="t" checked={s.enabled} disabled={!may} onChange={(on) => (on ? setOpen({ ...s, enabled: true }) : void off(s))} aria-label={`${s.name} works`} />] } }) : [{ id: '0', cells: ['None. The week runs every week.', '', '', '', ''] }]} />
      <p className="ads-small ads-sub">Times are said in the clock of the plan: {clockOf(p.timezone).label}.</p>
      {open && <SpecialWindow start={open} others={specials} plan={{ week: p.week, rest: p.rest } as { week: Week; rest: string }} timezone={p.timezone} levels={p.levels} prices={pricesOf(touch)} campaigns={p.size} closed={touch?.closed.length ?? null} running={p.on} onClose={() => setOpen(null)}
        onSave={async ({ id, ...body }) => { const res = await call('PATCH', `rank-schedule-groups/${p.id}/events/${id}`, body); if (!res.ok) return res.error; emitAdsChange('ads.schedule.changed'); onChanged(); return null }} />}
    </div>
  )
}
