'use client'

/**
 * Make a budget schedule, or change one: its campaigns, the week in money, its dates, and how it runs; beside it what this
 * does, in words and in money, before anything is sent. What nobody touched goes back exactly as it was stored
 * (`_model/schedule.ts`). `?schedule=` changes one, `?copy=` starts from the week of one, `?campaigns=` and `?hours=` begin
 * with some.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarOff, Check, Copy, Eraser, LayoutTemplate, PaintBucket, Plus, Redo2, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { SelectableCard } from '@/design-system/components/SelectableCard'
import { Banner, DateField, EmptyState, Field, Listbox, Menu, Modal } from '@/design-system/components'
import { Button, Input, RadioCard, SegmentedControl, Tag, Toggle, ToolbarButton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, marketName } from '../../_frame'
import { CampaignPicker, type PickCampaign, type PickGroup } from '../../_parts/CampaignPicker'
import { Card } from '../../_parts/Card'
import { MakerPage } from '../../_parts/MakerPage'
import { Swap } from '../../_parts/Swap'
import { NotRead, ReadingLines } from '../../_parts/states'
import { acosOf, euro, euro0, many, oneCurrency, signOf } from '../../_parts/money/format'
import { emitAdsChange } from '../_shared/adsBus'
import { call, useRead } from '../dayparting/_data/api'
import { whenSaid } from '../dayparting/_model/clock'
import { addUp, hourCell, hourGrid, needsMoney, type HourCellWire, type HourNumber } from '../dayparting/_model/hourNumbers'
import { copyDay, DAYS_LONG, emptyWeek, HOURS, momentIn, nextChange, paint, sameWeek, spotsFromText, whenWords, type Week } from '../dayparting/_model/week'
import { ownOf, type Camp, type EmptyHours, type Plan } from './_data/board'
import { useBudgets } from './_data/useBudgets'
import { nextHolidays } from './_model/holidays'
import { READY, sumAt, type MoneyLevel } from './_model/levels'
import { monthLeft, type MonthAnswer } from './_model/month'
import { bodyOf, datesFault, draftOf, isDirty, missing, newDraft, sameMoneyWeek, windowsFrom, type Draft, type StoredCampaign, type StoredSchedule } from './_model/schedule'
import { startersOf } from './_model/starters'
import { backWords, dateWords, saysOf, type GiveBack } from './_model/words'
import { levelOf, MoneyList, MoneyPainter, MoneyPalette, MoneyWeek } from './_parts/bits'
import { AllLevels, LevelBox, overCount, type LevelKit } from './_parts/LevelBox'
import { ScheduleLive } from './_parts/ScheduleLive'
import { TwoNumbers } from './_parts/TwoNumbers'
import { joined, Table } from '../../_parts/money/Fit'
import { CHANGE_NEEDS_MONEY, NEEDS_MONEY } from '../../_shared/whole'
import '../dayparting/hours.css'
import '../_maker/maker.css'
import '../../_parts/money/money.css'
import { Planned } from '../../_parts/Planned'

const LIST = '/marketing/ads/rules-automation/budget?view=schedules', SUB = 'Give campaigns more money in the hours that sell. Nexus sets it by itself, and takes it back by itself.'
const ROME = 'Europe/Rome', DAY = 86_400_000
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ROME, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
/** What a person decides about it: two stored schedules with the same text are the same schedule. */
const textOf = (s: StoredSchedule) => JSON.stringify([s.name, s.type, s.enabled, s.timezone, s.windows, s.campaigns, s.excludeDates, s.startDate, s.endDate, s.neverExpire])
const snapOf = (c: Camp): StoredCampaign => ({ id: c.id, name: c.name, marketplace: c.marketplace, adProduct: c.program.toUpperCase(), dailyBudget: ownOf(c) == null ? null : ownOf(c)! / 100 })

export function BudgetSchedule() {
  const params = useSearchParams(), id = params?.get('schedule') || null, copy = params?.get('copy') || null, of = params?.toString() ?? '', data = useBudgets(), { board, plans } = data
  const stored = plans?.find((p) => p.id === (id ?? copy)) ?? null, start = useRef<{ of: string; draft: Draft; odd: string[] } | null>(null)
  // What the page began with, for this address. A new answer of the server does not wipe the work.
  if (start.current && start.current.of !== of) start.current = null
  if (!start.current && board.data && plans && (!(id ?? copy) || stored)) {
    const fresh = newDraft(ymd(new Date(board.data.now)))
    if (stored && id) start.current = { of, draft: stored.draft, odd: stored.odd }
    // A campaign can be in one schedule that is on: a copy takes the week and the dates left out, not the campaigns.
    else if (stored) start.current = { of, draft: { ...fresh, week: stored.draft.week, levels: stored.draft.levels, out: stored.draft.out, prefs: stored.draft.prefs, auto: false }, odd: stored.odd }
    else {
      const asked = (params?.get('campaigns') ?? '').split(',').flatMap((x) => data.byId.get(x) ?? []).filter((c) => !c.noWrite), spots = spotsFromText(params?.get('hours') ?? null)
      // From the Calendar: the days of a sale are filled in.
      const day = (k: string) => { const v = params?.get(k) ?? ''; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null }, first = day('from'), last = day('to')
      start.current = { of, draft: { ...fresh, ...(first ? { start: first } : {}), ...(last ? { end: last, never: false } : {}), campaigns: asked.map(snapOf), week: paint(fresh.week, READY[0]!.key, (d, h) => spots.has(`${d}-${h}`)) }, odd: [] }
    }
  }
  if (plans && (id ?? copy) && !stored) return <AdsPage title="This schedule is not there any more" crumb="Schedule"><Banner tone="warning" title="Somebody deleted it" action={<Button size="sm" asChild><AdsLink href={LIST}>All budget schedules</AdsLink></Button>}>It gave its budgets back.</Banner></AdsPage>
  if (!start.current || !board.data || !plans) return board.error
    ? <AdsPage title={id ? 'This schedule could not be read' : 'New budget schedule'} subtitle={id ? 'Nexus shows nothing, so that you do not save an empty week over it.' : SUB} crumb={id ? 'Change a schedule' : 'New schedule'}><NotRead what={id ? 'The schedule' : 'Your campaigns'} onRetry={() => void board.again()}>{id ? 'It goes on as before. Nothing was changed.' : 'A schedule needs them. Nothing was changed.'}</NotRead></AdsPage>
    : <AdsPage title={id ? 'Change a schedule' : 'New budget schedule'} subtitle={SUB} crumb={id ? 'Change a schedule' : 'New schedule'}><ReadingLines rows={8} label="the schedule" /></AdsPage>
  return <Maker key={of} id={id} start={start.current} data={data} plans={plans} />
}

