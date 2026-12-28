'use client'

/**
 * New hourly plan, and "Change the plan": what the ads pay in every hour of the week, on one page.
 *
 *   address   ?plan=<id> change that plan · ?copy=<id> a new one like it · ?hours=6.15-18&level=<key> hours picked in the map
 *             ?campaigns=<id,id> campaigns picked in the list · ?template=<id> a ready week · ?scheduleId=<id> an old schedule, opened as a new plan.
 *
 * Nothing is written before Save (a level "for all plans" and a new level have their own button and say so). Save sends the
 * whole plan (`planBody`): what nobody touched goes back exactly as it came. Special days of a new plan are written right
 * after it, because they need its id.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarPlus, Check, Copy, Eraser, LayoutTemplate, PaintBucket, Redo2, Trash2, Undo2, WandSparkles } from 'lucide-react'
import { Banner, DateField, Field, Listbox, Menu } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Select, Skeleton, Tag, Toggle, ToolbarButton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage } from '../../_frame'
import { CampaignPicker, type PickCampaign, type PickGroup } from '../../_parts/CampaignPicker'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/Table'
import { MakerPage } from '../../_parts/MakerPage'
import { NotRead, ReadingLines } from '../../_parts/states'
import { currencySymbol } from '../../_shell/adsMarkets'
import { CHANGE_NEEDS_MONEY } from '../../_shared/whole'
import { emitAdsChange } from '../_shared/adsBus'
import { detectScheduleConflicts } from './_model/scheduleConflicts'
import { notSponsoredSentence, savePlan } from './_model/planSave'
import { call, useRead } from './_data/api'
import { acosOf, cents, engineWords, statusOf } from './_data/board'
import { pricesOf, type Touch, type Writes } from './_data/plan'
import { useHourly } from './_data/useHourly'
import { classicDraft, type ClassicSchedule } from './_model/classic'
import { CLOCKS, clockOf, daySaid, whenSaid } from './_model/clock'
import { addUp, bestHours, bestOf, ENOUGH_ORDERS, HOUR_NUMBERS, hourCell, hourGrid, isHourNumber, needsMoney, sameDaySales, sureWords, type HourCellWire, type HourGrid, type HourNumber } from './_model/hourNumbers'
import { isLow, levelIn, levelOf, levelSays, type LevelRow } from './_model/levels'
import { draftOf, hidesValues, isDirty, newDraft, planBody, saveHeld, splitValues, type PlanDraft, type StoredPlan } from './_model/planDraft'
import { oneLevel, type SpecialDraft } from './_model/special'
import { readyWeeks, type WeekTemplate } from './_model/starters'
import { copyDay, DAYS_LONG, emptyWeek, engineDayBegins, hh, HOURS, lostLowHours, momentIn, paint, paintSpots, sameWeek, spotsFromText, spotWords, weekOf, windowsToSave, type Week } from './_model/week'
import { AllLevels, type LevelScope, type LevelUse, type OwnState } from './_parts/AllLevels'
import { Lv } from './_parts/bits'
import { LevelPanel } from './_parts/LevelPanel'
import { PlanLive } from './_parts/PlanLive'
import { SalesChart } from './_parts/SalesChart'
import { firstSpecial, SpecialWindow } from './_parts/SpecialWindow'
import { TemplatesWindow } from './_parts/TemplatesWindow'
import { Versions } from './_parts/Versions'
import { LevelPalette, WeekList, WeekPainter, type Bars } from './_parts/WeekPainter'
import { NotDone } from '../../_parts/NotDone'
import { lostWords, refusedLine } from '../../_shared/lostWords'
import './hours.css'

export const HOURLY_BIDS = '/marketing/ads/rules-automation/dayparting'
const DAYS_READ = [7, 14, 30, 60, 90, 180]
const daysWords = (d: number) => `Last ${d} days`
/** `GET /advertising/campaigns/:id/product-dayparting`: the real orders of the whole product line, not of ads only. */
interface Family { parentName: string | null; demand: { grid: FamilyCell[][]; hasData: boolean; familyOrders: number } | null; smoothed?: { grid: FamilyCell[][] } }
interface FamilyCell { orders: number; revenueCents?: number }

/** The value a person stopped changing for a moment: the server is not asked at every stroke. */
function useSettled<T>(value: T, ms: number): T {
  const key = JSON.stringify(value), [settled, setSettled] = useState(value), latest = useRef(value); latest.current = value
  useEffect(() => { const t = window.setTimeout(() => setSettled(latest.current), ms); return () => window.clearTimeout(t) }, [key, ms])
  return settled
}

interface Start { draft: PlanDraft; specials: SpecialDraft[]; note?: 'classic'; /** The plan it began with, to change or to copy. */ source?: StoredPlan }

