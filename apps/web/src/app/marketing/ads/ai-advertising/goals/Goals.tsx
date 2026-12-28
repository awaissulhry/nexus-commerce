'use client'

/**
 * Goals: Nexus builds campaigns for a product and looks after them. First what works without asking, with the buttons that end it; then
 * the numbers, every goal with its step, how they do day by day, and what Nexus did.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { Archive, Plus, Target } from 'lucide-react'
import type { AdsGoalLine, AdsGoalsAnswer } from '@nexus/shared/ads-goals'
import type { AdsTodayFrom } from '@nexus/shared/ads-today'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Banner, EmptyState, Listbox, Thumbnail, type MenuItemDef } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { ModeCell, modeColumn, type ColDef, type ICellRendererParams, type ModeCellParams } from '@/design-system/grid'
import { DetailModal, EditModeBar, type FilterDimension } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePermission } from '@/lib/auth/AuthProvider'
import { FEATURES } from '@nexus/shared/permissions'
import { AdsLink, marketName, type Where } from '../../_frame'
import { Card } from '../../_parts/Card'
import { ListCard, TOTALS_ID } from '../../_parts/ListCard'
import { NotRead } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import type { AddressChange } from '../../_today/useAddress'
import { plural } from '../../_today/values'
import { count, dayWords, money, percent, unitsOf } from '../../campaigns/_manager/format'
import { noteChange, useRead } from '../../campaigns/_manager/read'
import { Graph } from '../../reporting/Graph'
import { daysOf as windowOf } from '../../reporting/address'
import { useQuestions } from '../../suggestions/useQuestions'
import { Asks, asksOf } from './Asks'
import { listIn } from './address'
import { Did } from './Did'
import { GOAL_TABS, GoalWindow, type GoalTab } from './GoalWindow'
import { chosen, daysOf, FOUR, fourKept, goalDoing, heldStep, inPlaces, MODE, modesWords, NO_RANGE, PICTURE_KEY, planDoing, searchIn, STATE, sumOf, targetOf, waitsTile, WANT, wantName, worksAt, type Choice } from './goalWords'
import { useGoalActs } from './useGoalActs'
import { ArchiveGoals, GoneGoals, LookModes, ManyModes, StartGoal } from './windows'
import { Working } from './Working'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'

const Budgets = dynamic(() => import('../../campaigns/_manager/windows/ChangeWindow').then((m) => m.ChangeWindow), { ssr: false })
const NEW = '/marketing/ads/ai-advertising/new-goal', cell = 'nds-ag-cell', right = 'rightAligned', ONLY: readonly AdsTodayFrom[] = ['goal', 'rule'], NOWHERE = { on: false, markets: null }
const STEPS = [{ value: 'OFF', label: 'Off', note: 'It does nothing' }, { value: 'WATCH', label: 'Watch', note: 'It writes down what it would do' }, { value: 'ASK', label: 'Ask me', note: 'It asks you before each change' }, { value: 'AUTO', label: 'Auto', note: 'It does it alone, inside its limits' }]
/** A goal as a line of the list. `picked`: a step that is not saved. `waits`: questions for you. */
type Line = AdsGoalLine & { picked: 'OFF' | 'ASK' | null; /** null: not known yet, or not read. */ waits: number | null; unread: boolean }
const Two = ({ a, b, bad }: { a: React.ReactNode; b?: React.ReactNode; bad?: boolean }) => <span className="ads-two-line ads-t-end"><b className={bad === undefined ? 'ads-num' : bad ? 'ads-t-bad' : 'ads-t-good'}>{a}</b>{b != null && <em>{b}</em>}</span>, Later = () => <span className="ads-muted">None yet</span>
const METRIC = { spend: { label: 'Spend', cash: true, color: 'var(--nds-viz-cat-1)', shape: 'bar' as const }, sales: { label: 'Sales', cash: true, color: 'var(--nds-viz-cat-3)' }, acos: { label: 'ACoS', cash: false, color: 'var(--nds-viz-cat-2)' }, orders: { label: 'Orders', cash: false, color: 'var(--nds-viz-cat-4)' } } as const
type MetricKey = keyof typeof METRIC
/** All goals together have no step. */
const GoalStep = (x: ICellRendererParams<Line> & ModeCellParams<Line>) => (x.data && x.data.id !== TOTALS_ID ? <ModeCell {...x} /> : null)
const metricOf = (raw: string | null, own: MetricKey): MetricKey => (raw && raw in METRIC ? (raw as MetricKey) : own)
/** The change against the days before, as the foot of a tile. */
const against = (now: number | null | undefined, was: number | null | undefined, up: boolean, points = false) => { if (now == null || was == null || (!points && was === 0)) return undefined; const d = points ? now - was : ((now - was) / Math.abs(was)) * 100; return Math.abs(d) < 0.05 ? undefined : { value: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}${points ? ' pts' : '%'}`, positive: d > 0 === up } }

export function Goals({ q, put, where, markets }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; where: Where; markets: readonly string[] | null }) {
  const days = windowOf(q), read = useRead<AdsGoalsAnswer>(`/advertising/ai-goals/page?from=${days.from}&to=${days.to}${markets?.length ? `&markets=${markets.join(',')}` : ''}`), bar = useRead<AdsTopBar>('/advertising/top-bar'), router = useRouter(), a = read.data
  const mayCampaigns = usePermission(FEATURES.adsCampaignsManage), held = mayCampaigns ? null : 'Needs the permission to change campaigns', test = bar.data?.channels.amazon?.testMode === true, again = useRef(read.again), asksAgain = useRef(() => {}); again.current = read.again
  const t = useGoalActs(async () => { noteChange(); again.current(true); asksAgain.current() /* a goal that is on again can be answered again */ }), s = useQuestions({ ready: !!a, view: 'waiting', amazon: { on: true, markets: null }, ebay: NOWHERE, test, paused: !!q.get('open') || q.get('asks') === '1', only: ONLY }); asksAgain.current = s.again
  const [draft, setDraft] = useState<Readonly<Record<string, 'OFF' | 'ASK'>>>({}), [look, setLook] = useState(false), [text, setText] = useState(q.get('q') ?? ''), [many, setMany] = useState<{ what: 'mode' | 'archive'; goals: AdsGoalLine[] } | null>(null), [budget, setBudget] = useState<string[] | null>(null), [gone, setGone] = useState(false), [start, setStart] = useState<string | null>(null)
  const [four, setFourNow] = useState(true), setFour = (on: boolean, change: AddressChange = {}) => { setFourNow(on); put(on ? { line: null, line2: null } : change); try { window.localStorage.setItem(PICTURE_KEY, JSON.stringify(on ? FOUR : FOUR.filter((k) => k === 'spend' || k === 'acos'))) } catch { /* a private window keeps nothing */ } }
  // A link that names a number shows the two of that link.
  useEffect(() => { try { setFourNow(!q.get('line') && !q.get('line2') && fourKept(window.localStorage.getItem(PICTURE_KEY))) } catch { /* it starts with all four */ } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [spend, setSpend] = useState(NO_RANGE), [acos, setAcos] = useState(NO_RANGE), order = useRef<() => string[]>(() => [])

  const idsOf = useCallback((g: Pick<AdsGoalLine, 'planId' | 'rules'>) => new Set([g.planId, ...g.rules.map((r) => r.id)].filter((x): x is string => !!x)), []), knownAsks = !s.reading.length && !s.broken.length
  const byGoal = useMemo(() => new Map((a?.goals ?? []).map((g) => [g.id, asksOf(s.lines, idsOf(g))])), [a, s.lines, idsOf]), plansAsks = useMemo(() => asksOf(s.lines, new Set((a?.plans ?? []).map((p) => p.planId))), [a, s.lines])
  const open_ = useCallback((x: { id: string }) => !s.told.get(x.id)?.ok, [s.told]), asks = useMemo(() => [...[...byGoal.values()].flat(), ...plansAsks], [byGoal, plansAsks]), waits = asks.filter(open_).length, unread = s.broken.length > 0, tile = waitsTile(waits, s.reading.length > 0, unread)
  const choice: Choice = { state: listIn(q, 'state'), mode: listIn(q, 'mode'), want: listIn(q, 'want'), kind: listIn(q, 'kind'), spend, acos }, choiceKey = JSON.stringify(choice)
  const lines = useMemo(() => a?.goals.filter((g) => chosen(g, choice)).map((g): Line => ({ ...g, picked: draft[g.id] ?? null, waits: knownAsks ? byGoal.get(g.id)!.filter(open_).length : null, unread })) ?? null, [a, choiceKey, draft, byGoal, open_, knownAsks, unread]) // eslint-disable-line react-hooks/exhaustive-deps
  const openId = q.get('open') ?? (q.get('plan') ? a?.goals.find((g) => g.planId === q.get('plan'))?.id ?? null : null), open = openId ? a?.goals.find((g) => g.id === openId) ?? null : null, rawTab = q.get('gtab'), tab: GoalTab = (GOAL_TABS as readonly string[]).includes(rawTab ?? '') ? (rawTab as GoalTab) : 'now'
  const go = (id: string | null, at: string | null = null) => put({ open: id, plan: null, gtab: at === 'now' ? null : at }, id !== null && !openId)
  const act = useRef({ start: (_: string) => {}, waits: (_: string) => {} }); act.current = { start: (id) => setStart(id), waits: (id) => go(id, 'waiting') }

  const cols = useMemo((): ColDef<Line>[] => {
    const own = (r: Line) => r.id !== TOTALS_ID, cash = (r: Line, v: number | null | undefined) => (r.currency ? money(v, r.currency, true) : '–')
    return [
      { colId: 'name', headerName: 'Goal', flex: 1, minWidth: 264, valueGetter: (p) => p.data?.name, cellRenderer: (p: { data: Line }) => (own(p.data) ? <span className="ads-i-tree"><Thumbnail src={p.data.product.imageUrl} alt="" /><span className="ads-two-line nm"><b title={p.data.name}>{p.data.name}</b><em>{wantName(p.data.aim)}, {p.data.market ? marketName(p.data.market) : 'no market'}, {p.data.state === 'draft' ? 'not built yet' : plural(p.data.campaigns.length, 'campaign')}</em></span></span> : <b>{p.data.name}</b>) },
      { width: 132, ...modeColumn<Line>('mode', { header: 'Step', steps: STEPS, value: (r) => r.picked ?? r.mode, pending: (r) => r.picked !== null, heldOption: (r, step) => heldStep(r, step), lockReason: (r) => (!own(r) ? 'All goals together' : r.state === 'draft' ? 'Start the goal first' : held) }), cellRenderer: GoalStep },
      { colId: 'waits', headerName: 'For you', width: 116, cellClass: cell, valueGetter: (p) => p.data?.waits, cellRenderer: (p: { data: Line }) => (!own(p.data) ? <b>{p.data.waits === null ? p.data.unread ? '–' : '…' : count(p.data.waits)}</b> : p.data.state === 'draft' ? <Button size="xs" variant="tonal" heldReason={held} onClick={() => act.current.start(p.data.id)}>Start…</Button> : p.data.waits === null ? <span className="ads-muted" title={p.data.unread ? 'Its questions could not be read' : undefined}>{p.data.unread ? 'Not read' : '…'}</span> : p.data.waits ? <Button size="xs" variant="tonal" onClick={() => act.current.waits(p.data.id)}>{plural(p.data.waits, 'question')}</Button> : <span className="ads-muted">0</span>) },
      { colId: 'budget', headerName: 'Budget a day', width: 130, type: right, valueGetter: (p) => ((p.data?.state === 'draft' ? p.data.budget.goalCents : p.data?.budget.nowCents) ?? 0) / 100, cellRenderer: (p: { data: Line }) => <Two a={cash(p.data, p.data.state === 'draft' ? p.data.budget.goalCents : p.data.budget.nowCents)} b={!own(p.data) ? null : p.data.state === 'draft' ? 'planned' : p.data.budget.nowCents === undefined ? null : p.data.budget.usedPct === null ? 'not read yet' : `${p.data.budget.usedPct}% used`} /> },
      { colId: 'spend', headerName: 'Spend', width: 96, type: right, valueGetter: (p) => (p.data?.numbers.spendCents ?? 0) / 100, cellRenderer: (p: { data: Line }) => (p.data.state === 'draft' ? <Later /> : cash(p.data, p.data.numbers.spendCents)) },
      { colId: 'sales', headerName: 'Sales', width: 112, type: right, valueGetter: (p) => (p.data?.numbers.salesCents ?? 0) / 100, cellRenderer: (p: { data: Line }) => (p.data.state === 'draft' ? <Later /> : <Two a={cash(p.data, p.data.numbers.salesCents)} b={plural(p.data.numbers.orders, 'order')} />) },
      { colId: 'acos', headerName: 'ACoS and goal', width: 172, type: right, valueGetter: (p) => p.data?.numbers.acosPct ?? null, cellRenderer: (p: { data: Line }) => { const v = p.data.numbers.acosPct, w = own(p.data) ? worksAt(p.data) : null, target = `goal ${targetOf(p.data)}%${w ? `, works at ${w}%` : ''}`; return !own(p.data) ? <b>{percent(v)}</b> : <Two a={v === undefined ? <span title={NEEDS_MONEY}>–</span> : v === null ? 'None yet' : percent(v)} b={target} bad={v == null ? undefined : v > targetOf(p.data)} /> } },
      { colId: 'earned', headerName: 'Ads earned', width: 118, type: right, headerTooltip: 'Sales from ads times what a sale leaves after product cost and fees, minus the ads cost', valueGetter: (p) => (p.data?.earnedCents == null ? null : p.data.earnedCents / 100), cellRenderer: (p: { data: Line }) => (p.data.state === 'draft' ? <Later /> : p.data.earnedCents === undefined ? <span className="ads-muted" title={NEEDS_MARGINS}>–</span> : p.data.earnedCents === null ? <span className="ads-muted" title="The cost of the product is not known">Not known</span> : <b className={p.data.earnedCents < 0 ? 'ads-t-bad' : 'ads-num'}>{cash(p.data, p.data.earnedCents)}</b>) },
      { colId: 'orders', hide: true, headerName: 'Orders', width: 90, type: right, valueGetter: (p) => p.data?.numbers.orders }, { colId: 'roas', hide: true, headerName: 'ROAS', width: 90, type: right, valueGetter: (p) => { const n = p.data?.numbers; return n?.spendCents ? Math.round((n.salesCents ?? 0) / n.spendCents * 100) / 100 : null } },
      { colId: 'kind', hide: true, headerName: 'Budget kind', width: 130, cellClass: cell, valueGetter: (p) => (p.data?.budget.shared ? 'One for all' : 'Each its own') }, { colId: 'state', hide: true, headerName: 'State', width: 150, cellClass: cell, valueGetter: (p) => (p.data ? STATE[p.data.state] : '') }, { colId: 'want', hide: true, headerName: 'What you want', width: 130, cellClass: cell, valueGetter: (p) => (p.data ? wantName(p.data.aim) : '') },
      { colId: 'started', hide: true, headerName: 'Started', width: 110, cellClass: cell, valueGetter: (p) => p.data?.startedAt ?? '', valueFormatter: (p) => (p.value ? dayWords(String(p.value)) : 'Not yet') }, { colId: 'changes', hide: true, headerName: 'Changes 7 d', width: 116, type: right, valueGetter: (p) => p.data?.changes7d }, { colId: 'products', hide: true, headerName: 'Products', width: 100, type: right, valueGetter: (p) => p.data?.products },
    ]
  }, [held])

  if (read.error && !a) return <NotRead what="The goals" onRetry={() => read.again()}>Your goals run as before. Nothing was changed. {read.error}</NotRead>
  if (!a || !lines) return <><Skeleton height={120} /><Skeleton height={96} /><Skeleton height={320} /></>
  const built = a.goals.filter((g) => g.state !== 'draft'), main = a.totals[0] ?? null, cur = main?.currency ?? 'EUR', others = a.totals.slice(1), currencies = new Set(a.goals.map((g) => g.currency)), part = a.goals.filter((g) => g.state === 'part')
  // Without the right to see money only the orders are left of the picture.
  const hides = a.days.some((d) => d.spendCents === undefined), l: MetricKey = hides ? 'orders' : metricOf(q.get('line'), 'spend'), r: MetricKey = hides ? 'orders' : metricOf(q.get('line2'), 'acos'), points = daysOf(a, cur, null, unitsOf(cur)).map((d) => ({ ...d, day: dayWords(d.day) })), axis = (k: MetricKey, side: 'left' | 'right') => { const m = METRIC[k]; return { key: k, label: m.label, color: m.color, axis: side, ...('shape' in m ? { shape: m.shape } : {}), format: (v: number) => (m.cash ? money(Math.round(v * unitsOf(cur)), cur, true) : k === 'acos' ? `${v.toFixed(0)}%` : count(Math.round(v))) } }
  const changed = Object.entries(draft).flatMap(([id, to]) => { const g = a.goals.find((x) => x.id === id); return g ? [{ goal: g, to }] : [] }), choose = (key: 'state' | 'mode' | 'want' | 'kind', label: string, options: Array<{ value: string; label: string }>): FilterDimension => ({ key, label, kind: 'multiselect', value: choice[key], onChange: (v) => put({ [key]: v.join(',') || null }), options })
  const clear = () => { setSpend(NO_RANGE); setAcos(NO_RANGE); put({ state: null, mode: null, want: null, kind: null }) }, narrow = lines.length < a.goals.length
  const menu = (g: Line): MenuItemDef[] => (g.id === TOTALS_ID ? [] : [{ id: 'o', label: 'Open', onSelect: () => go(g.id) }, ...(g.state === 'draft' ? [{ id: 's', label: 'Start…', onSelect: () => setStart(g.id) }] : [{ id: 'e', label: 'Change the goal…', onSelect: () => router.push(`${NEW}?mode=edit&goal=${encodeURIComponent(g.id)}`) }, { id: 'b', label: 'Change the budgets…', onSelect: () => setBudget(g.campaigns.map((c) => c.id)) }, { id: 'w', label: 'What waits', onSelect: () => go(g.id, 'waiting') }, { id: 'h', label: 'What it did', onSelect: () => go(g.id, 'did') }]), { id: 'c', label: 'Copy…', onSelect: () => router.push(`${NEW}?copy=${encodeURIComponent(g.id)}`) }, { id: 'x', label: 'Archive…', onSelect: () => setMany({ what: 'archive', goals: [g] }) }])
  const makerIds = [...a.goals.flatMap((g) => [...idsOf(g)]), ...a.plans.map((p) => p.planId)], nameOfAsk = (x: { id: string }) => a.goals.find((g) => byGoal.get(g.id)!.some((y) => y.id === x.id))?.name ?? 'A plan without a goal'
  return (
    <>
      <Working a={a} t={t} held={held} heldBack={held} onOpen={(id, at) => go(id, at ?? null)} />
      {part.length > 0 && <Banner tone="warning" title={part.length === 1 ? `“${part[0]!.name}”: Amazon did not take all its campaigns` : `${part.length} goals: Amazon did not take all their campaigns`} action={<Button size="sm" onClick={() => go(part[0]!.id, 'built')}>See which</Button>}>What is there runs. What is missing does not.</Banner>}
      <Tiles metrics={[
        { label: 'Waiting for you', value: tile.value, accent: `var(--nds-${tile.tone === 'neutral' ? 'border-strong' : tile.tone})`, hint: tile.hint, ...(waits || unread ? { onClick: () => put({ asks: '1' }, true) } : {}) },
        { label: 'Goals', value: count(a.goals.length), accent: 'var(--nds-primary)', hint: modesWords(a.goals) || (a.goals.length ? 'not started' : inPlaces(where.words)) },
        { label: 'Spend', value: money(main?.now.spendCents, cur, true), hint: others.length ? `and ${others.map((o) => money(o.now.spendCents, o.currency, true)).join(', ')}` : built.some((g) => g.budget.nowCents === undefined) ? NEEDS_MONEY : `up to ${money(built.reduce((n, g) => n + (g.budget.nowCents ?? 0), 0), cur, true)} a day`, delta: against(main?.now.spendCents, main?.before.spendCents, false), onClick: () => setFour(false, { line: null }) },
        { label: 'Sales from ads', value: money(main?.now.salesCents, cur, true), hint: plural(main?.now.orders ?? 0, 'order'), delta: against(main?.now.salesCents, main?.before.salesCents, true), onClick: () => setFour(false, { line: 'sales' }) },
        { label: 'ACoS', value: percent(main?.now.acosPct), hint: main && main.now.acosPct === undefined ? NEEDS_MONEY : a.through ? `numbers up to ${dayWords(a.through)}` : 'no number yet', delta: against(main?.now.acosPct, main?.before.acosPct, false, true), onClick: () => setFour(false, { line2: null }) },
      ]} />
      <ListCard<Line> noun="goals" rows={lines} total={a.goals.length} cols={cols} kind="media" pager={lines.length > 50} remember="ads-goals" searchWords="Search a goal" searchIn={searchIn} q={text} onQ={(v) => { setText(v); put({ q: v.trim() || null }) }} order={order} onOpen={(g) => { if (g.id !== TOTALS_ID) go(g.id) }} rowMenu={menu} rowMenuName={(g) => `More for ${g.name}`} onClear={clear}
        handlers={{ onMode: (g: Line, next: string) => setDraft((d) => { const { [g.id]: _, ...rest } = d; return next === g.mode || (next !== 'OFF' && next !== 'ASK') ? rest : { ...rest, [g.id]: next } }) }}
        filters={[choose('state', 'State', (['runs', 'part', 'draft'] as const).map((v) => ({ value: v, label: STATE[v] }))), choose('mode', 'Step', (['OFF', 'ASK', 'AUTO'] as const).map((v) => ({ value: v, label: MODE[v] }))), choose('want', 'What you want', Object.entries(WANT).map(([value, w]) => ({ value, label: w.name })))]}
        more={[choose('kind', 'Budget kind', [{ value: 'own', label: 'Each its own' }, { value: 'shared', label: 'One for all' }]), { key: 'spend', label: 'Spend', kind: 'range', min: spend.min, max: spend.max, unit: '€', onChange: (min, max) => setSpend({ min, max }) }, { key: 'acos', label: 'ACoS', kind: 'range', min: acos.min, max: acos.max, unit: '%', onChange: (min, max) => setAcos({ min, max }) }]}
        actions={<><Button size="sm" onClick={() => setGone(true)}><Archive size={13} aria-hidden /> Archive{a.archived ? ` (${count(a.archived)})` : ''}</Button><Button size="sm" variant="primary" asChild><AdsLink href={NEW}><Plus size={14} aria-hidden /> New goal</AdsLink></Button></>}
        bulk={(rows) => { const goals = rows.filter((g) => g.id !== TOTALS_ID), ids = goals.flatMap((g) => g.campaigns.map((c) => c.id)); return <><Button size="sm" heldReason={held} onClick={() => setMany({ what: 'mode', goals })}>Set the step…</Button><Button size="sm" heldReason={held ?? (ids.length ? null : 'They have no campaign')} onClick={() => setBudget(ids)}>Change the budgets…</Button><Button size="sm" heldReason={held} onClick={() => setMany({ what: 'archive', goals })}>Archive {goals.length}…</Button></> }}
        totals={currencies.size === 1 ? (rows) => sumOf(rows, TOTALS_ID, narrow ? `These ${rows.length} goals` : `All ${rows.length} goals`) : undefined}
        nothing={a.goals.length ? <EmptyState title="No goal fits" description="Take a filter away to see the others." action={<Button onClick={() => { clear(); setText(''); put({ q: null }) }}>Show all goals</Button>} /> : <EmptyState icon={<Target size={24} aria-hidden />} title={`No goal yet ${inPlaces(where.words)}`} description="Pick one product, say how much a day and what you want. Nexus builds the campaigns and asks you before each change." action={<Button variant="primary" asChild><AdsLink href={NEW}><Plus size={14} aria-hidden /> Make the first goal</AdsLink></Button>} />}
        cardSub={(g) => `${wantName(g.aim)}, ${g.market ? marketName(g.market) : 'no market'}`} cardMeta={(g) => (g.state === 'draft' ? <Tag>Not started</Tag> : g.waits ? <Tag tone="info">{plural(g.waits, 'question')}</Tag> : null)} />
      {a.plans.length > 0 && <Card title="Plans without a goal" sub="The Super Wizard and Claude can make a plan that no goal names. It looks after its campaigns the same way."><Table narrow label="Plans without a goal" columns={['Plan', 'Campaigns', 'Step', 'Last 7 days', '']} widths={['38%', '14%', '14%', '16%', '18%']} align={[undefined, 'right', undefined, 'right', 'right']} rows={a.plans.map((p) => { const d = planDoing(p), w = held ?? (t.busy ? 'One moment…' : null); return { id: p.planId, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{p.name}</b><em>{marketName(p.market)}{p.dayLimitCents ? `, all budgets together at most ${money(p.dayLimitCents, p.currency, true)} a day` : ''}</em></span>, count(p.campaigns), <Tag key="t" tone={p.mode === 'AUTO' ? 'warning' : p.mode === 'ASK' ? 'info' : 'neutral'}>{t.acts[d.id]?.busy ? t.acts[d.id]!.words : MODE[p.mode]}</Tag>, plural(p.changes7d, 'change'), <span key="b" className="ads-row tight ads-i-end">{p.mode !== 'OFF' && <Button size="sm" heldReason={w} onClick={() => void t.step([d], () => 'OFF')}>Off</Button>}{p.mode !== 'ASK' && <Button size="sm" heldReason={w} onClick={() => void t.step([d], () => 'ASK')}>Ask me</Button>}</span>] } })} /></Card>}
      {built.length > 0 && <div className="ads-i-split">
        <Card title="How the goals do" sub={`All campaigns that goals built${others.length ? `, only the markets in ${cur}` : ''}. ${dayWords(a.window.from)} to ${dayWords(a.window.to)}.${hides ? ` Only the orders: ${NEEDS_MONEY.toLowerCase()}.` : ''}`} right={hides ? undefined : <div className="ads-row tight">{!four && <><Listbox size="sm" width={104} ariaLabel="Left number" value={l} onChange={(v) => put({ line: v === 'spend' ? null : v })} options={Object.entries(METRIC).map(([value, m]) => ({ value, label: m.label }))} /><span className="ads-muted">and</span><Listbox size="sm" width={104} ariaLabel="Right number" value={r} onChange={(v) => put({ line2: v === 'acos' ? null : v })} options={Object.entries(METRIC).map(([value, m]) => ({ value, label: m.label }))} /></>}<SegmentedControl size="sm" ariaLabel="How many numbers" value={four ? '4' : '2'} onChange={(v) => setFour(v === '4')} options={[{ value: '2', label: 'Two' }, { value: '4', label: 'All four' }]} /></div>}>
          {points.length > 1 && four && !hides ? <>{/* Money has one scale; a percent and a number of orders each need their own. */}
            <Graph data={points} xKey="day" height={150} left={axis('spend', 'left')} right={axis('sales', 'left')} />
            <Graph data={points} xKey="day" height={150} left={{ ...axis('acos', 'left'), axisLabel: METRIC.acos.label }} right={{ ...axis('orders', 'right'), axisLabel: METRIC.orders.label }} /></>
            : points.length > 1 ? <Graph data={points} xKey="day" height={286} left={axis(l, 'left')} right={axis(r, 'right')} /> : <p className="ads-sub">The first numbers come one day after a start.</p>}
        </Card>
        <Card title="What Nexus did for you" sub="For the goals, in the last 7 days." right={<Button size="sm" variant="link" asChild><AdsLink href="/marketing/ads/changelog?maker=goal">All changes</AdsLink></Button>}>
          <Did by={makerIds.slice(0, 200)} days={7} per={5} short held={held} nothing={waits ? `Nothing yet. ${plural(waits, 'question waits', 'questions wait')} for your yes.` : 'Nothing yet. A change stands here as soon as Nexus makes one.'} />
        </Card>
      </div>}

      {changed.length > 0 && <EditModeBar message={<><b>{plural(changed.length, 'goal')}</b> with a new step, not saved</>} count={changed.length} applyLabel="Look and save…" onApply={() => setLook(true)} onDiscard={() => setDraft({})} />}
      {look && <LookModes list={changed} onClose={() => setLook(false)} onSave={() => { const to = new Map(changed.map((c) => [`goal:${c.goal.id}`, c.to])); setLook(false); setDraft({}); void t.step(changed.map((c) => goalDoing(c.goal)), (x) => to.get(x.id)!) }} />}
      {many?.what === 'mode' && <ManyModes goals={many.goals} onClose={() => setMany(null)} onSave={(to, list) => { setMany(null); void t.step(list.map(goalDoing), () => to) }} />}
      {many?.what === 'archive' && <ArchiveGoals goals={many.goals} onClose={() => setMany(null)} onYes={() => { const list = many.goals.map(goalDoing); setMany(null); if (openId) go(null); void t.archive(list) }} />}
      {gone && <GoneGoals markets={markets} onClose={() => setGone(false)} onBack={(rows) => { setGone(false); void t.restore(rows) }} />}
      {budget && <Budgets ids={budget} what="budget" query={{}} onClose={() => setBudget(null)} onChanged={() => { noteChange(); read.again(true) }} />}
      {start && a.goals.some((g) => g.id === start) && <StartGoal goal={a.goals.find((g) => g.id === start)!} onClose={() => setStart(null)} onDone={() => { const id = start; setStart(null); read.again(true); go(id, 'built') }} />}
      {q.get('asks') === '1' && <DetailModal open onClose={() => put({ asks: null })} title={`${plural(waits, 'change waits', 'changes wait')} for you`} subtitle="From your goals and their rules. You can stop a yes for some seconds."><Asks asks={asks} s={s} held={held} test={test} nameOf={nameOfAsk} nothing="Nothing waits here. Nexus looks again every 15 minutes." /></DetailModal>}
      {openId && !open && <Banner tone="info" title="This goal is not in this list" onDismiss={() => go(null)}>It may be archived, or it belongs to another market. Look in the archive, or show all places.</Banner>}
      {open && <GoalWindow key={open.id} g={open} a={a} ids={order.current().filter((id) => id !== TOTALS_ID).length ? order.current().filter((id) => id !== TOTALS_ID) : a.goals.map((g) => g.id)} tab={tab} onTab={(x) => put({ gtab: x === 'now' ? null : x })} onGo={(id) => put({ open: id, plan: null })} onClose={() => put({ open: null, plan: null, gtab: null })} t={t} s={s} asks={byGoal.get(open.id) ?? []} test={test} held={held} heldAnswers={held} onBudget={() => setBudget(open.campaigns.map((c) => c.id))} onStart={() => setStart(open.id)} />}
    </>
  )
}
