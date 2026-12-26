'use client'

/**
 * Budgets: what moves a day budget by itself (rules, schedules), which campaigns run out of money and when, and the hours
 * that prove it. One read for the board, one for the rules; nothing is asked per row. A new mode is a draft until "Look and
 * save"; nothing here writes on the first press.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { History, Inbox, Plus } from 'lucide-react'
import { Banner, EmptyState, Menu, useNarrow, type MenuItemDef, type Metric } from '@/design-system/components'
import { EditModeBar, type FilterDimension } from '@/design-system/patterns'
import { modeColumn, type ColDef } from '@/design-system/grid'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, ChannelMark, marketName, useWhere } from '../../_frame'
import { ListCard } from '../../_parts/ListCard'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Name, Tiles, joined } from '../../_parts/money/Fit'
import { headRoom, roomFor } from '../../_parts/money/room'
import { many, oneCurrency } from '../../_parts/money/format'
import { Facts, Num2, useLeave } from '../../_parts/money/parts'
import { AskWindow } from '../_money/AskWindow'
import { MODES, MODE_WORD } from '../bid/rules/bidRulesModel'
import { pickMode, ruleInMarkets, type ModeDraft, type RuleLine } from '../_money/rules'
import { RulesView } from '../_money/RulesView'
import { useRuleTasks, type Said } from '../_money/RuleTasks'
import { RuleWindow } from '../_money/RuleWindow'
import { useMoneyRules } from '../_money/useMoneyRules'
import { useRead } from '../dayparting/_data/api'
import { relativeWords, whenSaid } from '../dayparting/_model/clock'
import { addUp, hourCell, hourGrid } from '../dayparting/_model/hourNumbers'
import { HOURS, whenWords } from '../dayparting/_model/week'
import { makerHref } from '../_maker/kinds'
import { useSavedRule } from '../_maker/OpenMaker'
import { inMarkets, ownOf, type EmptyHours, type HoursRead, type Plan, type RunsOut as Runs } from './_data/board'
import { useBudgets } from './_data/useBudgets'
import { filterOf, isView, modernQuery, type FilterKey } from './_model/address'
import { dateWords, daysWords, isTrouble, nowWords, saysOf, stateOf } from './_model/words'
import { MoneyWeek } from './_parts/bits'
import { EbayBudgets } from './_parts/EbayBudgets'
import { HourCard, type HourView } from './_parts/HourCard'
import { driesOf, RunsOut, RUNS_OUT } from './_parts/RunsOut'
import { NEW_SCHEDULE, ScheduleWindow } from './_parts/ScheduleWindow'
import { useScheduleTasks } from './_parts/scheduleTasks'
import { AnchorWindow, StartWindow, type StartView } from './_parts/StartWindow'
import '../dayparting/hours.css'
import '../_maker/maker.css'

const PATH = '/marketing/ads/rules-automation/budget', TITLE = 'Budgets', SUB = 'How much a campaign may spend in one day. Here you see what moves it, and when the money is gone.'
const VIEWS = [{ value: 'rules', label: 'Rules' }, { value: 'schedules', label: 'Schedules' }], STEPS = [{ value: 'OFF', label: 'Off' }, { value: 'AUTO', label: 'Auto' }]
const LOOK_ONLY = 'You may look, not change', EIGHT_WEEKS = 8
const ENGINE = { on: '', stopped: 'Nexus is stopped, so no rule and no schedule changes a budget now.', ask: 'Amazon is on “Ask me”, so schedules set nothing by themselves.', off: 'The budget schedules are switched off for this business, so none sets anything.' } as const

/** A cell never draws over the next one: its words end in dots, or its column is wide enough. */
const CELL = 'nds-ag-cell nds-ag-cell-clip'
export function Budgets() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), may = usePermission('ads.campaigns.manage')
  const query = params?.toString() ?? '', modern = useMemo(() => modernQuery(query, 'budget'), [query])
  useEffect(() => { if (modern !== null) router.replace(`${PATH}${modern ? `?${modern}` : ''}`, { scroll: false }) }, [modern, router])
  const log = <Button size="sm" asChild><AdsLink href="/marketing/ads/changelog"><History size={13} aria-hidden /> Change log</AdsLink></Button>, page = { title: TITLE, subtitle: SUB, where: { only: ['amazon', 'ebay'] }, actions: log }
  if (modern !== null || !where.ready) return <AdsPage {...page}><ReadingLines rows={8} label="the budgets" /></AdsPage>
  if (where.only('ebay')) return <AdsPage {...page}><EbayBudgets where={where} held={may ? null : LOOK_ONLY} /></AdsPage>
  return <AdsPage {...page}><AmazonBudgets held={may ? null : LOOK_ONLY} /></AdsPage>
}