export function HourlyPlan() {
  const params = useSearchParams(), planId = params?.get('plan') || null, copyId = params?.get('copy') || null, classicId = params?.get('scheduleId') || null, templateId = params?.get('template') || null
  const { board, rows, read, options, levels, again } = useHourly({ runtime: false })
  const events = useRead<{ items: Array<SpecialDraft & { id: string }> }>(planId ?? copyId ? `rank-schedule-groups/${planId ?? copyId}/events` : null)
  const classic = useRead<{ rule: ClassicSchedule }>(classicId ? `automation-rules/${classicId}` : null)
  const templates = useRead<{ items: WeekTemplate[] }>(templateId ? 'rank-templates' : null)
  const stored = board.data?.plans.find((p) => p.id === (planId ?? copyId)) ?? null
  // What the page began with, for this address: the plan as it was read then. A new answer of the server does not wipe the work.
  const start = useRef<(Start & { of: string }) | null>(null), of = params?.toString() ?? ''
  if (start.current && start.current.of !== of) start.current = null

  if (!start.current && read && board.data && (!classicId || classic.data) && (!templateId || templates.data) && (!(planId ?? copyId) || events.data)) {
    const rest = rows.some((r) => r.key === 'rest-of-search') ? 'rest-of-search' : ''
    const hours = spotsFromText(params?.get('hours') ?? null), level = params?.get('level') || 'own-top', asked = (params?.get('campaigns') ?? '').split(',').filter((id) => board.data!.campaigns.some((c) => c.id === id))
    const specials = (events.data?.items ?? []).map((e) => ({ id: e.id, name: e.name, startsAt: e.startsAt, endsAt: e.endsAt, windows: e.windows, defaultTargetKey: e.defaultTargetKey, enabled: e.enabled }))
    if (stored && planId) start.current = { of, draft: draftOf(stored), specials, source: stored }
    // A campaign can be in one plan only: a copy takes the week and the values, not the campaigns.
    else if (stored) start.current = { of, source: stored, draft: { ...draftOf(stored), name: '', campaignIds: [], campaignOwn: {}, portfolioId: '', auto: false }, specials: specials.filter((s) => new Date(s.endsAt).getTime() > Date.now()).map(({ id: _id, ...s }) => ({ ...s, enabled: false })) }
    else if (classic.data) start.current = { of, draft: classicDraft(classic.data.rule, newDraft(rest), new Set(board.data.campaigns.map((c) => c.id))), specials: [], note: 'classic' }
    else {
      const d = newDraft(rest), ready = templateId ? [...readyWeeks(new Set(rows.map((r) => r.key))), ...(templates.data?.items ?? [])].find((t) => t.id === templateId) : undefined
      start.current = { of, draft: { ...d, week: paintSpots(ready ? weekOf(ready.windows) : d.week, hours, level), rest: ready ? ready.defaultTargetKey ?? '' : d.rest, campaignIds: asked }, specials: [] }
    }
  }
  const missing = !!read && !!(planId ?? copyId) && !stored
  if (missing) return <AdsPage title="This plan is not there any more" crumb="Plan"><Banner tone="warning" title="Somebody deleted it" action={<Button size="sm" asChild><AdsLink href={HOURLY_BIDS}>All hourly plans</AdsLink></Button>}>Its campaigns run with your own bids.</Banner></AdsPage>
  if (!start.current || !read || !board.data) {
    const failed = (!board.data && board.error) || (!levels.data && levels.error) || (!!(planId ?? copyId) && !events.data && events.error) || (classicId && !classic.data && classic.error) || (templateId && !templates.data && templates.error)
    return <AdsPage title={planId ? 'Change the plan' : 'New hourly bid plan'} subtitle="Decide what your ads pay in every hour of the week. Nexus sets it by itself." crumb={planId ? 'Change the plan' : 'New plan'}>{failed ? <NotRead what={planId ? 'This plan' : 'What a plan needs'} onRetry={() => { void again(); void events.again(); void classic.again(); void templates.again() }}>Nothing is changed. Your plans go on as before.</NotRead> : <ReadingLines rows={8} label="the plan" />}</AdsPage>
  }
  return <Maker key={of} start={start.current} planId={planId} hourly={{ board: board.data, rows, plans: read.plans, campaigns: read.campaigns, options: options.data, optionsError: options.error, again }} />
}