type BarsOf = 'empty' | Extract<HourNumber, 'Orders' | 'Sales' | 'Spend' | 'ACoS' | 'Clicks'> | 'none'
interface Clash { campaign: string; plan: Plan }
interface Taken { words: string; ids: string[] }

function Maker({ id, start, data, plans }: { id: string | null; start: { draft: Draft; odd: string[] }; data: ReturnType<typeof useBudgets>; plans: Plan[] }) {
  const router = useRouter(), may = usePermission('ads.campaigns.manage'), seesMoney = usePermission('financials.adspend.view'), b = data.board.data!, edit = id !== null, { byId } = data
  const [stored, setStored] = useState<StoredSchedule | null>(() => plans.find((p) => p.id === id)?.stored ?? null), [was, setWas] = useState(start.draft), [d, setD] = useState(start.draft)
  const [past, setPast] = useState<Week[]>([]), [future, setFuture] = useState<Week[]>([]), stroke = useRef<Week | null>(null), latest = useRef(d.week)
  const [brush, setBrush] = useState(() => d.week.flat().find(Boolean) ?? READY[0]!.key), [view, setView] = useState('week'), [picking, setPicking] = useState(!d.campaigns.length), [win, setWin] = useState<null | { levels: string } | 'copy'>(null), [picked, setPicked] = useState<string | null>(null)
  const [bars, setBars] = useState<BarsOf>('empty'), [days, setDays] = useState(60), [moving, setMoving] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), [error, setError] = useState(''), [taken, setTaken] = useState<Taken | null>(null)
  // It is kept with the budget each campaign had, and a level is money: nobody makes or changes it without seeing them.
  const held = !may ? 'You may look, not change' : seesMoney ? null : edit ? CHANGE_NEEDS_MONEY : NEEDS_MONEY

  // Somebody else saved this schedule while it is open here: a save would write over it unseen.
  const live = plans.find((p) => p.id === id)?.stored ?? null, moved = !!live && !!stored && textOf(live) !== textOf(stored) && !busy
  const take = (s: StoredSchedule) => { const o = draftOf(s).draft; setStored(s); setWas(o); setD(o); latest.current = o.week; stroke.current = null; setPast([]); setFuture([]) }

  // ── campaigns ──
  const ids = useMemo(() => d.campaigns.map((c) => c.id), [d.campaigns]), camps = useMemo(() => ids.flatMap((x) => byId.get(x) ?? []), [ids, byId]), currency = oneCurrency(camps), noMoney = b.campaigns.every((c) => c.budgetCents === undefined)
  const setIds = useCallback((next: string[]) => { setTaken(null); setD((x) => { const have = new Map(x.campaigns.map((c) => [c.id, c])); return { ...x, campaigns: next.flatMap((k) => have.get(k) ?? (byId.has(k) ? [snapOf(byId.get(k)!)] : [])) } }) }, [byId])
  const pool = useMemo((): PickCampaign[] => b.campaigns.filter((c) => !c.noWrite || ids.includes(c.id)).map((c) => { const a = acosOf(c.spendCents, c.salesCents); return { id: c.id, name: c.name, market: c.marketplace, program: c.program, status: c.status === 'ENABLED' ? 'enabled' : c.status === 'PAUSED' ? 'paused' : c.status === 'ARCHIVED' ? 'archived' : 'other', targeting: c.targeting === 'AUTO' ? 'Auto' : c.targeting === 'MANUAL' ? 'Manual' : '', portfolioId: c.portfolioId, numbers: ownOf(c) == null ? '' : `${euro(ownOf(c), c.currency)} a day${a != null ? ` · ACoS ${Math.round(a)}%` : ''}` } }), [b, ids])
  const lines = data.options.data, products = useMemo((): PickGroup[] => (lines?.productLines ?? []).map((p) => ({ id: p.id, name: p.name, sub: `${p.sku} · ${many(p.variations, 'variation')}`, campaignIds: p.campaigns })), [lines]), folders = useMemo(() => (lines?.portfolios ?? []).map((p) => ({ id: p.externalPortfolioId, name: p.name })), [lines])
  const inFolder = useMemo(() => { const m = new Map<string, string[]>(); for (const c of b.campaigns) if (c.portfolioId && !c.noWrite && c.status !== 'ARCHIVED') m.set(c.portfolioId, [...(m.get(c.portfolioId) ?? []), c.id]); return m }, [b]), folder = folders.find((f) => { const x = inFolder.get(f.id); return !!x?.length && x.length === ids.length && x.every((k) => ids.includes(k)) })?.id ?? ''
  const out = useMemo(() => d.campaigns.flatMap((c) => { const x = byId.get(c.id); return !x ? [{ id: c.id, why: 'Archived, or its account is gone' }] : x.noWrite ? [{ id: c.id, why: x.noWrite.why }] : [] }), [d.campaigns, byId])
  const notIn = useMemo(() => { const by = new Map<string, number>(); let closed = 0; for (const c of b.campaigns) if (c.noWrite?.kind === 'read') by.set(marketName(c.marketplace ?? '') || 'no market', (by.get(marketName(c.marketplace ?? '') || 'no market') ?? 0) + 1); else if (c.noWrite) closed++; return [...[...by.keys()].map((m) => `${m} (only read)`), ...(closed ? [`${many(closed, 'campaign')} closed for Nexus`] : []), 'eBay (no hours)'].join(', ') }, [b])

  // ── one schedule that is on, for each campaign ──
  const clashes = useMemo((): Clash[] => (d.auto ? ids.flatMap((x) => { const p = plans.find((q) => q.on && q.id !== id && q.draft.campaigns.some((c) => c.id === x)); return p ? [{ campaign: x, plan: p }] : [] }) : []), [d.auto, ids, plans, id]), open = clashes.filter((c) => !moving.has(c.campaign)), going = clashes.filter((c) => moving.has(c.campaign)), nameOf = (x: string) => byId.get(x)?.name ?? d.campaigns.find((c) => c.id === x)?.name ?? 'a campaign'

  // ── numbers ──
  const zone = d.timezone, known = camps.map((c) => c.id), empty = useRead<EmptyHours>(known.length ? 'money-pages/empty-hours' : null, { body: { campaignIds: known, days, timezone: zone } }), hours = useRead<{ windowDays: number; cells: HourCellWire[] }>(known.length ? 'hourly-plans/hours' : null, { body: { campaignIds: known, timezone: zone, days: 60 }, keep: false }), other = useRead<{ windowDays: number; cells: HourCellWire[] }>(known.length && days !== 60 && bars !== 'empty' && bars !== 'none' ? 'hourly-plans/hours' : null, { body: { campaignIds: known, timezone: zone, days }, keep: false })
  const grid = useMemo(() => (hours.data ? hourGrid(hours.data.cells) : null), [hours.data]), sixty = useMemo(() => (days === 60 ? grid : other.data ? hourGrid(other.data.cells) : null), [days, grid, other.data]), noHours = !!grid && !grid.some((r) => r.some((c) => c.cost || c.clicks || c.views)), month = useRead<MonthAnswer>('budget-manager'), symbol = signOf(currency), from = new Date(new Date(b.now).getTime() - 60 * DAY), to = new Date(new Date(b.now).getTime() - DAY)
  const shownBars = useMemo(() => {
    if (bars === 'none') return null
    if (bars === 'empty') { const g = empty.data; if (!g?.days) return null; const top = Math.max(1, ...g.share.flat()); return { of: 'no money on', days: 'of 100 days without money', at: (x: number, h: number) => ({ v: g.share[x]![h]! / top, words: `${Math.round(g.share[x]![h]!)} of 100 days` }), hour: (h: number) => Math.max(...g.share.map((r) => r[h]!)) / top } }
    if (!sixty) return null
    const cells = sixty.map((r) => r.map((c) => hourCell(bars, c, symbol))), top = Math.max(...cells.flat().map((c) => c.v)) || 1, cols = HOURS.map((h) => hourCell(bars, addUp(sixty.map((r) => r[h]!)), symbol).v), high = Math.max(...cols) || 1
    return { of: bars, days: `in ${days} days`, at: (x: number, h: number) => ({ v: cells[x]![h]!.v / top, words: cells[x]![h]!.words }), hour: (h: number) => cols[h]! / high }
  }, [bars, empty.data, sixty, symbol, days])

  // ── the week: one drag or one button is one step back ──
  const setWeek = useCallback((next: Week) => { latest.current = next; setD((x) => ({ ...x, week: next })) }, [])
  const brushLevel = d.levels.find((l) => l.key === brush) ?? null
  const change = useCallback((next: Week) => {
    const before = latest.current
    // A level for whole days fills the day with one click.
    const w = brush && brushLevel?.whole ? next.map((r, i) => (r.some((k, h) => k !== before[i]![h]) ? r.map(() => brush) : r)) : next
    if (!sameWeek(before, w)) { stroke.current ??= before; setPicked(null); setWeek(w) }
  }, [brush, brushLevel?.whole, setWeek])
  const settle = useCallback(() => { const before = stroke.current; stroke.current = null; if (before) { setPast((p) => [...p.slice(-99), before]); setFuture([]) } }, [])
  const step = (next: Week) => { if (!sameWeek(latest.current, next)) { stroke.current ??= latest.current; setPicked(null); setWeek(next) } settle() }
  const undo = () => { const w = past.at(-1); if (w) { setFuture([d.week, ...future]); setPast(past.slice(0, -1)); setWeek(w) } }, redo = () => { const w = future[0]; if (w) { setPast([...past, d.week]); setFuture(future.slice(1)); setWeek(w) } }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || held || (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable], [role=dialog]')) return; e.preventDefault(); if (e.shiftKey) redo(); else undo() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── the levels ──
  const owns = useMemo(() => camps.flatMap((c) => ownOf(c) ?? []), [camps]), kit = useMemo((): LevelKit => ({ campaigns: camps.flatMap((c) => { const own = ownOf(c); return own == null ? [] : [{ id: c.id, name: c.name, own, currency: c.currency }] }), currency, limit: b.dayLimit }), [camps, currency, b.dayLimit]), used = useMemo(() => { const m = new Map<string, number>(); for (const k of d.week.flat()) if (k) m.set(k, (m.get(k) ?? 0) + 1); return m }, [d.week])
  const setLevel = (l: MoneyLevel) => { setPicked(null); setD((x) => ({ ...x, levels: x.levels.map((y) => (y.key === l.key ? l : y)) })) }
  const setLevels = (next: MoneyLevel[]) => { setD((x) => ({ ...x, levels: next })); const fresh = next.find((l) => !d.levels.some((y) => y.key === l.key)); if (fresh) setBrush(fresh.key); else if (!next.some((l) => l.key === brush)) setBrush(next[0]?.key ?? '') }
  const starters = useMemo(() => startersOf({ campaigns: camps.length, grid, atLowest: owns.filter((o) => o <= 100).length, noMoney, money: (c) => euro0(c, currency) }), [camps.length, grid, owns, noMoney, currency])
  const useWeek = (key: string, week: Week, levels?: readonly MoneyLevel[]) => { const need = [...READY, ...(levels ?? [])].filter((l) => week.some((r) => r.includes(l.key))); setD((x) => ({ ...x, levels: [...x.levels, ...need.filter((l) => !x.levels.some((y) => y.key === l.key))] })); step(week); setPicked(key) }

  // ── before the click ──
  const now = momentIn(zone, new Date(b.now)), today = ymd(new Date(b.now)), base = owns.reduce((a, o) => a + o, 0), seen = owns.length > 0 && !!currency, at = levelOf(d.levels, d.week[now.day]![now.hour]!), next = nextChange(d.week, '', now), later = d.start && d.start > today ? dateWords(d.start) : null, ended = !d.never && !!d.end && d.end < today
  const need = missing(d), dates = datesFault(d), tooBig = [...new Set(d.week.flat().filter(Boolean))].map((k) => levelOf(d.levels, k)).filter((l) => overCount(l, kit) > 0), bigWords = tooBig.length ? `“${tooBig.map((l) => l.name).join('”, “')}” is more than a budget may move in one day. Nexus would send nothing` : null, sameWork = !!stored && sameMoneyWeek(was, d) && was.campaigns.map((c) => c.id).join() === ids.join(), bigSay = sameWork ? null : bigWords
  const hold = held ?? (need.length ? `Still missing: ${need.join(', ')}` : dates ?? bigSay ?? (open.length ? `Say what happens with ${open.length === 1 ? 'the campaign' : `the ${open.length} campaigns`} in another schedule` : edit && !isDirty(d, was) && JSON.stringify(d.prefs) === JSON.stringify(was.prefs) ? 'Nothing changed' : null)), dirty = !busy && may && (isDirty(d, was) || (!edit && ids.length > 0))
  const newKind = stored?.type === 'budget-multiplier' && !sameMoneyWeek(was, d) && windowsFrom(d, stored).type !== stored.type

  const save = async () => {
    if (busy) return
    setBusy(true); setError(''); setTaken(null)
    let back: GiveBack = { restored: 0, kept: 0, refused: 0 }; const sum = (r: GiveBack | null | undefined) => { if (r) back = { restored: back.restored + r.restored, kept: back.kept + r.kept, refused: back.refused + r.refused } }
    // First out of the other schedule: it gives the budget back, and only then this one may hold the campaign.
    for (const p of [...new Set(going.map((c) => c.plan))]) {
      const gone = new Set(going.filter((c) => c.plan === p).map((c) => c.campaign)), r = await call<{ restore?: GiveBack | null }>('PATCH', `budget-schedules/${encodeURIComponent(p.id)}`, { campaigns: (p.stored.campaigns as StoredCampaign[]).filter((c) => !gone.has(String(c.id))) })
      if (!r.ok) { setBusy(false); setError(`Nothing is saved: “${p.name}” did not let go of ${many(gone.size, 'campaign')}. ${r.error}`); return }
      sum(r.body?.restore)
    }
    const r = await call<{ error?: string; campaignIds?: string[]; scheduleName?: string; restore?: GiveBack | null; schedule?: { id: string }; id?: string }>(edit ? 'PATCH' : 'POST', edit ? `budget-schedules/${encodeURIComponent(id!)}` : 'budget-schedules', bodyOf(d, stored))
    if (!r.ok) {
      setBusy(false)
      if (r.status === 409 && r.body?.campaignIds?.length) setTaken({ ids: r.body.campaignIds, words: `${r.body.campaignIds.map((x) => `“${nameOf(x)}”`).join(', ')} ${r.body.campaignIds.length === 1 ? 'is' : 'are'} already in “${r.body.scheduleName}”. A campaign can be in one schedule that is on. Schedules that are Off do not count.` })
      else setError(r.error)
      if (going.length) void data.board.again()
      return
    }
    sum(r.body?.restore); emitAdsChange('ads.schedule.changed')
    const w = back.restored + back.kept + back.refused ? backWords(back) : null, name = d.name.trim(), on = d.auto
    try { window.sessionStorage.setItem('nexus.ads.budget.saved', JSON.stringify({ tone: w?.tone ?? 'success', title: edit ? `“${name}” is saved` : on ? `“${name}” is made, and on` : `“${name}” is made. It is Off`, words: [!on ? 'It moves no money until you switch it to Auto.' : later ? `It starts on ${later}.` : edit ? 'The new week counts within 15 minutes.' : 'It starts within 15 minutes.', going.length ? `${many(going.length, 'campaign')} moved here.` : '', w?.words ?? ''].filter(Boolean).join(' ') })) } catch { /* the list says it all the same */ }
    setWas(d); router.push(`${LIST}&done=1`)
  }

  const notice = <>
    {held && <Banner tone="info" title={held}>You see the schedule as it is. Ask the owner of the business to change it.</Banner>}
    {moved && live && <Banner tone="warning" title="Somebody else changed this schedule just now" action={<Button size="sm" onClick={() => take(live)}>Take the new one</Button>}>If you save, your version replaces it. What you changed here is lost when you take the new one.</Banner>}
    {error && <Banner tone="danger" title={edit ? 'Not saved' : 'Not created'} onDismiss={() => setError('')}>{error}</Banner>}
  </>
  const setOut = (i: number, next: Partial<Draft['out'][number]> | null) => setD((x) => ({ ...x, out: next ? x.out.map((o, k) => (k === i ? { ...o, ...next } : o)) : x.out.filter((_, k) => k !== i) }))
  const mix = [...d.levels.map((l) => ({ l, n: used.get(l.key) ?? 0 })).filter((m) => m.n), { l: levelOf(d.levels, ''), n: d.week.flat().filter((k) => !k).length }].filter((m) => m.n > 0), shade = (l: MoneyLevel) => ({ '--lv': l.key ? l.color : 'var(--nds-viz-track)' }) as React.CSSProperties, painter = { levels: d.levels, owns, currency }

  const who = (
    <Card step={1} done={!!camps.length && !!d.name.trim()} title="Name and campaigns" sub={`A campaign can be in one budget schedule that is on. All ad types are welcome. Not in the list: ${notIn}.`}>
      <div className="ads-two"><Field label="Schedule name"><Input value={d.name} maxLength={120} disabled={!!held} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="For example: Jackets Italy, evenings" /></Field>
        <Field label="Whole portfolio" hint={folder ? `${folders.find((f) => f.id === folder)?.name ?? 'It'}: all its campaigns of today` : 'Adds all its campaigns of today'}><Listbox searchable width="100%" ariaLabel="Whole portfolio" disabled={!!held} value={folder} onChange={(p) => { if (p) { setIds(inFolder.get(p) ?? []); setPicking(false) } else setPicking(true) }} options={[{ value: '', label: 'None, I pick campaigns' }, ...folders.filter((f) => inFolder.has(f.id)).map((f) => ({ value: f.id, label: f.name, trailing: many(inFolder.get(f.id)!.length, 'campaign') }))]} /></Field></div>
      {picking && !held ? <CampaignPicker pool={pool} portfolios={folders} products={products} picked={ids} onPicked={setIds} note="Only campaigns Nexus may change" out={out} />
        : <div className="ads-picked-line"><Check size={15} aria-hidden /><b>{many(ids.length, 'campaign')}{seen && `, ${euro(base, currency)} a day together`}</b>{camps.slice(0, 2).map((c) => <Tag key={c.id}>{c.name}{ownOf(c) != null && <>: <span className="ads-keep">{euro(ownOf(c), c.currency)}</span></>}</Tag>)}{ids.length > 2 && <Tag>+{ids.length - 2} more</Tag>}<span className="ads-grow" />{!held && <Button size="sm" onClick={() => setPicking(true)}>Change campaigns</Button>}</div>}
      {!picking && out.length > 0 && <Banner tone="warning" title={`${out.length} of ${many(ids.length, 'campaign')} ${out.length === 1 ? 'cannot' : 'cannot'} be changed`} action={held ? undefined : <Button size="sm" onClick={() => setIds(ids.filter((x) => !out.some((o) => o.id === x)))}>Take {out.length === 1 ? 'it' : 'them'} out</Button>}>{out.slice(0, 3).map((o) => `“${nameOf(o.id)}”: ${o.why}`).join('. ')}. The schedule sets nothing there.</Banner>}
      {taken && <Banner tone="danger" title={edit ? 'Not saved' : 'Not created'} action={<Button size="sm" onClick={() => setIds(ids.filter((x) => !taken.ids.includes(x)))}>Take {taken.ids.length === 1 ? 'it' : 'them'} out here</Button>}>Nexus said no: {taken.words}</Banner>}
      {open.length > 0 && <Banner tone="warning" title={`${many(open.length, 'campaign')} ${open.length === 1 ? 'is' : 'are'} in another schedule`} action={held ? undefined : <span className="ads-row tight"><Button size="sm" onClick={() => setMoving(new Set([...moving, ...open.map((c) => c.campaign)]))}>Move {open.length === 1 ? 'it' : 'them'} here</Button><Button size="sm" onClick={() => setIds(ids.filter((x) => !open.some((c) => c.campaign === x)))}>Leave {open.length === 1 ? 'it' : 'them'} there</Button></span>}>{open.slice(0, 3).map((c) => `“${nameOf(c.campaign)}” is in “${c.plan.name}”`).join(', ')}{open.length > 3 && `, and ${open.length - 3} more`}. A campaign can be in one schedule that is on.</Banner>}
      {going.length > 0 && <Banner tone="info" title={`${many(going.length, 'campaign')} ${going.length === 1 ? 'moves' : 'move'} here when you save`} action={held ? undefined : <Button size="sm" onClick={() => setMoving(new Set())}>Do not move</Button>}>First “{[...new Set(going.map((c) => c.plan.name))].join('”, “')}” gives {going.length === 1 ? 'its' : 'their'} budget back, then this schedule takes over.</Banner>}
    </Card>
  )
  const theWeek = (
    <Card step={2} done={used.size > 0} title="The week, in money" sub="Start from a ready week, or pick a level and paint: click, drag, press a day or an hour."
      right={<div className="ads-row tight"><Menu align="right" label={<><LayoutTemplate size={13} aria-hidden /> Templates</>} triggerProps={{ className: 'nds-btn sm' }} items={[
        { id: 'evening', label: 'Evenings, more money', description: '+50% from 18:00 to 23:00, every day', disabled: !!held, onSelect: () => useWeek('t', paint(emptyWeek(), READY[0]!.key, (_d, h) => h >= 18 && h < 23)) }, { id: 'sale', label: 'Sale week', description: '+50% every day, all hours', disabled: !!held, onSelect: () => useWeek('t', emptyWeek(READY[0]!.key)) }, { id: 'night', label: 'Quiet nights', description: '−30% from 00:00 to 07:00', disabled: !!held, onSelect: () => useWeek('t', paint(emptyWeek(), READY[4]!.key, (_d, h) => h < 7)) },
        { id: 's', separator: true }, { id: 'copy', label: 'Copy from another schedule…', disabled: !!held || !plans.some((p) => p.id !== id), onSelect: () => setWin('copy') }, { id: 'save', label: 'Save this week as a template…', description: 'Planned', disabled: true },
      ]} /><SegmentedControl size="sm" ariaLabel="Week or list" value={view} onChange={setView} options={[{ value: 'week', label: 'Week' }, { value: 'list', label: 'List' }]} /></div>}>
      {start.odd.length > 0 && sameMoneyWeek(was, d) && <Banner tone="info" title="It has times that are no full hours">{start.odd.join(', ')}. They stay as they are while you do not change the week. When you paint, the week is saved in full hours.</Banner>}
      {newKind && <Banner tone="info" title="Its days begin at another time now">Before, this schedule counted the days of Amazon (from 01:00 or 02:00 in Rome). With hours in it, a day counts from 00:00 to 24:00 in Rome.</Banner>}
      <div className="ads-starters ads-m-ready" role="group" aria-label="Ready weeks">{starters.map((s) => <SelectableCard key={s.key} title={s.name} selected={picked === s.key} heldReason={held ?? (s.week ? null : s.why)} aside={picked === s.key ? undefined : <Sparkles size={14} aria-hidden />} onSelect={() => { if (s.week) useWeek(s.key, s.week) }}>{s.why}{s.does && <b className="d">{s.does}</b>}</SelectableCard>)}</div>
      <MoneyPalette {...painter} brush={brush} onBrush={setBrush} week={d.week} />
      {brushLevel && <LevelBox level={brushLevel} onChange={setLevel} onNew={() => setWin({ levels: 'new' })} onAll={() => setWin({ levels: brush })} kit={kit} readOnly={!!held} />}
      <div className="ads-row"><span className="ads-sub">All other hours: <b>each campaign’s own budget</b></span><span className="ads-grow" />{!held && <>
        <ToolbarButton size="sm" icon={<Undo2 size={15} />} label="Undo" disabled={!past.length} onClick={undo} /><ToolbarButton size="sm" icon={<Redo2 size={15} />} label="Redo" disabled={!future.length} onClick={redo} />
        <Menu align="right" label={<><Copy size={13} aria-hidden /> Copy a day</>} triggerProps={{ className: 'nds-btn sm' }} items={[{ id: 'wd', label: 'Monday to Tuesday–Friday', onSelect: () => step(copyDay(d.week, 0, [1, 2, 3, 4])) }, { id: 'all', label: 'Monday to every day', onSelect: () => step(copyDay(d.week, 0, [1, 2, 3, 4, 5, 6])) }, { id: 'sat', label: 'Saturday to Sunday', onSelect: () => step(copyDay(d.week, 5, [6])) }, { id: 'line', separator: true }, ...DAYS_LONG.map((name, i) => ({ id: `d${i}`, label: `${name} to every day`, onSelect: () => step(copyDay(d.week, i, [0, 1, 2, 3, 4, 5, 6])) })).slice(1)]} />
        <Button size="sm" onClick={() => step(emptyWeek(brush))}><PaintBucket size={13} aria-hidden /> Fill all</Button><Button size="sm" onClick={() => step(emptyWeek())}><Eraser size={13} aria-hidden /> Clear</Button></>}</div>
      {view === 'week' ? <MoneyPainter {...painter} week={d.week} onChange={held ? undefined : change} onStroke={settle} brush={brush} bars={shownBars} now={now} /> : <MoneyList {...painter} week={d.week} brush={brush || READY[0]!.key} onWeek={held ? undefined : step} />}
      {noHours && bars !== 'empty' ? <span className="ads-sub">No bars in the week: Amazon sent no numbers by hour for these campaigns.</span> : <div className="ads-row"><span className="ads-sub">Bars show</span><SegmentedControl size="sm" overflow="scroll" ariaLabel="Bars show" value={bars} onChange={(v) => setBars(v as BarsOf)} options={[{ value: 'empty', label: 'No money left' }, ...(['Orders', 'Sales', 'Spend', 'ACoS', 'Clicks'] as const).filter((m) => !noMoney || !needsMoney(m)).map((m) => ({ value: m, label: m })), { value: 'none', label: 'Nothing' }]} />
        <Listbox size="sm" width={132} ariaLabel="Days read" value={String(days)} onChange={(v) => setDays(Number(v))} options={[14, 30, 60, 90].map((v) => ({ value: String(v), label: `Last ${v} days` }))} /><span className="ads-grow" /><span className="ads-small ads-muted">{bars === 'empty' && empty.data && empty.data.days < days ? (empty.data.days ? `Nexus has seen ${many(empty.data.days, 'day')} of these campaigns. ` : 'Nexus has not watched these campaigns yet. ') : ''}Rome time, all hours</span></div>}
      {used.size > 0 && <><div className="ads-mix" role="img" aria-label="Share of the 168 hours by level">{mix.map((m) => <i key={m.l.key} style={{ flex: m.n, ...shade(m.l) }} />)}</div><div className="ads-mix-legend">{mix.map((m) => <span key={m.l.key} style={shade(m.l)}><i />{m.l.name} <b>{m.n} h</b></span>)}</div></>}
      <TwoNumbers grid={grid} said={`${dateWords(ymd(from))} to ${dateWords(ymd(to))}`} campaigns={known.length} symbol={symbol} noMoney={noMoney} prefs={d.prefs} onPrefs={(prefs) => setD({ ...d, prefs })} error={hours.error} onRetry={() => void hours.again()} />
    </Card>
  )
  const theDates = (
    <Card step={3} title="Dates" sub="Not needed for a normal schedule. For a sale week, give it a start and an end.">
      <div className="ads-three"><Field label="Starts" hint={d.start ? undefined : 'No first day: it counts from now'}><DateField value={d.start} clearable onChange={(v) => setD({ ...d, start: v })} /></Field>
        <Field label="Ends" error={dates && !d.never && !dates.includes('needs') ? dates : undefined}><div className="ads-row ads-field-row"><Toggle checked={d.never} disabled={!!held} onChange={(v) => setD({ ...d, never: v })} aria-label="Never ends" /> <span>Never ends</span>{!d.never && <DateField value={d.end} min={d.start || undefined} onChange={(v) => setD({ ...d, end: v })} ariaLabel="The last day" />}</div></Field>
        <Field label="Clock"><Listbox width="100%" ariaLabel="Clock" value={zone} disabled={!!held} onChange={(v) => setD({ ...d, timezone: v })} options={[{ value: ROME, label: 'Rome, Berlin, Paris, Madrid' }, ...(![ROME, 'Europe/London'].includes(zone) || (stored && ![ROME, 'Europe/London'].includes(stored.timezone)) ? [{ value: [ROME, 'Europe/London'].includes(zone) ? stored!.timezone : zone, label: [ROME, 'Europe/London'].includes(zone) ? stored!.timezone : zone }] : []), { value: 'Europe/London', label: zone === 'Europe/London' ? 'London' : 'London, planned', disabled: zone !== 'Europe/London' }]} /></Field></div>
      {ended && <Banner tone="warning" title={`It ended on ${dateWords(d.end)}`}>It sets nothing until you give it a later last day.</Banner>}
      <div className="ads-col"><b className="ads-h">Dates left out</b><span className="ads-sub">On these days the schedule does nothing: each campaign has its own budget. A budget it had set is given back.</span>
        {d.out.map((o, i) => <div className="ads-win" key={i}><span className="ads-m-outname"><Input size="sm" value={o.name} disabled={!!held} placeholder="Its name" aria-label="Name of these dates" onChange={(e) => setOut(i, { name: e.target.value })} /></span><span className="ads-sub">from</span><span className="ads-m-outname"><DateField size="sm" value={o.from} ariaLabel="First day" onChange={(v) => setOut(i, { from: v, ...(o.to < v ? { to: v } : {}) })} /></span><span className="ads-sub">to</span><span className="ads-m-outname"><DateField size="sm" value={o.to} min={o.from || undefined} ariaLabel="Last day" onChange={(v) => setOut(i, { to: v })} /></span><span className="ads-grow" />{!held && <ToolbarButton size="sm" tone="danger" icon={<Trash2 size={14} />} label={`Remove ${o.name || 'these dates'}`} onClick={() => setOut(i, null)} />}</div>)}
        {!held && <div className="ads-row"><Button size="sm" onClick={() => setD({ ...d, out: [...d.out, { name: '', from: today, to: today }] })}><CalendarOff size={13} aria-hidden /> Leave out dates</Button><span className="ads-sub">Quick:</span>{nextHolidays(today).filter((q) => !d.out.some((o) => o.from === q.from && o.to === q.to)).map((q) => <Button key={q.name} size="xs" variant="quiet" onClick={() => setD({ ...d, out: [...d.out, q] })}><Plus size={11} aria-hidden /> {q.name}, {dateWords(q.from)}{q.to !== q.from && ` to ${dateWords(q.to)}`}</Button>)}</div>}</div>
    </Card>
  )
  const run = <Card step={4} title="How it runs" sub="You can change this at any time, with one click in the list."><div className="ads-two" role="radiogroup" aria-label="How it runs"><RadioCard name="run" checked={d.auto} selected={d.auto} disabled={!!held} onChange={() => setD({ ...d, auto: true })} title="Auto" description="Works within 15 minutes after you save. Nexus writes only when the hour changes level, and gives every budget back." /><RadioCard name="run" checked={!d.auto} selected={!d.auto} disabled={!!held} onChange={() => setD({ ...d, auto: false })} title="Off" description="Only save it. It moves no money until you switch it to Auto." /></div>{edit && was.auto && !d.auto && <Banner tone="info" title="Off gives every budget back">When you save, the budgets this schedule holds go back to their own value.</Banner>}</Card>
  return (<>
    <MakerPage crumb={edit ? was.name : 'New schedule'} title={edit ? was.name : 'New budget schedule'} subtitle={SUB} back={LIST} dirty={dirty} busy={busy} save={edit ? 'Save changes' : <Swap now={d.auto ? 'Create and start' : 'Create, stay off'} all={['Create and start', 'Create, stay off']} />} held={hold} onSave={() => void save()} notice={notice}
      message={need.length || dates || (bigWords && d.auto) ? <span className="ads-missing"><AlertTriangle size={15} aria-hidden /> {need.length ? <>Still missing: {need.length > 1 ? `${need.slice(0, -1).join(', ')} and ${need.at(-1)}` : need[0]}</> : dates ?? `${bigWords}. Make the step smaller`}</span>
        : !d.auto ? <span className="ads-said"><b>{d.name.trim()}</b><span><i aria-hidden>·</i>{many(ids.length, 'campaign')} · saved, moves no money</span></span> : later ? <><b>Starts on {later}</b></> : seen ? <span className="ads-m-saidline"><b>{edit && was.auto ? 'Runs now:' : 'Starts within 15 minutes:'}</b> {at.key ? `${euro(base, currency)} → ${euro(sumAt(at, owns), currency)} a day now` : `${euro(base, currency)} a day now, as before`}{next && <>, then {euro(sumAt(levelOf(d.levels, next.key), owns), currency)} at {whenWords(now, next)}</>}</span> : <span className="ads-said"><b>{d.name.trim()}</b><span><i aria-hidden>·</i>{many(ids.length, 'campaign')}</span></span>}
      aside={<ScheduleLive week={d.week} levels={d.levels} kit={kit} now={now} auto={d.auto} runs={edit && was.auto} later={later} empty={empty.data} noHours={noHours} left={noMoney ? null : monthLeft(month.data, [...new Set(camps.map((c) => c.marketplace ?? ''))])} engine={b.engine.sets ? null : b.engine.state === 'stopped' ? 'Nexus is stopped now.' : b.engine.state === 'ask' ? 'Amazon is on “Ask me”, so schedules set nothing by themselves.' : 'The budget schedules are switched off for this business.'} twoClocks={stored?.type === 'budget-multiplier' && !newKind} onPaint={held ? null : (on) => { const l = brushLevel && !brushLevel.dead && !brushLevel.whole && sumAt(brushLevel, owns) > base ? brushLevel : d.levels.find((x) => x.key === READY[0]!.key) ?? READY[0]!; if (!d.levels.some((x) => x.key === l.key)) setD((x) => ({ ...x, levels: [...x.levels, l] })); step(paint(d.week, l.key, on)) }} />}
      actions={edit ? <Button size="sm" asChild><AdsLink href={`/marketing/ads/rules-automation/budget/new-schedule?copy=${id}`}><Copy size={13} aria-hidden /> Copy this schedule</AdsLink></Button> : undefined}
      sections={[{ id: 'who', label: 'Campaigns', content: who }, { id: 'week', label: 'The week', content: theWeek }, { id: 'days', label: 'Dates', content: theDates }, { id: 'run', label: 'How it runs', content: run }, ...(edit ? [{ id: 'hist', label: 'History', content: <History id={id!} /> }] : [])]} />
    {win && win !== 'copy' && <AllLevels levels={d.levels} first={win.levels} used={used} kit={kit} onSave={setLevels} onClose={() => setWin(null)} />}
    {win === 'copy' && <CopyWindow plans={plans.filter((p) => p.id !== id)} onTake={(p) => { useWeek('copy', p.week, p.levels); setWin(null) }} onClose={() => setWin(null)} />}
  </>)
}