const START_VIEWS: readonly StartView[] = ['moved', 'none', 'all']
interface PlanLine { id: string; name: string; says: string; plan: Plan; mode: string; pending: boolean }

function AmazonBudgets({ held }: { held: string | null }) {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), phone = useNarrow()
  const { board, options, plans, byId, asked, productOf } = useBudgets(), rules = useMoneyRules('budget', asked), b = board.data
  const [said, setSaid] = useState<Said | null>(null), [ruleDraft, setRuleDraft] = useState<ModeDraft>({}), [planDraft, setPlanDraft] = useState<Record<string, boolean>>({})

  // ── the address ──
  const q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params])
  const put = useCallback((next: Record<string, string | null>) => {
    // The bar "Where" writes its own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString()
    router.replace(`${PATH}${text ? `?${text}` : ''}`, { scroll: false })
  }, [router])
  const view = isView(q.get('view')), tab = q.get('tab'), openRule = q.get('rule'), openPlan = q.get('schedule'), archived = q.get('archived') === '1', start = q.get('start'), by = (['hour', 'day', 'week'].includes(q.get('by') ?? '') ? q.get('by') : 'hour') as HourView
  const chosen = (k: FilterKey) => filterOf(q, k), filter = (k: FilterKey) => (v: string[]) => put({ [`f.${k}`]: v.join(',') || null }), on = (k: string) => q.get(k) === '1', flip = (k: string) => (v: boolean) => put({ [k]: v ? '1' : null })
  const clear = () => put({ ...Object.fromEntries(['mode', 'portfolio', 'product', 'campaign', 'status'].map((k) => [`f.${k}`, null])), waits: null, back: null, ended: null, archived: null })
  const open = useCallback((id: string, t?: string) => put({ rule: id, schedule: null, tab: t ?? null }), [put]), show = useCallback((id: string, t?: string) => put({ schedule: id, rule: null, tab: t ?? null }), [put])

  // ── the chosen markets ──
  const markets = useMemo(() => (where.choice.markets === null && where.choice.places === null ? null : [...new Set(where.places.filter((p) => p.channel.toLowerCase() === 'amazon').flatMap((p) => p.market ?? []))]), [where.choice, where.places])
  const inside = useMemo(() => inMarkets(markets), [markets]), whereWords = !markets ? 'all markets' : markets.map((m) => marketName(m)).join(' and ') || 'the chosen markets'
  const campaigns = useMemo(() => (b?.campaigns ?? []).filter(inside.camp), [b, inside]), minePlans = useMemo(() => plans?.filter(inside.plan) ?? null, [plans, inside])
  const mineRules = useMemo(() => rules.lines?.filter((l) => ruleInMarkets(l.rule, markets)).map((l): RuleLine => { const pick = ruleDraft[l.id]; return pick ? { ...l, mode: { ...l.mode, set: pick, acts: pick, heldBy: null }, pending: true } : l }) ?? null, [rules.lines, markets, ruleDraft])
  const live = campaigns.filter((c) => c.status === 'ENABLED'), all = () => where.set({ markets: null, places: null })

  // ── the evidence ──
  // The list first: these two read weeks of numbers, and their cards stand under it.
  const listed = rules.lines !== null || !!rules.error || !!board.error
  const runs = useRead<Runs>(listed ? 'money-pages/runs-out?days=14' : null), marketsAsk = markets?.length ? markets.join(',') : ''
  const hours = useRead<HoursRead>(listed ? `dayparting/heatmap?${new URLSearchParams({ scope: 'all', weeks: String(EIGHT_WEEKS), ...(marketsAsk ? { marketplace: marketsAsk } : {}) })}` : null), empty = useRead<EmptyHours>('money-pages/empty-hours', { body: { markets, days: EIGHT_WEEKS * 7, timezone: 'Europe/Rome' } })
  const dries = useMemo(() => driesOf(runs.data, new Map(campaigns.filter((c) => c.status === 'ENABLED').map((c) => [c.id, c]))), [runs.data, campaigns]), noMoney = !!b && b.campaigns.every((c) => c.budgetCents === undefined), mixed = oneCurrency(live.length ? live : campaigns) === null
  const hourly = useMemo(() => { if (!hours.data?.hasData) return null; const grid = hourGrid(hours.data.cells), what = noMoney || mixed ? 'Orders' as const : 'Sales' as const; return { of: what.toLowerCase(), at: HOURS.map((h) => hourCell(what, addUp(grid.map((r) => r[h]!))).v) } }, [hours.data, noMoney, mixed])

  const again = useCallback(() => { void board.again(); void rules.again(); void runs.again() }, [board.again, rules.again, runs.again])
  const ruleTasks = useRuleTasks({ kind: 'budget', lines: rules.lines ?? [], say: setSaid, after: again, saved: (ids) => setRuleDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))) })
  const planTasks = useScheduleTasks({ plans: plans ?? [], now: b?.now ?? '', say: setSaid, after: again, saved: (ids) => setPlanDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))) })
  const changes = Object.keys(ruleDraft).length + Object.keys(planDraft).length, leave = useLeave(changes)
  const onView = (v: string) => leave.guard(() => { setRuleDraft({}); setPlanDraft({}); put({ view: v === 'rules' ? null : v, archived: null, 'f.mode': null, 'f.status': null, waits: null, back: null, ended: null }) })

  useSavedRule((id, kind) => setSaid({ tone: 'success', title: kind === 'created' ? 'The rule is made' : 'Your changes are saved', words: `${rules.lines?.find((l) => l.id === id)?.name ? `“${rules.lines.find((l) => l.id === id)!.name}” is in the list. ` : ''}Nothing changed at Amazon because of this.` }))
  // What the page that makes a schedule says after a save.
  useEffect(() => {
    if (!q.get('done')) return
    try { const s = JSON.parse(window.sessionStorage.getItem('nexus.ads.budget.saved') ?? 'null') as Said | null; window.sessionStorage.removeItem('nexus.ads.budget.saved'); if (s?.title) setSaid({ tone: s.tone, title: s.title, words: s.words }) } catch { /* the list says it all the same */ }
    put({ done: null }); again()
  }, [q, put, again])

  // ── the filters ──
  const hit = (want: readonly string[], has: readonly (string | null | undefined)[]) => !want.length || has.some((x) => want.includes(String(x ?? '')))
  const [mode, portfolio, product, campaign, status] = (['mode', 'portfolio', 'product', 'campaign', 'status'] as const).map(chosen) as [string[], string[], string[], string[], string[]]
  const fits = (ids: readonly string[]) => hit(portfolio, ids.map((id) => byId.get(id)?.portfolioId)) && hit(product, ids.flatMap((id) => productOf.get(id) ?? [])) && hit(campaign, ids)
  const shownRules = mineRules?.filter((l) => l.rule.archived === archived && hit(mode, [l.rule.mode.set]) && fits(l.rule.campaignIds) && (!on('waits') || l.rule.waiting > 0)) ?? null
  const shownPlans = minePlans?.filter((p) => hit(mode, [p.on ? 'AUTO' : 'OFF']) && fits(p.draft.campaigns.map((c) => c.id)) && hit(status, p.camps.map((c) => c.status)) && (!on('back') || (p.on && p.stored.states.some((x) => isTrouble(x.word)))) && (!on('ended') || p.phase !== 'over')) ?? null
  const portfolios = (options.data?.portfolios ?? []).map((p) => ({ value: p.externalPortfolioId, label: p.name })), products = (options.data?.productLines ?? []).map((p) => ({ value: p.id, label: p.name }))
  const multi = (key: FilterKey, label: string, opts: Array<{ value: string; label: string; count?: number }>): FilterDimension => ({ key, label, kind: 'multiselect', options: opts, value: chosen(key), onChange: filter(key), searchable: opts.length > 8 })
  const names = [...campaigns].sort((x, y) => x.name.localeCompare(y.name)).map((c) => ({ value: c.id, label: c.name })), archive = mineRules?.filter((l) => l.rule.archived).length ?? 0

  // ── the list of schedules ──
  const planMenu = (l: PlanLine): MenuItemDef[] => {
    const p = l.plan, shut = held ? { disabled: true, description: held } : {}
    return [{ id: 'o', label: 'Open', onSelect: () => show(p.id) }, { id: 'e', label: held ? 'Look at the schedule' : 'Change the schedule…', onSelect: () => router.push(`${NEW_SCHEDULE}?schedule=${p.id}`) }, ...(phone && !held ? [{ id: 'm', label: p.on ? 'Switch off…' : 'Switch to Auto…', onSelect: () => planTasks.askModes({ [p.id]: !p.on }) }] : []), { id: 'c', label: 'Copy…', ...shut, onSelect: () => router.push(`${NEW_SCHEDULE}?copy=${p.id}`) }, { id: 'n', label: 'Rename…', ...shut, onSelect: () => planTasks.askRename(p.id) }, { id: 't', label: 'Save as template…', disabled: true, description: 'Planned' }, { id: 'h', label: 'What it did', onSelect: () => show(p.id, 'did') }, { id: 's', separator: true }, { id: 'x', label: 'Delete, give budgets back…', tone: 'danger', ...shut, onSelect: () => planTasks.askDelete([p.id]) }]
  }
  const nowRoom = useMemo(() => Math.max(roomFor(196, (plans ?? []).map((p) => nowWords(p).v)), roomFor(0, (plans ?? []).map((p) => nowWords(p).s), 11.5)), [plans])
  const planCols = useMemo((): ColDef<PlanLine>[] => ([
    { colId: 'name', headerName: 'Schedule', flex: 1, minWidth: 236, cellClass: CELL, autoHeight: true, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: l }: { data: PlanLine }) => <span className="ads-mr-n"><ChannelMark channel="amazon" size={16} /><span className="ads-two-line"><b><Name full={l.name} /></b><em>{joined(l.says)}</em></span></span> },
    { width: 124, ...modeColumn<PlanLine>('mode', { header: 'Mode', steps: STEPS, pending: (l) => l.pending }) },
    { colId: 'week', headerName: 'The week', width: 160, sortable: false, cellClass: CELL, valueGetter: (p) => p.data?.says, cellRenderer: ({ data: { plan: p } }: { data: PlanLine }) => <MoneyWeek week={p.week} levels={p.levels} owns={p.owns} currency={p.currency} now={p.phase === 'on' ? p.now : null} /> },
    { colId: 'now', headerName: 'Money a day, now', width: nowRoom, cellClass: CELL, valueGetter: (p) => p.data?.plan.owns.reduce((a, x) => a + x, 0), cellRenderer: ({ data: l }: { data: PlanLine }) => { const n = nowWords(l.plan); return <Num2 v={n.v} s={n.s} /> } },
    { colId: 'camps', headerName: 'Works on', width: 124, cellClass: CELL, valueGetter: (p) => p.data?.plan.size, cellRenderer: ({ data: l }: { data: PlanLine }) => <AdsLink className="ads-link" href={`${PATH}?view=schedules&schedule=${l.id}&tab=camps`}>{many(l.plan.size, 'campaign')}</AdsLink> },
    { colId: 'shop', headerName: 'At Amazon', width: 172, cellClass: CELL, autoHeight: true, valueGetter: (p) => (p.data ? stateOf(p.data.plan).word : ''), cellRenderer: ({ data: l }: { data: PlanLine }) => { const w = stateOf(l.plan); return w.word === 'Nothing set' ? <span className="ads-muted">Nothing set</span> : <span className="ads-m-low"><Tag tone={w.tone}>{w.word}</Tag>{w.more && <em className="ads-small ads-sub">{w.more}</em>}</span> } },
    { colId: 'market', headerName: 'Market', width: 148, cellClass: CELL, autoHeight: true, valueGetter: (p) => p.data?.plan.markets.map((m) => marketName(m)).join(', ') || 'Not known', cellRenderer: ({ value }: { value: string }) => <span className="ads-m-lines">{value}</span> },
    { colId: 'type', headerName: 'Kind', width: 120, hide: true, valueGetter: (p) => (p.data?.plan.week.every((r) => r.every((k) => k === r[0])) ? 'Whole days' : 'Hours') }, { colId: 'days', headerName: 'Days', width: 140, hide: true, valueGetter: (p) => p.data && daysWords(p.data.plan.week) },
    { colId: 'check', headerName: 'Last check', width: 128, hide: true, valueGetter: (p) => p.data?.plan.stored.lastLook ?? '', valueFormatter: (p) => (!p.data?.plan.on ? 'Off' : p.value ? relativeWords(p.value as string) : 'Not yet') },
    { colId: 'from', headerName: 'Starts', width: 116, hide: true, valueGetter: (p) => p.data?.plan.stored.startDate ?? '', valueFormatter: (p) => (p.value ? dateWords(p.value as string) : 'No first day') }, { colId: 'to', headerName: 'Ends', width: 116, hide: true, valueGetter: (p) => (p.data?.plan.stored.neverExpire ? '' : p.data?.plan.stored.endDate ?? ''), valueFormatter: (p) => (p.value ? dateWords(p.value as string) : 'Never') },
    { colId: 'out', headerName: 'Dates left out', width: 160, hide: true, valueGetter: (p) => p.data?.plan.draft.out.map((o) => `${dateWords(o.from)}${o.to !== o.from ? ` to ${dateWords(o.to)}` : ''}`).join(', ') || 'None' }, { colId: 'changes', headerName: 'Changes 7 d', width: 128, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.plan.changes7d }, { colId: 'edited', headerName: 'Changed', width: 150, hide: true, valueGetter: (p) => p.data?.plan.stored.changedAt, valueFormatter: (p) => (p.value ? whenSaid(p.value as string) : '') },
  ] satisfies ColDef<PlanLine>[]).map((c): ColDef<PlanLine> => ({ ...headRoom(c), equals: () => false })), [nowRoom])
  const planLines = shownPlans?.map((p): PlanLine => ({ id: p.id, name: p.name, says: saysOf(p), plan: p, mode: (planDraft[p.id] ?? p.on) ? 'AUTO' : 'OFF', pending: p.id in planDraft })) ?? null
  const setPlan = (p: Plan, next: boolean) => setPlanDraft((d) => { const { [p.id]: _was, ...rest } = d; return p.on === next ? rest : { ...rest, [p.id]: next } })

  // ── the tiles and the facts ──
  /** What waits in the chosen markets: a rule for all markets asks in each of them. */
  const waiting = useMemo(() => rules.waiting?.filter((a) => (mineRules ?? []).some((l) => l.id === a.rule && !l.rule.archived) && (!markets || inside.camp(byId.get(a.campaign) ?? { marketplace: null }))) ?? null, [rules.waiting, mineRules, markets, inside, byId])
  const waits = markets ? waiting?.length : mineRules?.reduce((a, l) => a + (l.rule.archived ? 0 : l.rule.waiting), 0), gone = campaigns.filter((c) => c.outNow), mine = new Set(campaigns.map((c) => c.id)), moves = (b?.moves ?? []).filter((m) => m.kind !== 'you' && mine.has(m.campaignId)), sum = (f: (m: (typeof moves)[number]) => boolean) => moves.filter(f).reduce((a, m) => a + m.changes, 0)
  const next = useMemo(() => (minePlans ?? []).flatMap((p) => (p.phase === 'on' && p.next && p.next.inHours < 24 ? [{ p, n: p.next }] : [])).sort((x, y) => x.n.inHours - y.n.inHours)[0] ?? null, [minePlans]), dayKeys = [...new Set((b?.moves ?? []).map((m) => m.day))].sort(), manager = sum((m) => m.kind === 'manager' || m.kind === 'pool')
  const nextHint = () => { const { p, n } = next!, l = p.levels.find((x) => x.key === n.key); return l ? `“${p.name}”: ${many(p.size, 'campaign')} at ${l.name}` : `“${p.name}”: ${p.size === 1 ? '1 campaign goes' : `${p.size} campaigns go`} back to ${p.size === 1 ? 'its' : 'their'} own budget` }
  const tiles: Metric[] = !b ? (['Waiting for you', 'Out of money now', 'Budgets moved, 7 days', 'Next change'].map((label) => ({ label, value: board.error ? '–' : '…', hint: board.error ? 'Not read' : 'Reading' }))) : [
    { label: 'Waiting for you', value: waits ?? (rules.error ? '–' : '…'), accent: 'var(--nds-warning)', hint: waits == null ? 'Reading' : waits ? 'Look and say yes or no' : 'No rule asks now', onClick: waits ? () => put({ asks: 'all' }) : undefined },
    { label: 'Out of money now', value: gone.length, accent: gone.length ? 'var(--nds-danger)' : 'var(--nds-success)', hint: runs.data ? `${dries.length} ran out in 14 days` : 'Since midnight, by Amazon', onClick: () => document.getElementById(RUNS_OUT)?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'Budgets moved, 7 days', value: sum(() => true), accent: 'var(--nds-primary)', hint: `${manager} to keep the month, ${sum((m) => m.kind === 'rule' || m.kind === 'schedule')} by rules and schedules`, ...(dayKeys.length > 2 ? { trend: { values: dayKeys.map((d) => sum((m) => m.day === d)), label: 'Budgets moved each day' } } : {}), href: '/marketing/ads/changelog' },
    next ? { label: 'Next change', value: whenWords(next.p.now, next.n), accent: 'var(--nds-success)', hint: nextHint(), onClick: () => show(next.p.id, 'next') } : { label: 'Next change', value: 'None today', accent: 'var(--nds-success)', hint: `No schedule changes a budget in ${markets ? whereWords : 'any market'} in 24 hours` },
  ]
  const only = live.filter((c) => c.noWrite?.kind === 'read').length, closed = live.filter((c) => c.noWrite?.kind === 'closed').length, low = live.filter((c) => c.budgetCents === 100).length, none = campaigns.filter((c) => c.startCents == null && ownOf(c) != null).length, today = moves.reduce((a, m) => a + m.today, 0), lost = moves.reduce((a, m) => a + (m.today ? m.lost : 0), 0), d = b?.dayLimit
  const hiddenElsewhere = (view === 'rules' ? (rules.lines?.length ?? 0) - (mineRules?.length ?? 0) : (plans?.length ?? 0) - (minePlans?.length ?? 0)), readOnly = !!markets && live.length > 0 && only === live.length
  const newRule = makerHref('budget'), make = view === 'rules' ? <Button variant="primary" asChild={!held} heldReason={held}>{held ? 'New rule' : <AdsLink href={newRule}><Plus size={14} aria-hidden /> New rule</AdsLink>}</Button> : <Button variant="primary" asChild={!held} heldReason={held}>{held ? 'New schedule' : <AdsLink href={NEW_SCHEDULE}><Plus size={14} aria-hidden /> New schedule</AdsLink>}</Button>
  const switcher = <div className="ads-row"><SegmentedControl size="sm" ariaLabel="View" options={VIEWS} value={view} onChange={onView} /></div>, rule = openRule ? rules.lines?.find((l) => l.id === openRule) : null, plan = openPlan ? plans?.find((p) => p.id === openPlan) : null
  const failed = view === 'rules' ? !rules.lines && rules.error : !plans && board.error, noneAtAll = view === 'rules' ? rules.lines?.length === 0 : plans?.length === 0, noneHere = view === 'rules' ? mineRules?.length === 0 : minePlans?.length === 0

  return (<>
    {b && !b.engine.sets ? <Banner tone="warning" title="No schedule sets anything now">{ENGINE[b.engine.state] || 'Something holds the schedules.'}</Banner> : b?.test && <Banner tone="info" title="Amazon is in test mode">Rules and schedules run and are counted here, and nothing goes to Amazon.</Banner>}
    {board.error && b && <Banner tone="warning" title={`These numbers are from ${whenSaid(new Date(board.at ?? Date.now()))}`} action={<Button size="sm" onClick={again}>Try again</Button>}>Newer ones could not be read. Your rules and schedules go on as before.</Banner>}
    <Tiles metrics={tiles} linkAs={AdsLink} />
    {b && d && <Facts items={[
      { v: live.length, w: `${live.length === 1 ? 'campaign' : 'campaigns'} on${markets ? ` in ${whereWords}` : ''}` }, { v: live.filter((c) => c.spent7d).length, w: 'spent in 7 days' }, { v: live.length - only - closed, w: `Nexus may change${only ? `. ${only} ${only === 1 ? 'is' : 'are'} only read` : ''}${closed ? `${only ? ',' : '.'} ${closed} closed` : ''}` },
      !noMoney && { v: low, w: 'at €1, the lowest: less is not possible there', tip: 'Amazon does not take a budget under €1' }, !noMoney && { v: campaigns.length - none, w: <>have a start value{none > 0 && <>, <AdsLink className="ads-link" href={`${PATH}?${new URLSearchParams([...q.entries(), ['start', 'none']])}`}>{none} {none === 1 ? 'has' : 'have'} none</AdsLink></>}</> },
      today > 0 && { v: today, w: `${today === 1 ? 'change' : 'changes'} today${lost ? `, ${lost} did not reach Amazon` : ', all sent to Amazon'}` }, { v: `−${d.dropPct}% to +${d.risePct}%`, w: `(or €${d.riseAbsCents / 100}): the most a budget may move in one day, all together. A bigger change is not sent at all. Giving back does not count` },
    ]} />}
    {readOnly ? <Banner tone="info" title={`Nexus may only read ${whereWords}`} action={<Button size="sm" onClick={all}>Show all markets</Button>}>Rules can watch there, and nothing changes a budget. <AdsLink className="ads-link" href="/settings/advertising">Let Nexus write</AdsLink></Banner>
      : markets && hiddenElsewhere > 0 && <Banner tone="info" title={`${hiddenElsewhere} ${view === 'rules' ? (hiddenElsewhere === 1 ? 'rule' : 'rules') : hiddenElsewhere === 1 ? 'schedule' : 'schedules'} for other markets ${hiddenElsewhere === 1 ? 'is' : 'are'} hidden`} action={<Button size="sm" onClick={all}>Show all markets</Button>}>The list, the facts and the hours below are only from {whereWords}.</Banner>}

    {/* Right above the list, where the person who pressed is. */}
    {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} action={said.action ? <Button size="sm" onClick={() => { const a = said.action!; setSaid(null); a.run() }}>{said.action.label}</Button> : undefined}>{said.words}</Banner>}
    {failed ? <NotRead what={view === 'rules' ? 'Your budget rules' : 'Your budget schedules'} onRetry={again}>They go on as before. Nexus tries again every minute.</NotRead>
      : noneAtAll ? <div className="ads-card">{switcher}<EmptyState icon={<Inbox size={22} />} title={view === 'rules' ? 'No budget rule yet' : 'No budget schedule yet'} description={view === 'rules' ? 'A rule gives more money to campaigns that sell, and takes it from campaigns that do not. Start with a ready one: it asks you first.' : 'A schedule gives your campaigns more money in the hours that sell, and takes it back by itself.'} action={make} /></div>
      : noneHere ? <div className="ads-card">{switcher}<EmptyState title={`No budget ${view === 'rules' ? 'rule' : 'schedule'} reaches ${whereWords}`} description={`${hiddenElsewhere} ${hiddenElsewhere === 1 ? 'is' : 'are'} in other markets.`} action={<Button onClick={all}>Show {hiddenElsewhere === 1 ? 'the other' : `the ${hiddenElsewhere} others`}</Button>} /></div>
      : view === 'rules' ? <RulesView kind="budget" lines={shownRules} total={(mineRules ?? []).filter((l) => l.rule.archived === archived).length} archivedCount={archive} archived={archived} onArchived={(v) => put({ archived: v ? '1' : null })} views={{ views: VIEWS, view, onView }} onClear={clear} open={open} held={held} newHref={newRule} tasks={ruleTasks} onMode={(l, n) => setRuleDraft((x) => pickMode(x, l.rule, n))}
          filters={[multi('mode', 'Mode', MODES.map((m) => ({ value: m, label: MODE_WORD[m] }))), multi('portfolio', 'Portfolio', portfolios), multi('product', 'Product', products)]} more={[multi('campaign', 'Campaign', names), { key: 'waits', label: 'Waits for me', kind: 'toggle', value: on('waits'), onChange: flip('waits') }, { key: 'archived', label: `Show archived (${archive})`, kind: 'toggle', value: archived, onChange: flip('archived') }]} />
      : <ListCard<PlanLine> key="schedules" noun="schedules" remember="budget-schedules" views={VIEWS} view={view} onView={onView} rows={planLines} total={minePlans?.length ?? 0} cols={planCols} kind="two-line" pager={false} searchIn={(l) => `${l.name} ${l.says} ${l.plan.camps.map((c) => c.name).join(' ')}`} onOpen={(l) => show(l.id)} hrefOf={(l) => `${PATH}?view=schedules&schedule=${l.id}`} rowMenu={planMenu} rowMenuName={(l) => `More for ${l.name}`} onClear={clear}
          handlers={{ onMode: held ? undefined : (l: PlanLine, n: string) => setPlan(l.plan, n === 'AUTO') }} nothing={<EmptyState title="Nothing fits these filters" description="Take one away, or clear them all." action={<Button size="sm" onClick={clear}>Clear the filters</Button>} />}
          filters={[multi('mode', 'Mode', STEPS), { key: 'back', label: 'Refused or stepped back', kind: 'toggle', value: on('back'), onChange: flip('back') }, multi('portfolio', 'Portfolio', portfolios)]} more={[multi('product', 'Product', products), multi('campaign', 'Campaign', names), multi('status', 'Campaign status', [{ value: 'ENABLED', label: 'On' }, { value: 'PAUSED', label: 'Paused' }]), { key: 'ended', label: 'Hide ended', kind: 'toggle', value: on('ended'), onChange: flip('ended') }]}
          bulk={(ls) => { const ids = ls.map((l) => l.id); return <>{held ? <Button size="sm" heldReason={held}>Set mode…</Button> : <Menu label="Set mode…" triggerProps={{ className: 'nds-btn sm' }} items={STEPS.map((s) => ({ id: s.value, label: s.label, onSelect: () => { for (const l of ls) setPlan(l.plan, s.value === 'AUTO') } }))} />}<Button size="sm" heldReason={held ?? (ls.length > 1 ? 'Copy one at a time' : null)} onClick={() => router.push(`${NEW_SCHEDULE}?copy=${ids[0]}`)}>Copy…</Button><Button size="sm" heldReason={held} onClick={() => planTasks.askDelete(ids)}>Delete, give budgets back…</Button></> }}
          card={{ camps: { role: 'hidden' }, mode: { draw: (l) => (l.mode === 'AUTO' ? 'Auto' : 'Off') } }} cardSub={(l) => joined(l.says)} actions={held ? <Button size="sm" variant="primary" heldReason={held}><Plus size={14} aria-hidden /> New schedule</Button> : <Button size="sm" variant="primary" asChild><AdsLink href={NEW_SCHEDULE}><Plus size={14} aria-hidden /> New schedule</AdsLink></Button>} />}

    {!b && board.error && !failed && <NotRead what="The campaigns and their budgets" onRetry={again}>So the tiles are empty, and the campaigns that run out of money are not shown. Everything goes on as before. Nexus tries again every minute.</NotRead>}
    {b && <RunsOut key={marketsAsk} read={runs} dries={dries} board={b} hourly={hourly} where={whereWords} held={held} onStart={() => put({ start: 'moved' })} onChanged={again} />}
    <HourCard key={`hours ${marketsAsk}`} hours={hours} empty={empty} where={whereWords} mixed={mixed} noMoney={noMoney} by={by} onBy={(v) => put({ by: v === 'hour' ? null : v })} onAllMarkets={markets ? all : null} />

    {changes > 0 && <EditModeBar message={<><b>{many(changes, view === 'rules' ? 'rule' : 'schedule')}</b> with a new mode, not saved</>} count={changes} applyLabel="Look and save…" onApply={() => (Object.keys(ruleDraft).length ? ruleTasks.askModes(ruleDraft) : planTasks.askModes(planDraft))} onDiscard={() => { setRuleDraft({}); setPlanDraft({}) }} />}
    {rule && asked && <RuleWindow key={rule.id} kind="budget" line={rule} asks={rules.waiting} asksError={rules.asksError} campaigns={asked} held={held} tasks={ruleTasks} tab={tab} onTab={(t) => put({ tab: t })} nav={{ ids: (shownRules ?? []).some((l) => l.id === rule.id) ? shownRules!.map((l) => l.id) : [rule.id], onGo: (id) => open(id) }} after={again} onClose={() => put({ rule: null, tab: null })} />}
    {plan && <ScheduleWindow key={plan.id} plan={plan} held={held} tasks={planTasks} tab={tab} onTab={(t) => put({ tab: t === 'week' ? null : t })} nav={{ ids: (shownPlans ?? []).some((p) => p.id === plan.id) ? shownPlans!.map((p) => p.id) : [plan.id], onGo: (id) => show(id) }} currencyOf={(id) => byId.get(id)?.currency} onChanged={again} onClose={() => put({ schedule: null, tab: null })} />}
    {((openRule && rules.lines && !rule) || (openPlan && plans && !plan)) && <Banner tone="warning" title={openRule ? 'This rule is not there any more' : 'This schedule is not there any more'} onDismiss={() => put({ rule: null, schedule: null, tab: null })}>Somebody deleted it. The budgets stay as they are.</Banner>}
    {q.get('asks') && <AskWindow kind="budget" rules={mineRules ?? []} lines={waiting} error={rules.asksError} onRetry={again} cut={rules.cut} tab={q.get('asks')!} onTab={(t) => put({ asks: t })} held={held} onAuto={(l) => ruleTasks.askModes({ [l.id]: 'AUTO' })} onChanged={again} onClose={() => put({ asks: null })} />}
    {b && START_VIEWS.includes(start as StartView) && <StartWindow board={b} inside={inside.camp} first={start as StartView} held={held} onAnchor={() => put({ start: 'today' })} onSaid={(s) => { setSaid(s); again() }} onClose={() => { put({ start: null }); again() }} />}
    {b && start === 'today' && !held && <AnchorWindow board={b} inside={inside.camp} onSaid={(s) => { setSaid(s); again() }} onClose={() => put({ start: null })} />}
    {ruleTasks.window}{planTasks.window}{leave.window}
  </>)
}