interface MakerProps {
  start: Start; planId: string | null
  hourly: { board: NonNullable<ReturnType<typeof useHourly>['board']['data']>; rows: LevelRow[]; plans: NonNullable<ReturnType<typeof useHourly>['read']>['plans']; campaigns: NonNullable<ReturnType<typeof useHourly>['read']>['campaigns']; options: ReturnType<typeof useHourly>['options']['data']; optionsError: string | null; again: () => Promise<void> }
}
function Maker({ start, planId, hourly }: MakerProps) {
  const router = useRouter(), may = usePermission('ads.campaigns.manage'), seesMoney = usePermission('financials.adspend.view')
  const { board, rows, plans, options } = hourly, edit = planId !== null
  // The plan as it was opened: a save compares with it, and sends what nobody touched as it came.
  const [stored, setStored] = useState(() => board.plans.find((p) => p.id === planId) ?? null), [was, setWas] = useState(start.draft)
  const [d, setD] = useState(start.draft), [specials, setSpecials] = useState(start.specials), [specialWas, setSpecialWas] = useState(start.specials)
  const [past, setPast] = useState<Week[]>([]), [future, setFuture] = useState<Week[]>([]), stroke = useRef<Week | null>(null)
  const [brush, setBrush] = useState(() => (rows.some((r) => r.key === 'own-top') ? 'own-top' : rows[0]?.key ?? '')), [scope, setScope] = useState<LevelScope>('here')
  const [view, setView] = useState('week'), [picking, setPicking] = useState(!start.draft.campaignIds.length)
  const [win, setWin] = useState<null | 'levels' | 'fresh' | 'templates' | { special: SpecialDraft }>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [nameError, setNameError] = useState(''), [said, setSaid] = useState('')
  const [ends, setEnds] = useState(false)

  // Somebody else (or Claude, or another tab) saved this plan while it is open here: a save would write over it unseen.
  const live = edit ? board.plans.find((p) => p.id === planId) ?? null : null, moved = !!live && !!stored && live.changedAt !== stored.changedAt && !busy
  const take = (p: NonNullable<typeof stored>) => { setStored(p); setWas(draftOf(p)); setD(draftOf(p)); latest.current = draftOf(p).week; stroke.current = null; setPast([]); setFuture([]) }

  // ── campaigns: a whole portfolio is always in, as the server saves it ──
  const byId = useMemo(() => new Map(board.campaigns.map((c) => [c.id, c])), [board]), strays = useMemo(() => new Map(board.strays.map((c) => [c.id, c])), [board])
  const folder = useMemo(() => (d.portfolioId ? board.campaigns.filter((c) => c.portfolioId === d.portfolioId).map((c) => c.id) : []), [board, d.portfolioId])
  const ids = useMemo(() => [...new Set([...d.campaignIds, ...folder])], [d.campaignIds, folder])
  const ownThere = useCallback((id: string) => {
    const other = board.plans.find((p) => p.id !== planId && p.campaignIds.includes(id))
    return other ? splitValues(other.values, other.campaignIds).campaigns[id] : (board.own[id] as PlanDraft['campaignOwn'][string] | undefined)
  }, [board, planId])
  /** A campaign brings its own level values along; one that goes takes them away again. */
  const setCampaigns = useCallback((next: string[]) => setD((x) => {
    const own = { ...x.campaignOwn }
    for (const id of next) if (!x.campaignIds.includes(id) && !own[id]) { const v = was.campaignOwn[id] ?? ownThere(id); if (v && Object.keys(v).length) own[id] = v }
    for (const id of Object.keys(own)) if (!next.includes(id)) delete own[id]
    return { ...x, campaignIds: next, campaignOwn: own }
  }), [was, ownThere])
  const setFolder = (portfolioId: string) => { setD((x) => ({ ...x, portfolioId })); const more = portfolioId ? board.campaigns.filter((c) => c.portfolioId === portfolioId).map((c) => c.id) : []; if (more.length) setCampaigns([...new Set([...d.campaignIds, ...more])]) }
  // Campaigns that are new in the portfolio join with the next save: the server takes them in. They bring their own values too.
  const joiners = useMemo(() => folder.filter((id) => !d.campaignIds.includes(id)), [folder, d.campaignIds])
  const draft = useMemo((): PlanDraft => {
    const own = Object.fromEntries(joiners.flatMap((id) => { const v = ownThere(id); return v && Object.keys(v).length ? [[id, v]] : [] }))
    return joiners.length && Object.keys(own).length ? { ...d, campaignIds: ids, campaignOwn: { ...own, ...d.campaignOwn } } : d
  }, [d, ids, joiners, ownThere])
  const nameOf = (id: string) => byId.get(id)?.name ?? strays.get(id)?.name ?? 'A campaign that is gone'
  const people = useMemo(() => ids.map((id) => ({ id, name: nameOf(id) })), [ids, byId, strays])
  const pool = useMemo((): PickCampaign[] => board.campaigns.map((c) => {
    const acos = acosOf({ spend: c.spendCents ?? null, sales: c.salesCents ?? null })
    return { id: c.id, name: c.name, market: c.marketplace, program: 'sp', status: statusOf(c.status), targeting: c.targeting === 'AUTO' ? 'Auto' : c.targeting === 'MANUAL' ? 'Manual' : '', portfolioId: c.portfolioId, numbers: c.spendCents === undefined ? '' : `${cents(c.spendCents, c.currency, 0)}${acos != null ? ` · ACoS ${Math.round(acos)}%` : ''}` }
  }), [board])
  const products = useMemo((): PickGroup[] => (options?.productLines ?? []).map((p) => ({ id: p.id, name: p.name, sub: `${p.sku} · ${p.variations} ${p.variations === 1 ? 'variation' : 'variations'}`, campaignIds: p.campaigns })), [options])
  const conflicts = useMemo(() => detectScheduleConflicts(ids, Object.fromEntries(board.plans.flatMap((p) => p.campaignIds.map((id) => [id, { groupId: p.id, groupName: p.name }]))), planId ?? undefined), [ids, board, planId])
  /** A campaign of the plan's portfolio joins at every save, so only the others can stay in their plan. */
  const loose = useMemo(() => conflicts.filter((c) => !folder.includes(c.campaignId)), [conflicts, folder])

  // ── what the server says about it, while it is made ──
  const asked = useSettled({ campaignIds: ids, timezone: d.timezone }, 400)
  const touch = useRead<Touch>('hourly-plans/touch', { body: asked })
  const values = useMemo(() => ({ ...(Object.keys(d.planOwn).length ? { '*': d.planOwn } : {}), ...d.campaignOwn }), [d.planOwn, d.campaignOwn])
  const week = useSettled({ campaignIds: ids, windows: windowsToSave(stored?.windows, d.week), defaultTargetKey: d.rest || null, values, levels: rows.map((r) => [r.key, r.biasPct, r.lanes, r.bidMode, r.pause]) }, 600)
  const { levels: _levels, ...weekAsk } = week
  const writes = useRead<Writes>('hourly-plans/writes', { body: weekAsk })
  const prices = useMemo(() => pricesOf(touch.data && ids.length ? touch.data : null), [touch.data, ids.length])
  const symbol = currencySymbol(touch.data?.currencies.length === 1 ? touch.data.currencies[0] : byId.get(ids[0] ?? '')?.currency ?? 'EUR'), examples = touch.data?.exampleBidCents ?? []

  // ── levels ──
  const inWeek = useMemo(() => new Set(d.week.flat()), [d.week])
  const shownRows = useMemo(() => rows.filter((r) => (!r.scopeCampaignId && !r.scopeProductId) || (r.scopeCampaignId && ids.includes(r.scopeCampaignId)) || inWeek.has(r.key) || d.rest === r.key || r.key === brush), [rows, ids, inWeek, d.rest, brush])
  const levels = useMemo(() => shownRows.map((r) => levelOf(r, d.planOwn[r.key])), [shownRows, d.planOwn])
  const brushRow = rows.find((r) => r.key === brush) ?? null
  const use = useCallback((key: string): LevelUse => ({ hours: d.week.flat().filter((k) => k === key).length + (d.rest === key ? d.week.flat().filter((k) => !k).length : 0), others: plans.filter((p) => p.id !== planId && (p.rest === key || p.week.some((r) => r.includes(key)))).map((p) => p.name) }), [d.week, d.rest, plans, planId])
  const onOwn = (next: OwnState) => setD((x) => ({ ...x, planOwn: next.planOwn, campaignOwn: next.campaignOwn }))

  // ── the week: one drag or one button is one step back ──
  // `latest` is the week as it was painted last, known at once: React may draw a fast hand a moment later.
  const latest = useRef(d.week)
  const setWeek = useCallback((next: Week) => { latest.current = next; setD((x) => ({ ...x, week: next })) }, [])
  const change = useCallback((next: Week) => { if (!sameWeek(latest.current, next)) { stroke.current ??= latest.current; setWeek(next) } }, [setWeek])
  // The week between two drags. What is said over the painter follows this one: a line that comes while a person drags would
  // move the hours away under the pointer, and paint another day.
  const [calm, setCalm] = useState(d.week)
  useEffect(() => { if (!stroke.current) setCalm(d.week) }, [d.week])
  const settle = useCallback(() => { const before = stroke.current; stroke.current = null; setCalm(latest.current); if (before) { setPast((p) => [...p.slice(-99), before]); setFuture([]) } }, [])
  const step = (next: Week) => { change(next); settle() }
  const undo = () => { const w = past.at(-1); if (w) { setFuture([d.week, ...future]); setPast(past.slice(0, -1)); setWeek(w) } }
  const redo = () => { const w = future[0]; if (w) { setPast([...past, d.week]); setFuture(future.slice(1)); setWeek(w) } }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable], [role=dialog]')) return
      e.preventDefault(); if (e.shiftKey) redo(); else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── the bars ──
  const [over, setOver] = useState<HourNumber | 'none'>('Orders'), [days, setDays] = useState(180), [whose, setWhose] = useState('family'), [smooth, setSmooth] = useState(false)
  const first = ids[0] ?? null
  const family = useRead<Family>(first ? `campaigns/${encodeURIComponent(first)}/product-dayparting?windowDays=${days}` : null, { keep: false })
  // A person who may not see money: the server leaves it out, and the page does not make a 0 of it.
  const noMoney = !!touch.data && touch.data.middleBidCents === undefined
  const familyHas = !!family.data?.demand?.hasData
  // What the shop sold is left out for a person who may not see it: then there is no graph of zeros.
  const familySales = family.data?.demand?.grid?.[0]?.[0]?.revenueCents !== undefined, onFamily = whose === 'family' && familyHas && (over === 'Orders' || (over === 'Sales' && familySales))
  const adsIds = whose !== 'family' && whose !== 'all' && ids.includes(whose) ? [whose] : ids
  const hours = useRead<{ windowDays: number; daysWithData: number; cells: HourCellWire[] }>(ids.length && over !== 'none' && !onFamily && !family.loading ? 'hourly-plans/hours' : null, { body: { campaignIds: adsIds, timezone: d.timezone, days } })
  const familyGrid = useMemo((): HourGrid | null => {
    const g = (smooth ? family.data?.smoothed?.grid : null) ?? family.data?.demand?.grid
    // The API's week begins on Sunday; the page's on Monday.
    return g ? DAYS_LONG.map((_, day) => HOURS.map((h) => { const c = g[(day + 1) % 7]?.[h]; return { cost: 0, sales: c?.revenueCents ?? 0, orders: c?.orders ?? 0, clicks: 0, views: 0 } })) : null
  }, [family.data, smooth])
  const grid = useMemo(() => (over === 'none' || !ids.length ? null : onFamily ? familyGrid : hours.data ? hourGrid(hours.data.cells) : null), [over, ids.length, onFamily, familyGrid, hours.data])
  const number: HourNumber = over === 'none' ? 'Orders' : over
  const bars = useMemo((): Bars | null => {
    if (!grid || !grid.flat().some((c) => hourCell(number, c).v > 0)) return null
    const cells = grid.map((r) => r.map((c) => hourCell(number, c, symbol))), top = Math.max(...cells.flat().map((c) => c.v)) || 1
    const cols = HOURS.map((h) => hourCell(number, addUp(grid.map((r) => r[h]!)), symbol).v), high = Math.max(...cols) || 1, ends = grid.map((r) => addUp(r)), best = bestOf(number, ends)
    return { of: number, days: `in ${onFamily ? days : hours.data?.windowDays ?? days} days`, at: (day, h) => ({ v: cells[day]![h]!.v / top, words: cells[day]![h]!.words }), hour: (h) => cols[h]! / high, end: (day) => ({ words: hourCell(number, ends[day]!, symbol).words, best: day === best }) }
  }, [grid, number, symbol, days, onFamily, hours.data])
  const facts = useMemo(() => {
    if (!grid || !bars) return null
    const h = bestOf(number, HOURS.map((x) => addUp(grid.map((r) => r[x]!)))), day = bestOf(number, grid.map(addUp)), orders = Math.round(addUp(grid.flat()).orders)
    return h < 0 ? null : { hour: hh(h), day: DAYS_LONG[day] ?? '', orders }
  }, [grid, bars, number])
  // Orders only say when to push: the whole product line's when it is known, else what the ads sold.
  const orderGrid = familyHas ? familyGrid : touch.data ? hourGrid(touch.data.hours.cells) : null, best = orderGrid ? bestHours(orderGrid.map((r) => r.map((c) => c.orders))) : null
  const paintBest = () => { if (!best) return; const key = brush && !levels.find((l) => l.key === brush)?.low ? brush : 'own-top'; step(paint(d.week, key, (day, h) => best.days.includes(day) && best.hours.includes(h))); setSaid(`Painted ${best.hours.length} hours on ${best.days.length === 7 ? 'every day' : best.days.map((x) => DAYS_LONG[x]).join(', ')} with “${levelIn(levels, key).name}”: the hours with the most orders. Undo takes it back.`) }

  // ── save ──
  const now = momentIn(d.timezone, new Date(board.now)), engine = engineWords(board.engine), auto = d.auto === true
  const twin = plans.some((p) => p.id !== planId && p.name.trim().toLowerCase() === d.name.trim().toLowerCase() && (p.stored.portfolioId ?? '') === d.portfolioId)
  // The values of its levels hold prices, which are hidden from who may not see money. The server keeps them in a save (keep-hidden.ts), but a copy would be without them.
  const blind = hidesValues(start.source ?? stored, seesMoney)
  const held = !may ? 'You may look at this plan, not change it. Ask the owner of the business.' : blind ? CHANGE_NEEDS_MONEY : twin || nameError ? 'This name is used already' : saveHeld({ ...d, campaignIds: ids })
  const newSpecials = specials.filter((s) => !s.id)
  const changed = isDirty(was, d)
  const dirty = !busy && may && (changed || (!edit && specials !== specialWas && specials.length > 0) || (!edit && ids.length > 0))
  const saving = useRef(false)
  const save = async () => {
    if (saving.current) return
    saving.current = true; setBusy(true); setError(''); setNameError('')
    const { reply: res, answer, lost, off } = await savePlan(call, { id: edit ? planId : null, body: { ...planBody(stored, draft) }, specials: edit ? [] : newSpecials.map(({ id: _id, ...s }) => s) })
    if (!res.ok || !answer.ok) {
      saving.current = false; setBusy(false)
      if (res.status === 409) { setNameError(res.error); document.getElementById('hourly-plan-name')?.focus() } else setError(res.error || lostWords())
      return
    }
    emitAdsChange('ads.schedule.changed')
    setWas(d); setSpecialWas(specials)
    const q = new URLSearchParams({ saved: edit ? 'changed' : auto && !off ? 'started' : 'made', plan: answer.id! })
    if (answer.leftOut.length) q.set('left', String(answer.leftOut.length))
    if (lost.length) q.set('days', String(lost.length))
    try { window.sessionStorage.setItem('nexus.ads.hourly.saved', JSON.stringify({ name: d.name.trim(), left: notSponsoredSentence(answer.leftOut), lost, off })) } catch { /* the list says it shorter */ }
    router.push(`${HOURLY_BIDS}?${q}`)
  }

  // ── special days ──
  const saveSpecial = async (s: SpecialDraft): Promise<string | null> => {
    if (!edit) { setSpecials((all) => { const at = all.indexOf((win as { special: SpecialDraft }).special); return at < 0 ? [...all, s] : all.map((x, i) => (i === at ? s : x)) }); return null }
    const { id, ...body } = s, res = await call<SpecialDraft & { id: string }>(id ? 'PATCH' : 'POST', `rank-schedule-groups/${planId}/events${id ? `/${id}` : ''}`, body)
    if (!res.ok || !res.body) return res.error
    emitAdsChange('ads.schedule.changed')
    const got = { ...s, id: res.body.id }
    setSpecials((all) => (id ? all.map((x) => (x.id === id ? got : x)) : [...all, got]))
    return null
  }
  const dropSpecial = async (s: SpecialDraft) => {
    if (s.id) { const res = await call('DELETE', `rank-schedule-groups/${planId}/events/${s.id}`); if (!res.ok) { setError(refusedLine(s.name, 'is still there.', res.error)); return } emitAdsChange('ads.schedule.changed') }
    setSpecials((all) => all.filter((x) => x !== s))
  }
  const switchSpecial = async (s: SpecialDraft, on: boolean) => {
    // On opens the window, so a person sees what changes; off counts at once.
    if (on) { setWin({ special: { ...s, enabled: true } }); if (!s.id) setSpecials((all) => all.filter((x) => x !== s)); return }
    if (s.id) { const res = await call('PATCH', `rank-schedule-groups/${planId}/events/${s.id}`, { enabled: false }); if (!res.ok) { setError(refusedLine(s.name, 'still works.', res.error)); return } emitAdsChange('ads.schedule.changed') }
    setSpecials((all) => all.map((x) => (x === s ? { ...x, enabled: false } : x)))
  }

  const mix = [...levels.map((l) => ({ key: l.key, l, n: d.week.flat().filter((k) => k === l.key).length })), { key: '', l: levelIn(levels, d.rest), n: d.week.flat().filter((k) => !k).length }].filter((m) => m.n > 0)
  const shade = (m: (typeof mix)[number]) => ({ '--lv': m.key ? m.l.color : `color-mix(in srgb, ${m.l.color} 30%, var(--nds-surface-sunken))` }) as React.CSSProperties
  const begins = engineDayBegins(d.timezone, new Date(board.now)), lost = lostLowHours(calm, d.rest, (k) => isLow(levelIn(levels, k)), begins), money = prices.money ?? ((c: number) => (c / 100).toFixed(2))
  const plural = (n: number) => `${n} ${n === 1 ? 'campaign' : 'campaigns'}`
  const nameWords = nameError || (twin ? 'You have a plan with this name. Give this one another name, or open the old plan.' : '')

  // While a person paints, only the week is drawn again: the cards that do not show it keep what they drew.
  const who = useMemo(() => (
    <Card step={1} done={!!ids.length && !!d.name.trim() && !nameWords} title="Name and campaigns" sub="One plan sets all campaigns you add here. A campaign can be in one plan only.">
      <div className="ads-two">
        <Field label="Plan name" error={nameWords || undefined}><Input id="hourly-plan-name" value={d.name} maxLength={120} disabled={!may} onChange={(e) => { const name = e.target.value; setNameError(''); setD((x) => ({ ...x, name })) }} placeholder="For example: Jackets Italy, evenings" /></Field>
        <Field label="Whole portfolio" hint={hourly.optionsError && !options ? 'The names of the portfolios could not be read' : 'New campaigns of the portfolio join when the plan is saved again'}><Listbox searchable width="100%" ariaLabel="Whole portfolio" value={d.portfolioId} onChange={setFolder} disabled={!may} options={[{ value: '', label: 'None, I pick campaigns' }, ...(options?.portfolios ?? []).map((p) => ({ value: p.externalPortfolioId, label: p.name })), ...(d.portfolioId && !options?.portfolios.some((p) => p.externalPortfolioId === d.portfolioId) ? [{ value: d.portfolioId, label: `Portfolio ${d.portfolioId}` }] : [])]} /></Field>
      </div>
      {picking && may ? (
        <>
          <CampaignPicker pool={pool} portfolios={(options?.portfolios ?? []).map((p) => ({ id: p.externalPortfolioId, name: p.name }))} products={products} picked={ids} onPicked={setCampaigns} stays={folder.length ? { ids: folder, why: 'It comes with the portfolio. To leave one out, choose “None, I pick campaigns”' } : undefined} note="Sponsored Products only · an hourly plan can set only these" />
          {d.portfolioId && folder.length > 0 && <p className="ads-small ads-sub">All {plural(folder.length)} of the portfolio are in. To leave one out, choose “None, I pick campaigns”.</p>}
        </>
      ) : (
        <div className="ads-picked-line"><Check size={15} aria-hidden /><b>{plural(ids.length)} added</b>{people.slice(0, 2).map((c) => <Tag key={c.id} truncate title={c.name}>{c.name}</Tag>)}{ids.length > 2 && <Tag>+{ids.length - 2} more</Tag>}<span className="ads-grow" />{may && <Button size="sm" onClick={() => setPicking(true)}>Change campaigns</Button>}</div>
      )}
      {edit && d.portfolioId === was.portfolioId && joiners.length > 0 && <p className="ads-small ads-sub">{plural(joiners.length)} of the portfolio {joiners.length === 1 ? 'is' : 'are'} not in the plan yet: {joiners.length === 1 ? 'it joins' : 'they join'} with your next save.</p>}
      {conflicts.length > 0 && (
        <Banner tone="warning" title={`${conflicts.length === 1 ? '1 campaign runs' : `${conflicts.length} campaigns run`} in another plan now`} action={loose.length > 0 && may ? <Button size="sm" onClick={() => setCampaigns(d.campaignIds.filter((id) => !loose.some((c) => c.campaignId === id)))}>Leave {loose.length < conflicts.length ? loose.length : loose.length === 1 ? 'it' : 'them'} there</Button> : undefined}>
          {conflicts.slice(0, 3).map((c) => `“${nameOf(c.campaignId)}” is in “${c.groupName}”`).join(', ')}{conflicts.length > 3 && `, and ${conflicts.length - 3} more`}. When you save, {conflicts.length === 1 ? 'it moves' : 'they move'} here.{loose.length < conflicts.length && ` ${!loose.length ? (conflicts.length === 1 ? 'It comes' : 'They come') : `${conflicts.length - loose.length} come`} with the portfolio: to leave one out, choose “None, I pick campaigns”.`}
        </Banner>
      )}
    </Card>
  ), [d.name, d.portfolioId, d.campaignIds, ids, people, pool, products, options, hourly.optionsError, folder, joiners, conflicts, loose, picking, nameWords, may, edit, was, setCampaigns])
  const theWeek = (
    <Card step={2} done={d.week.some((r) => r.some(Boolean))} title="The week" sub="Pick a level, then paint: click, drag, press a day or an hour."
      right={<div className="ads-row tight">
        {may && <Button size="sm" variant="tonal" heldReason={best ? null : !ids.length ? 'Add campaigns first' : family.loading || (touch.loading && !touch.data) ? 'Reading what sells when…' : `Not enough orders yet to say it (at least ${ENOUGH_ORDERS})`} onClick={paintBest}><WandSparkles size={13} aria-hidden /> Paint my best hours</Button>}
        <Button size="sm" onClick={() => setWin('templates')}><LayoutTemplate size={13} aria-hidden /> Templates</Button>
        <SegmentedControl size="sm" ariaLabel="Week, list or chart" value={view} onChange={setView} options={[{ value: 'week', label: 'Week' }, { value: 'list', label: 'List' }, { value: 'chart', label: 'Chart' }]} />
      </div>}>
      <LevelPalette levels={levels} prices={prices} brush={brush} onBrush={setBrush} week={d.week} />
      {brushRow && <LevelPanel row={brushRow} own={d} onOwn={onOwn} campaigns={people} week={d.week} use={use(brush)} prices={prices} symbol={symbol} examples={examples} scope={scope} onScope={setScope} onNew={() => setWin('fresh')} onAll={() => setWin('levels')} onRows={hourly.again} readOnly={!may} />}
      <div className="ads-row">
        <span className="ads-sub">All other hours hold</span>
        <span className="ads-rest-select"><Select size="sm" value={d.rest} disabled={!may} onChange={(e) => { const rest = e.target.value; setD((x) => ({ ...x, rest })) }} aria-label="Level for all other hours"><option value="">Nothing, leave my bids as they are</option>{levels.map((l) => <option key={l.key} value={l.key}>{l.name} · {levelSays(l, money)}</option>)}{d.rest && !levels.some((l) => l.key === d.rest) && <option value={d.rest}>Deleted level · holds nothing</option>}</Select></span>
        <span className="ads-grow" />
        {may && <>
          <ToolbarButton size="sm" icon={<Undo2 size={15} />} label="Undo" disabled={!past.length} onClick={undo} />
          <ToolbarButton size="sm" icon={<Redo2 size={15} />} label="Redo" disabled={!future.length} onClick={redo} />
          <Menu align="right" label={<><Copy size={13} aria-hidden /> Copy a day</>} triggerProps={{ className: 'nds-btn sm' }} items={[
            { id: 'wd', label: 'Monday to Tuesday–Friday', onSelect: () => step(copyDay(d.week, 0, [1, 2, 3, 4])) }, { id: 'all', label: 'Monday to every day', onSelect: () => step(copyDay(d.week, 0, [1, 2, 3, 4, 5, 6])) }, { id: 'sat', label: 'Saturday to Sunday', onSelect: () => step(copyDay(d.week, 5, [6])) },
            { id: 'line', separator: true }, ...DAYS_LONG.map((name, i) => ({ id: `d${i}`, label: `${name} to every day`, onSelect: () => step(copyDay(d.week, i, [0, 1, 2, 3, 4, 5, 6])) })).slice(1),
          ]} />
          <Button size="sm" onClick={() => step(emptyWeek(brush))}><PaintBucket size={13} aria-hidden /> Fill all</Button>
          <Button size="sm" onClick={() => step(emptyWeek())}><Eraser size={13} aria-hidden /> Clear</Button>
        </>}
      </div>
      {said && <Banner tone="info" onDismiss={() => setSaid('')}>{said}</Banner>}
      {lost.size > 0 && <Banner tone="warning" title={lost.size === 1 ? '1 low hour of the week does not work' : `${lost.size} low hours of the week do not work`}>{spotWords(lost)}: the ads run on with the bid of the hour before. Nexus lowers a campaign at most 2 times a day, and its day begins at {hh(begins)} here. Join two blocks, or take one away.</Banner>}
      {view === 'chart' ? (grid ? <SalesChart key={number} grid={grid} first={number} symbol={symbol} familyOnly={onFamily} noSales={!familySales} noMoney={noMoney} /> : <p className="ads-sub">{!ids.length ? 'Add campaigns, then you see what sold when.' : over === 'none' ? 'Choose a number under “Bars show”.' : 'Reading what sold when…'}</p>)
        : view === 'week' ? <WeekPainter week={d.week} onChange={may ? change : undefined} onStroke={settle} brush={brush} rest={d.rest} levels={levels} prices={prices} bars={bars} now={now} />
        : <WeekList week={d.week} levels={levels} prices={prices} brush={brush} onWeek={may ? step : undefined} />}
      <div className="ads-row">
        <span className="ads-sub">Bars show</span>
        <Listbox size="sm" width={186} ariaLabel="Bars show" value={over} onChange={(v) => { const n = v === 'none' ? 'none' : isHourNumber(v) ? v : 'Orders'; setOver(n); if (whose === 'family' && n !== 'none' && n !== 'Orders' && !(n === 'Sales' && familySales)) setWhose('all') }} options={[...HOUR_NUMBERS.filter((m) => !noMoney || !needsMoney(m)).map((m) => ({ value: m, label: m })), { value: 'none', label: 'Nothing' }]} />
        <Listbox size="sm" width={132} ariaLabel="Days read" value={String(days)} onChange={(v) => setDays(Number(v))} options={DAYS_READ.map((v) => ({ value: String(v), label: daysWords(v) }))} />
        <Listbox size="sm" width={218} ariaLabel="Whose numbers" value={whose === 'family' && (!familyHas || (over === 'Sales' && !familySales)) ? 'all' : whose} onChange={(v) => { setWhose(v); if (v === 'family' && over !== 'Orders' && !(over === 'Sales' && familySales)) setOver('Orders') }} searchable options={[...(familyHas ? [{ value: 'family', label: `Whole ${family.data?.parentName ?? 'product'} family` }] : []), { value: 'all', label: !ids.length ? 'Your campaigns' : ids.length === 1 ? 'Its campaign' : `All ${plural(ids.length)}` }, ...(ids.length > 1 ? people.map((c) => ({ value: c.id, label: c.name })) : [])]} />
        <Checkbox checked={smooth && onFamily} disabled={!onFamily} onChange={(e) => setSmooth(e.target.checked)} label="Smooth with the market" />
        <span className="ads-grow" />
        {(family.loading && !family.data) || (hours.loading && !hours.data) ? <Skeleton width={180} /> : facts && <span className="ads-small ads-sub">Best hour <b>{facts.hour}</b> · best day <b>{facts.day}</b> · {facts.orders.toLocaleString('en-GB')} orders read, {sureWords(facts.orders)}{!onFamily && sameDaySales(number) && '. Sales of the same day only'}</span>}
      </div>
      <div className="ads-mix" role="img" aria-label={`Share of the 168 hours by level: ${mix.map((m) => `${m.key ? m.l.name : 'all other hours'} ${m.n}`).join(', ')}`}>{mix.map((m) => <i key={m.key || 'rest'} style={{ ...shade(m), flex: m.n }} />)}</div>
      <div className="ads-mix-legend">{mix.map((m) => <span key={m.key || 'rest'} style={shade(m)}><i /><span>{m.key ? m.l.name : 'All other hours'}</span> <b>{m.n} h</b></span>)}</div>
    </Card>
  )
  const theDays = useMemo(() => (
    <Card step={3} title="Special days and time" sub="Not needed for a normal plan. A special day replaces the week and ends by itself." right={may && <Button size="sm" variant="tonal" onClick={() => setWin({ special: firstSpecial(levels.find((l) => l.key === 'own-top-allout')?.key ?? levels[0]?.key ?? '') })}><CalendarPlus size={13} aria-hidden /> Add a special day</Button>}>
      {specials.length > 0 && (
        <Table label="Special days" columns={['Special day', 'From', 'To', 'Does', 'Works', '']} widths={['24%', '18%', '18%', '20%', '10%', '10%']} rows={specials.map((s, i) => {
          const one = oneLevel(s), over_ = new Date(s.endsAt).getTime() <= Date.now()
          return { id: s.id ?? `new-${i}`, cells: [
            may ? <Button key="n" variant="link" inline wrap onClick={() => setWin({ special: s })}><b>{s.name}</b></Button> : <b key="n">{s.name}</b>, daySaid(s.startsAt, d.timezone), daySaid(s.endsAt, d.timezone, true),
            one !== null ? <Lv key="l" level={levelIn(levels, one)} /> : <span key="l">Another week</span>,
            over_ ? <Tag key="t">Over</Tag> : <Toggle key="t" checked={s.enabled} disabled={!may} onChange={(on) => void switchSpecial(s, on)} aria-label={`${s.name} works`} />,
            may ? <ToolbarButton key="x" size="sm" tone="danger" icon={<Trash2 size={14} />} label={`Remove ${s.name}`} onClick={() => void dropSpecial(s)} /> : ''] }
        })} />
      )}
      <div className="ads-three">
        <Field label="Time zone"><Listbox width="100%" ariaLabel="Time zone" value={clockOf(d.timezone).value} disabled={!may} onChange={(v) => setD((x) => ({ ...x, timezone: clockOf(was.timezone).value === v ? was.timezone : v }))} options={[...CLOCKS.map((c) => ({ value: c.value, label: c.label })), ...(CLOCKS.some((c) => c.value === clockOf(d.timezone).value) ? [] : [{ value: d.timezone, label: d.timezone }])]} /></Field>
        <Field label={<>Starts <Tag>Planned</Tag></>}><DateField value="" onChange={() => {}} disabled placeholder="At once" ariaLabel="Starts, planned" /></Field>
        <Field label={<>Ends <Tag>Planned</Tag></>}><div className="ads-row ads-field-row"><Toggle checked={!ends} onChange={() => setEnds(!ends)} aria-label="Never ends" /><span>Never ends</span>{ends && <DateField value="" onChange={() => {}} disabled placeholder="A day" ariaLabel="Ends, planned" />}</div></Field>
      </div>
      <div className="ads-row"><span className="ads-sub">Leave out <Tag>Planned</Tag></span><Button size="xs" heldReason="Planned: it does nothing yet">Dates</Button><span className="ads-small ads-sub">“Planned” does nothing yet. To stop a plan for some days, use a special day.</span></div>
    </Card>
  ), [specials, d.timezone, was.timezone, levels, ends, may, planId])
  const run = (
    <Card step={4} title="How it runs" sub="You can change this at any time, also from the list.">
      <div className="ads-two" role="radiogroup" aria-label="How it runs">
        <RadioCard name="run" checked={auto} selected={auto} disabled={!may} onChange={() => setD((x) => ({ ...x, auto: true }))} title="Auto" description="Nexus sets the level of each hour by itself, and writes only when the hour changes." />
        <RadioCard name="run" checked={d.auto === false} selected={d.auto === false} disabled={!may} onChange={() => setD((x) => ({ ...x, auto: false }))} title="Off" description="Only save the plan. It sets nothing, and gives back every bid it holds low." />
      </div>
      {auto && board.test && <Banner tone="info">Amazon is in test mode: the plan runs, and nothing goes to Amazon.</Banner>}
      {auto && !board.test && engine && <Banner tone="warning" title="It would set nothing now">{engine} The plan is saved as Auto and begins when that changes.</Banner>}
    </Card>
  )
  return (
    <>
      <MakerPage amazonOnly="plan" crumb={edit ? was.name : 'New plan'} title={edit ? was.name : 'New hourly bid plan'} subtitle="Decide what your ads pay in every hour of the week. Nexus sets it by itself." back={HOURLY_BIDS} dirty={dirty} busy={busy}
        save={edit ? 'Save changes' : auto ? 'Create and start' : 'Create plan'} held={edit && !changed && !held ? 'Nothing is changed yet' : held} onSave={() => void save()}
        message={<span className="ads-said"><b>{d.name.trim() || 'No name yet'}</b><span><i aria-hidden>·</i>{plural(ids.length)} · {auto ? (edit && was.auto ? 'works within 15 minutes' : 'starts within 15 minutes') : edit && was.auto ? 'stops, and every low bid goes back' : 'saved, it sets nothing yet'}</span></span>}
        notice={error ? <NotDone title="Not saved" words={error} onDismiss={() => setError('')} /> : moved ? <Banner tone="warning" title={`This plan was saved somewhere else, ${whenSaid(live!.changedAt).replace(/^[TY]/, (x) => x.toLowerCase())}`} action={<Button size="sm" onClick={() => take(live!)}>Read it again</Button>}>{changed ? 'Save writes your version over it. To see the new one first, read it again: what you changed here is lost then.' : 'You see the one of before.'}</Banner> : start.note === 'classic' ? <Banner tone="info" title="Made from an old schedule">Look at the week before you save. The old schedule goes on until you switch it off in All automations.</Banner> : undefined}
        aside={<PlanLive week={d.week} rest={d.rest} levels={levels} prices={prices} now={now} auto={auto} lost={lost} campaigns={ids.length} touch={touch} writes={writes} engine={engine} />}
        sections={[
          { id: 'who', label: 'Campaigns', content: who }, { id: 'week', label: 'The week', content: theWeek }, { id: 'days', label: 'Special days', content: theDays }, { id: 'run', label: 'How it runs', content: run },
          ...(edit ? [{ id: 'hist', label: 'History', content: <Card title="History" sub="Every saved version of this plan. Going back keeps the newer ones."><Versions planId={planId} levels={levels} timezone={d.timezone} held={!may ? 'You may look, not change' : changed ? 'Save or leave your changes first' : null} onBack={async (words) => {
            const res = await call<NonNullable<typeof stored> & { updatedAt: string }>('GET', `rank-schedule-groups/${planId}`)
            if (res.ok && res.body) take({ ...stored!, ...res.body, changedAt: res.body.updatedAt })
            setSaid(words)
          }} /></Card> }] : []),
        ]} />
      {typeof win === 'object' && win && <SpecialWindow start={win.special} others={specials} plan={{ week: d.week, rest: d.rest }} timezone={d.timezone} levels={levels} prices={prices} campaigns={ids.length} closed={touch.data?.closed.length ?? null} running={auto} onClose={() => setWin(null)} onSave={saveSpecial} />}
      {win === 'templates' && <TemplatesWindow levels={levels} plans={plans} here={{ week: d.week, rest: d.rest, windows: windowsToSave(stored?.windows, d.week), name: d.name, onUse: (t) => { step(weekOf(t.windows)); setD((x) => ({ ...x, rest: t.defaultTargetKey ?? '' })); setSaid(`The week is “${t.name}” now. Undo takes the hours back.`) } }} onClose={() => setWin(null)} onDone={setSaid} />}
      {(win === 'levels' || win === 'fresh') && <AllLevels rows={shownRows} own={d} campaigns={people} week={d.week} use={use} prices={prices} symbol={symbol} examples={examples} start={brush || (shownRows[0]?.key ?? '')} fresh={win === 'fresh'} onClose={() => setWin(null)} onOwn={onOwn} onRows={async (key) => { await hourly.again(); if (key) setBrush(key) }} />}
    </>
  )
}