function CopyWindow({ plans, onTake, onClose }: { plans: readonly Plan[]; onTake: (p: Plan) => void; onClose: () => void }) {
  return (
    <Modal open className="ads-m-top" onClose={onClose} size="lg" title="Copy the week of another schedule" subtitle="Only the week and its levels come here. Its campaigns stay there." footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button></>}>
      {plans.length ? <ul className="ads-m-copy">{plans.map((p) => <li key={p.id}><MoneyWeek week={p.week} levels={p.levels} owns={p.owns} currency={p.currency} /><span className="ads-two-line"><b>{p.name}</b><em>{joined(saysOf(p))}</em></span><Button size="sm" onClick={() => onTake(p)}>Use this week</Button></li>)}</ul> : <EmptyState title="There is no other schedule" description="Start from a ready week instead." />}
    </Modal>
  )
}

const FIELD: Record<string, string> = { name: 'its name', type: 'hours or whole days', campaigns: 'its campaigns', windows: 'the week', timezone: 'its clock', chartPrefs: '', startDate: 'its first day', endDate: 'its last day', neverExpire: 'its end', excludeDates: 'the dates left out', enabled: '' }
interface Version { id: string; at: string; by: string; name: string | null; what: 'made' | 'changed'; fields: string[]; on: boolean | null }
function History({ id }: { id: string }) {
  const read = useRead<{ items: Version[] }>(`money-pages/schedules/${encodeURIComponent(id)}/history`), items = read.data?.items
  const said = (v: Version) => { if (v.what === 'made') return 'Schedule made'; const only = v.fields.length === 1 && v.fields[0] === 'enabled', words = [...new Set(v.fields.map((f) => FIELD[f] ?? f).filter(Boolean))]; return only ? (v.on ? 'Switched to Auto' : 'Switched off') : words.length >= 6 ? 'Saved from this page: the week, campaigns, dates or name' : `Changed ${words.join(', ') || 'its page settings'}` }
  return (
    <Card title="History" sub="Who changed this schedule. Money it moved stands in its window, under “What it did”.">
      {!items ? read.error ? <NotRead what="The history" onRetry={() => void read.again()} /> : <ReadingLines rows={2} label="the history" /> : items.length ? <Table label="Versions" density="roomy" stackOnPhone columns={['When', 'Who', 'What changed', '']} widths={['20%', '18%', '40%', '22%']} rows={items.map((v, i) => ({ id: v.id, cells: [whenSaid(v.at), v.name ?? (v.by === 'you' ? 'You' : v.by), said(v), i ? <span key="b" className="ads-row tight"><Button size="sm" heldReason="Planned: the old weeks are not kept yet">Go back to this…</Button><Planned why="The old weeks are not kept yet" /></span> : <Tag key="n" tone="info">Now</Tag>] }))} /> : <p className="ads-sub">No change is written down yet.</p>}
    </Card>
  )
}
