'use client'

/**
 * Hourly bids: what sells when → the plans → one window per plan with everything about it.
 *
 * One read for the whole list (`hourly-plans/board`), beside it the levels and what runs now; nothing is asked per row. The
 * address holds what a person looks at (`_model/address.ts`), so a link opens the same thing and Back goes back.
 * A new mode is a draft until "Look and save": switching a plan on or off says first what it does.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LayoutTemplate, Plus } from 'lucide-react'
import { Banner, EmptyState, Listbox, Menu, MetricStrip, useNarrow, type MenuItemDef } from '@/design-system/components'
import { EditModeBar, ReviewChangesModal, type FilterDimension } from '@/design-system/patterns'
import { ModeCell, modeColumn, type ColDef, type ICellRendererParams, type ModeCellParams } from '@/design-system/grid'
import { Button, InfoTip, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { Dates } from '../../_parts/Dates'
import { ListCard, TOTALS_ID } from '../../_parts/ListCard'
import { NotRead, ReadingLines } from '../../_parts/states'
import { currencySymbol } from '../../_shell/adsMarkets'
import { emitAdsChange } from '../_shared/adsBus'
import { ymdLocal } from '../_shared/adsScope'
import { parseWriteProjections, writesCell, type WriteProjection } from './_model/writeProjection'
import { call, useRead } from './_data/api'
import { acosOf, cents, engineWords, inMarkets, levelNow, moneyIn, statusOf, sumsOf, type CampaignRow, type Plan } from './_data/board'
import type { Heatmap } from './_data/plan'
import { useHourly } from './_data/useHourly'
import { filterValues, modernAddress, PLAN_TABS, type FilterKey, type PlanTab } from './_model/address'
import { fitWidth } from '../../_parts/fitWidth'
import { relativeWords, whenSaid } from './_model/clock'
import { addUp, bestHour, HOUR_NUMBERS, hourGrid, isHourNumber, needsMoney, quietHours, type HourNumber } from './_model/hourNumbers'
import { clickCosts, isLow, levelIn, levelOf, levelSays, type Level } from './_model/levels'
import type { LiveOrphanList } from './_model/lowBids'
import { emptyWeek, momentIn, paintSpots, spotWords, whenWords } from './_model/week'
import { WORKS_TONE, WORKS_WORDS } from './_model/works'
import { colour, Lv, WeekMini } from './_parts/bits'
import { HourMap } from './_parts/HourMap'
import { AtAmazon, CampaignLook, campaignState, planPage, PlanWindow } from './_parts/PlanWindow'
import { TemplatesWindow, weekSaid } from './_parts/TemplatesWindow'
import { AddWindow, DeleteWindow, firstLow, LowWindow, NoPlanWindow, PutInPlan, releaseWords, RenameWindow, TakeOut, type Release, type Said } from './_parts/Windows'
import './hours.css'

const PATH = '/marketing/ads/rules-automation/dayparting', NEW_PLAN = `${PATH}/new`
const TITLE = 'Hourly bids', SUB = 'Pay more in the hours that sell, almost nothing at night. A plan does it for you.'
const STEPS = [{ value: 'OFF', label: 'Off' }, { value: 'AUTO', label: 'Auto' }], VIEWS = [{ value: 'plans', label: 'Plans' }, { value: 'campaigns', label: 'Campaigns' }]
const EIGHT_WEEKS = 56, DAY = 86_400_000
const plural = (n: number, one: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : `${one}s`}`

export function HourlyBids() {
  const where = useWhere(), params = useSearchParams(), router = useRouter()
  // An address of the page before is written in the words of this one, once.
  const query = params?.toString() ?? '', modern = useMemo(() => modernAddress(query), [query])
  useEffect(() => { if (modern !== null) router.replace(`${PATH}${modern ? `?${modern}` : ''}`, { scroll: false }) }, [modern, router])
  if (modern !== null) return <AdsPage title={TITLE} subtitle={SUB} where={{ only: ['amazon'] }}><ReadingLines rows={8} label="the hourly plans" /></AdsPage>
  if (where.ready && where.only('ebay')) {
    return (
      <AdsPage title={TITLE} subtitle={SUB} where={{ only: ['amazon'] }}>
        <Card title="Hours on eBay"><EmptyState title="eBay has no hours" description="eBay tells us what an ad did in a day, not in an hour. So Nexus cannot find your best hours there. On eBay the rate and the keyword bids work with rules."
          action={<span className="ads-row tight"><Button variant="primary" asChild><AdsLink href="/marketing/ads/ebay/automation">Open the eBay rules</AdsLink></Button><Button onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button></span>} /></Card>
      </AdsPage>
    )
  }
  return <Hours />
}

type Win = null | { kind: 'add' } | { kind: 'noplan' } | { kind: 'low' } | { kind: 'templates'; ticked?: string[]; saveOf?: string; picked?: boolean } | { kind: 'delete'; ids: string[] } | { kind: 'rename'; id: string } | { kind: 'put' | 'out'; ids: string[] } | { kind: 'look'; id: string }

function Hours() {
  const where = useWhere(), params = useSearchParams(), router = useRouter(), may = usePermission('ads.campaigns.manage'), phone = useNarrow()
  const { board, levels: levelsRead, options, run, rows, read, again } = useHourly()
  const writesRead = useRead<unknown>('rank-schedule-groups/write-projection'), low = useRead<LiveOrphanList>('rank-release/enabled-orphans')
  const writes = useMemo(() => parseWriteProjections(writesRead.data), [writesRead.data])
  const [win, setWin] = useState<Win>(null), [said, setSaid] = useState<Said | null>(null), [draft, setDraft] = useState<Record<string, boolean>>({}), [review, setReview] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set()), [brush, setBrush] = useState('own-top')

  // ── the address ──
  const q = useMemo(() => new URLSearchParams(params?.toString() ?? ''), [params])
  const put = useCallback((next: Record<string, string | null>) => {
    // The bar "Where" writes its own part of the address: only these words change here.
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) }
    const text = p.toString()
    router.replace(`${PATH}${text ? `?${text}` : ''}`, { scroll: false })
  }, [router])
  const view = q.get('view') === 'campaigns' ? 'campaigns' : 'plans', openId = q.get('plan'), tab = PLAN_TABS.includes(q.get('tab') as PlanTab) ? (q.get('tab') as PlanTab) : 'week'
  const chosen = (key: FilterKey) => filterValues(q, key), filter = (key: FilterKey) => (v: string[]) => put({ [`f.${key}`]: v.join(',') || null })
  const bare = q.get('bare') === '1'

  // What the page that makes a plan says after a save.
  useEffect(() => {
    const how = q.get('saved')
    if (!how) return
    let kept: { name?: string; left?: string; lost?: string[]; off?: string | null } = {}
    try { kept = JSON.parse(window.sessionStorage.getItem('nexus.ads.hourly.saved') ?? '{}') } catch { /* the short words do */ }
    const name = kept.name ? `“${kept.name}”` : 'The plan', bad = [kept.left, kept.lost?.length ? `The special days ${kept.lost.map((x) => `“${x}”`).join(', ')} were not saved: add them again.` : '', kept.off ? `${kept.off}.${kept.lost?.length ? ' Then switch it to Auto.' : ''}`.replace('..', '.') : ''].filter(Boolean).join(' ')
    setSaid({ tone: bad ? 'warning' : 'success', title: how === 'changed' ? `${name} is saved` : how === 'started' ? `${name} is saved and on` : kept.off?.startsWith('Nexus') ? `${name} is saved` : `${name} is saved. It is Off`, words: bad || (how === 'changed' ? 'A plan that is on works with it within 15 minutes.' : how === 'started' ? 'It starts within 15 minutes.' : 'It sets nothing until you switch it to Auto.') })
    put({ saved: null, plan: null, left: null, days: null })
    void again(); void writesRead.again()
  }, [q, put, again, writesRead.again])

  // A page that shows a campaign of a plan opens its window here: `?put=<campaign>` to add it, `?out=<campaign>` to take it out.
  useEffect(() => {
    const ask = (['put', 'out'] as const).find((k) => q.get(k))
    if (ask && read) { if (may) setWin({ kind: ask, ids: [q.get(ask)!] }); put({ put: null, out: null }) }
  }, [q, put, read, may])

  // ── what is shown ──
  const markets = useMemo(() => (where.choice.markets === null && where.choice.places === null ? null : [...new Set(where.places.filter((p) => p.channel.toLowerCase() === 'amazon').flatMap((p) => p.market ?? []))]), [where.choice, where.places])
  const inside = useMemo(() => inMarkets(markets), [markets])
  const plans = useMemo(() => (read ? read.plans.filter(inside.plan) : null), [read, inside]), campaigns = useMemo(() => (read ? read.campaigns.filter((r) => inside.campaign(r.c)).sort(planFirst) : null), [read, inside])
  const levels = useMemo(() => rows.map((r) => levelOf(r)), [rows])
  const productOf = useMemo(() => { const m = new Map<string, string[]>(); for (const p of options.data?.productLines ?? []) for (const id of p.campaigns) m.set(id, [...(m.get(id) ?? []), p.id]); return m }, [options.data])
  const money = moneyIn('EUR')

  const hit = <T,>(want: readonly string[], has: T | readonly T[]) => !want.length || (Array.isArray(has) ? has : [has]).some((x) => want.includes(String(x)))
  const shownPlans = useMemo(() => {
    if (!plans) return null
    const [mode, works, portfolio, product, campaign, rest] = (['mode', 'works', 'portfolio', 'product', 'campaign', 'rest'] as const).map((k) => filterValues(q, k)) as [string[], string[], string[], string[], string[], string[]]
    return plans.filter((p) => hit(mode, p.on ? 'AUTO' : 'OFF') && hit(works, p.works.word) && hit(portfolio, [...new Set([p.stored.portfolioId ?? '', ...p.members.map((c) => c.portfolioId ?? '')])]) && hit(product, p.members.flatMap((c) => productOf.get(c.id) ?? [])) && hit(campaign, p.stored.campaignIds) && hit(rest, p.rest || 'nothing') && (!bare || !p.week.some((r) => r.some(Boolean))))
  }, [plans, q, productOf, bare])
  const capOf = (r: CampaignRow) => (!r.run?.ceiling ? 'none' : r.run.ceiling.baseAlone ? 'over' : r.run.ceiling.binding ? 'held' : 'free')
  const stateNow = (r: CampaignRow) => { const s = campaignState(r); return s.tone !== 'positive' ? s.words : capOf(r) === 'held' || capOf(r) === 'over' ? 'Held down' : r.level && isLow(r.level) ? 'At the lowest bid' : 'As the plan says' }
  const shownCampaigns = useMemo(() => {
    if (!campaigns) return null
    const [plan, now, portfolio, product, campaign, cap, state, status] = (['plan', 'now', 'portfolio', 'product', 'campaign', 'cap', 'state', 'status'] as const).map((k) => filterValues(q, k)) as [string[], string[], string[], string[], string[], string[], string[], string[]]
    return campaigns.filter((r) => hit(plan, r.plan?.id ?? 'none') && hit(now, r.plan?.on ? r.level?.key || 'nothing' : '-') && hit(portfolio, r.c.portfolioId ?? '') && hit(product, productOf.get(r.id) ?? []) && hit(campaign, r.id) && hit(cap, capOf(r)) && hit(state, stateNow(r)) && hit(status, statusOf(r.c.status)))
  }, [campaigns, q, productOf])

  // ── the columns ──
  const pending = useRef<Record<string, boolean>>({}); pending.current = draft
  const planMenu = (r: PlanLine): MenuItemDef[] => {
    const p = r.plan
    if (!p) return []
    return [
      { id: 'open', label: 'Open', onSelect: () => put({ plan: p.id, tab: null }) }, { id: 'edit', label: may ? 'Change the plan…' : 'Look at the plan', onSelect: () => router.push(planPage(p.id)) },
      ...(may ? [
        ...(phone ? [{ id: 'mode', label: (draft[p.id] ?? p.on) ? 'Switch off…' : 'Switch to Auto…', onSelect: () => { setMode(p, !(draft[p.id] ?? p.on)); setReview(true) } }] : []),
        { id: 'copy', label: 'Copy…', onSelect: () => router.push(`${NEW_PLAN}?copy=${p.id}`) }, { id: 'rename', label: 'Rename…', onSelect: () => setWin({ kind: 'rename', id: p.id }) }, { id: 'template', label: 'Save as template…', onSelect: () => setWin({ kind: 'templates', saveOf: p.id }) },
        { id: 'line', separator: true }, { id: 'delete', label: 'Delete…', tone: 'danger' as const, onSelect: () => setWin({ kind: 'delete', ids: [p.id] }) },
      ] : []),
    ]
  }
  /** What stands under the level of now: it is never cut. */
  const underNow = (x: Plan) => { const l = levelNow(x); return x.middleBid != null && l.key && x.sums.currency ? `about ${cents(clickCosts(l, x.middleBid), x.sums.currency)} a click` : levelSays(l, moneyIn(x.sums.currency)) }
  const nowRoom = fitWidth((plans ?? []).filter((x) => x.on).map(underNow), { min: 160, max: 260, px: 11.5, weight: 400 })
  const planCols = useMemo((): ColDef<PlanLine>[] => {
    const total = (p: { data?: PlanLine }) => p.data?.id === TOTALS_ID
    return [
      { colId: 'name', headerName: 'Plan', flex: 1, minWidth: 211, valueGetter: (p) => p.data?.name, cellRenderer: (p: { data: PlanLine }) => <span className="ads-two-line"><b>{p.data.name}</b><em>{p.data.sub}</em></span> },
      { colId: 'week', headerName: 'The week', width: 160, sortable: false, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data?.plan ? weekSaid(p.data.plan.week, p.data.plan.rest, p.data.plan.levels) : ''), cellRenderer: (p: { data: PlanLine }) => { const x = p.data.plan; return x ? <WeekMini week={x.week} rest={x.rest} levels={x.levels} label={weekSaid(x.week, x.rest, x.levels)} now={x.on ? x.now : null} /> : null } },
      { width: 146, ...modeColumn<PlanLine>('mode', { header: 'Mode', steps: STEPS, pending: (r) => r.id in pending.current, lockReason: (r) => (r.id === TOTALS_ID ? 'All plans together have no mode' : r.may ? null : 'You may look, not change') }), cellRenderer: PlanMode },
      { colId: 'works', headerName: 'Works?', width: 131, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.plan?.works.word ?? '', cellRenderer: (p: { data: PlanLine }) => { const w = p.data.plan?.works; return w ? <span title={w.why}><Tag tone={WORKS_TONE[w.word]}>{w.word}</Tag></span> : null } },
      { colId: 'now', headerName: 'Now', width: nowRoom, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data?.plan ? (p.data.plan.on ? levelNow(p.data.plan).name : 'Sets nothing') : ''), cellRenderer: (p: { data: PlanLine }) => { const x = p.data.plan; if (!x) return null; if (!x.on) return <span className="ads-muted">Sets nothing</span>; const l = levelNow(x); return <span className="ads-two-line"><Lv level={l} /><em>{underNow(x)}</em></span> } },
      { colId: 'next', headerName: 'Then', width: 152, sortable: false, cellClass: 'nds-ag-cell', valueGetter: (p) => { const x = p.data?.plan; return x?.on && x.next ? `${levelIn(x.levels, x.next.key).name}, ${whenWords(x.now, x.next)}` : '' }, cellRenderer: (p: { data: PlanLine }) => { const x = p.data.plan; return !x ? null : !x.on || !x.next ? <span className="ads-muted">{x.on ? 'Nothing changes' : 'Nothing'}</span> : <span className="ads-two-line"><Lv level={levelIn(x.levels, x.next.key)} /><em>{whenWords(x.now, x.next)}</em></span> } },
      { colId: 'spend', headerName: 'Spend 30 d', width: 116, type: 'rightAligned', valueGetter: (p) => (p.data?.sums.spend == null ? null : p.data.sums.spend / 100), valueFormatter: (p) => (p.data?.sums.mixed ? 'Two currencies' : cents(p.data?.sums.spend, p.data?.sums.currency, 0)) },
      { colId: 'acos', headerName: 'ACoS', width: 86, type: 'rightAligned', valueGetter: (p) => (p.data ? acosOf(p.data.sums) : null), valueFormatter: (p) => (p.value == null ? '–' : `${Math.round(p.value)}%`) },
      { colId: 'changes', headerName: 'Changes a day', width: 134, type: 'rightAligned', hide: true, valueGetter: (p) => (p.data?.writes ? p.data.writes.perDay : null), valueFormatter: (p) => (total(p) ? (p.value == null ? '–' : `about ${Number(p.value).toLocaleString('en-GB')}`) : p.data?.plan && !p.data.plan.on ? '0' : p.data?.writes ? writesCell(p.data.writes) : '–') },
      { colId: 'market', headerName: 'Market', width: 96, hide: true, valueGetter: (p) => p.data?.plan?.markets.join(', ') ?? '' },
      { colId: 'rest', headerName: 'All other hours', width: 160, hide: true, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data?.plan ? levelIn(p.data.plan.levels, p.data.plan.rest).name : ''), cellRenderer: (p: { data: PlanLine }) => (p.data.plan ? <Lv level={levelIn(p.data.plan.levels, p.data.plan.rest)} /> : null) },
      { colId: 'sales', headerName: 'Sales 30 d', width: 116, hide: true, type: 'rightAligned', valueGetter: (p) => (p.data?.sums.sales == null ? null : p.data.sums.sales / 100), valueFormatter: (p) => (p.data?.sums.mixed ? 'Two currencies' : cents(p.data?.sums.sales, p.data?.sums.currency, 0)) },
      { colId: 'orders', headerName: 'Orders 30 d', width: 116, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.sums.orders },
      { colId: 'edited', headerName: 'Changed', width: 150, hide: true, valueGetter: (p) => p.data?.plan?.changedAt ?? '', valueFormatter: (p) => (p.value ? whenSaid(p.value) : '') },
      { colId: 'seen', headerName: 'Last check', width: 124, hide: true, valueGetter: (p) => p.data?.plan?.stored.lastLook ?? '', valueFormatter: (p) => (total(p) ? '' : p.value ? relativeWords(p.value) : 'Not yet') },
      { colId: 'camps', headerName: 'Campaigns', width: 112, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.size },
      { colId: 'portfolio', headerName: 'Portfolio', width: 160, hide: true, valueGetter: (p) => p.data?.plan?.portfolio ?? '' },
    ]
  }, [nowRoom])
  const see = useRef<{ look: (r: CampaignRow) => void; put: (r: CampaignRow) => void; open: (p: Plan) => void; product: (id: string) => string; folder: (id: string | null) => string }>(null as never)
  see.current = {
    look: (r) => setWin({ kind: 'look', id: r.id }), put: (r) => setWin({ kind: 'put', ids: [r.id] }), open: (p) => put({ plan: p.id, tab: null }),
    product: (id) => (productOf.get(id) ?? []).map((x) => options.data?.productLines.find((p) => p.id === x)?.name).filter(Boolean).join(', '), folder: (id) => (id ? options.data?.portfolios.find((p) => p.externalPortfolioId === id)?.name ?? '' : ''),
  }
  const campCols = useMemo((): ColDef<CampaignRow>[] => {
    // What Amazon has now when Nexus knows it, else what the level sets.
    const placesOf = (r?: CampaignRow) => { const live = r?.run?.livePlacement, l = r?.plan?.on ? r.level : null; return [live?.top ?? l?.places.top ?? null, live?.rest ?? l?.places.rest ?? null, live?.product ?? l?.places.page ?? null] }
    const no = (v: number | null) => (v == null ? '–' : v)
    return [
      { colId: 'name', headerName: 'Campaign', flex: 1, minWidth: 206, valueGetter: (p) => p.data?.c.name, cellRenderer: (p: { data: CampaignRow }) => <AdsLink className="ads-link" href={`/marketing/ads/campaigns/${p.data.id}`}>{p.data.c.name}</AdsLink> },
      { colId: 'plan', headerName: 'Plan', width: 186, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.plan?.name ?? '', cellRenderer: (p: { data: CampaignRow }) => (p.data.plan ? <AdsLink className="ads-link" href={`${PATH}?view=campaigns&plan=${p.data.plan.id}`} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); see.current.open(p.data.plan!) }}>{p.data.plan.name}</AdsLink> : <Button size="xs" onClick={() => see.current.put(p.data)}><Plus size={12} aria-hidden /> Add to a plan</Button>) },
      { colId: 'now', headerName: 'Now', width: 166, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data?.plan ? (p.data.plan.on ? p.data.level?.name ?? '' : 'Plan is off') : 'Same all day'), cellRenderer: (p: { data: CampaignRow }) => (!p.data.plan ? <span className="ads-muted">Same all day</span> : !p.data.plan.on ? <span className="ads-muted">Plan is off</span> : p.data.level ? <Lv level={p.data.level} /> : null) },
      { colId: 'top', headerName: 'Top · Rest · Prod.', width: 146, cellClass: 'nds-ag-cell', valueGetter: (p) => placesOf(p.data)[0], cellRenderer: (p: { data: CampaignRow }) => { const x = placesOf(p.data); return x.every((v) => v == null) ? <span className="ads-muted" title="Not read yet">–</span> : <span className="ads-num"><b>{no(x[0]!)}</b> · {no(x[1]!)} · {no(x[2]!)} %</span> } },
      { colId: 'cap', headerName: 'Highest price', width: 146, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.run?.ceiling?.maxCpcCents ?? null, cellRenderer: (p: { data: CampaignRow }) => { const c = p.data.run?.ceiling; return !c ? <span className="ads-muted">None set</span> : c.baseAlone ? <span title={c.label}><Tag tone="warning">Bid is over it</Tag></span> : c.binding ? <span title={c.label}><Tag tone="info">Holds at +{c.capPct ?? 0}%</Tag></span> : <span className="ads-muted" title={c.label}>Not reached</span> } },
      { colId: 'state', headerName: 'At Amazon', width: 146, cellClass: 'nds-ag-cell', valueGetter: (p) => (p.data ? campaignState(p.data).words : ''), cellRenderer: (p: { data: CampaignRow }) => <AtAmazon row={p.data} timezone={p.data.plan?.timezone ?? 'Europe/Rome'} onLook={() => see.current.look(p.data)} /> },
      { colId: 'spend', headerName: 'Spend 30 d', width: 116, type: 'rightAligned', valueGetter: (p) => (p.data?.c.spendCents == null ? null : p.data.c.spendCents / 100), valueFormatter: (p) => cents(p.data?.c.spendCents, p.data?.c.currency, 0) },
      { colId: 'acos', headerName: 'ACoS', width: 86, type: 'rightAligned', valueGetter: (p) => (p.data ? acosOf({ spend: p.data.c.spendCents ?? null, sales: p.data.c.salesCents ?? null }) : null), valueFormatter: (p) => (p.value == null ? '–' : `${Math.round(p.value)}%`) },
      { colId: 'sales', headerName: 'Sales 30 d', width: 116, hide: true, type: 'rightAligned', valueGetter: (p) => (p.data?.c.salesCents == null ? null : p.data.c.salesCents / 100), valueFormatter: (p) => cents(p.data?.c.salesCents, p.data?.c.currency, 0) },
      { colId: 'orders', headerName: 'Orders', width: 96, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.c.orders }, { colId: 'clicks', headerName: 'Clicks', width: 96, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.c.clicks },
      { colId: 'roas', headerName: 'ROAS', width: 86, hide: true, type: 'rightAligned', valueGetter: (p) => (p.data?.c.spendCents ? (p.data.c.salesCents ?? 0) / p.data.c.spendCents : null), valueFormatter: (p) => (p.value == null ? '–' : p.value.toFixed(1)) },
      { colId: 'bid', headerName: 'Middle bid', width: 110, hide: true, type: 'rightAligned', valueGetter: (p) => (p.data?.c.middleBidCents == null ? null : p.data.c.middleBidCents / 100), valueFormatter: (p) => cents(p.data?.c.middleBidCents, p.data?.c.currency) },
      { colId: 'market', headerName: 'Market', width: 92, hide: true, valueGetter: (p) => p.data?.c.marketplace ?? '' }, { colId: 'portfolio', headerName: 'Portfolio', width: 160, hide: true, valueGetter: (p) => see.current.folder(p.data?.c.portfolioId ?? null) }, { colId: 'product', headerName: 'Product', width: 180, hide: true, valueGetter: (p) => (p.data ? see.current.product(p.data.id) : '') },
      { colId: 'last', headerName: 'Last change', width: 140, hide: true, valueGetter: (p) => p.data?.c.today.lastAt ?? '', valueFormatter: (p) => (p.value ? whenSaid(p.value) : 'Not today') }, { colId: 'today', headerName: 'Changes today', width: 128, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.c.today.changes },
      { colId: 'check', headerName: 'Last check', width: 124, hide: true, valueGetter: (p) => p.data?.run?.lastEvaluatedAt ?? '', valueFormatter: (p) => (p.value ? relativeWords(p.value) : p.data?.plan ? 'Not yet' : '–') },
    ]
  }, [])

  const lineOf = useCallback((p: Plan): PlanLine => ({ id: p.id, name: p.name, sub: [plural(p.size, 'campaign'), p.portfolio, p.special[0]?.enabled ? `next: ${p.special[0].name}, ${whenSaid(p.special[0].startsAt, p.timezone).replace(/ \d\d:\d\d$/, '')}` : ''].filter(Boolean).join(' · '), mode: (draft[p.id] ?? p.on) ? 'AUTO' : 'OFF', plan: p, sums: p.sums, size: p.size, writes: writes[p.id] ?? null, may }), [draft, writes, may])
  const lines = useMemo(() => shownPlans?.map(lineOf) ?? null, [shownPlans, lineOf])
  const totals = useCallback((shown: readonly PlanLine[]): PlanLine => {
    const all = shown.flatMap((l) => l.plan?.members ?? []), sum = shown.every((l) => l.writes) ? shown.reduce((a, l) => a + (l.plan?.on ? l.writes!.perDay : 0), 0) : null
    return { id: TOTALS_ID, name: shown.length === plans?.length ? 'All plans' : 'These plans', sub: `${plural(shown.length, 'plan')} · ${plural(all.length, 'campaign')}`, mode: '', plan: null, sums: sumsOf(all), size: all.length, writes: sum == null ? null : { perDay: sum, perWeek: sum * 7, byKind: { restore: 0, suppress: 0, placement: 0, base: 0 }, keptServing: 0, campaigns: all.length }, may: false }
  }, [plans])

  // ── the filters ──
  const portfolios = useMemo(() => (options.data?.portfolios ?? []).map((p) => ({ value: p.externalPortfolioId, label: p.name })), [options.data]), products = useMemo(() => (options.data?.productLines ?? []).map((p) => ({ value: p.id, label: p.name })), [options.data])
  const multi = (key: FilterKey, label: string, opts: Array<{ value: string; label: string; count?: number }>): FilterDimension => ({ key, label, kind: 'multiselect', options: opts, value: chosen(key), onChange: filter(key), searchable: opts.length > 8 })
  const count = (f: (p: Plan) => boolean) => plans?.filter(f).length, levelOptions = [...levels.map((l) => ({ value: l.key, label: l.name })), { value: 'nothing', label: 'Nothing' }]
  const clearFilters = () => put({ ...Object.fromEntries(['mode', 'works', 'portfolio', 'product', 'campaign', 'rest', 'plan', 'now', 'cap', 'state', 'status'].map((k) => [`f.${k}`, null])), bare: null })
  const onView = (v: string) => put({ view: v === 'plans' ? null : v })

  // ── a new mode, looked at and saved ──
  const drafts = Object.entries(draft).flatMap(([id, on]) => { const p = read?.plans.find((x) => x.id === id); return p && p.on !== on ? [{ p, on }] : [] })
  const setMode = (p: Plan, on: boolean) => setDraft((d) => { const { [p.id]: _was, ...rest } = d; return p.on === on ? rest : { ...rest, [p.id]: on } })
  const switchOne = useCallback(async (id: string, on: boolean, name: string) => {
    const res = await call<{ release?: Release }>('PATCH', `rank-schedule-groups/${id}`, { enabled: on })
    if (res.ok) emitAdsChange('ads.schedule.changed')
    return { res, said: !res.ok ? null : on ? { ok: true, words: 'It is on. It starts within 15 minutes.' } : releaseWords(res.body?.release), name }
  }, [])

  const done = (s: Said) => { setSaid(s); void again(); void low.again(); void writesRead.again() }
  const failed = !read && (board.error || levelsRead.error), empty = !!plans && plans.length === 0 && read!.plans.length === 0
  const on = plans?.filter((p) => p.on) ?? [], covered = new Set(on.flatMap((p) => p.members.filter(inside.campaign).map((c) => c.id))).size, off = plans?.filter((p) => !p.on).reduce((a, p) => a + p.members.length, 0) ?? 0, free = campaigns?.filter((r) => !r.plan) ?? []
  const spentFree = useMemo(() => { const by = new Map<string, number>(); for (const r of free) if (r.c.spendCents) by.set(r.c.currency ?? '', (by.get(r.c.currency ?? '') ?? 0) + r.c.spendCents); return [...by].map(([c, v]) => cents(v, c, 0)).join(' + ') }, [free])
  const perDay = on.every((p) => writes[p.id]) && on.length ? on.reduce((a, p) => a + writes[p.id]!.perDay, 0) : null, changes = campaigns?.reduce((a, r) => a + r.c.today.changes, 0) ?? 0, words = board.data ? engineWords(board.data.engine) : null
  const brushLevel = levels.find((l) => l.key === brush) ?? levels[0]
  const openPlan = openId ? read?.plans.find((p) => p.id === openId) ?? null : null
  const makeNew = <Button size="sm" variant="primary" heldReason={may ? null : 'You may look, not change'} onClick={() => router.push(NEW_PLAN)}><Plus size={14} aria-hidden /> New plan</Button>
  const templates = <Button size="sm" onClick={() => setWin({ kind: 'templates' })}><LayoutTemplate size={13} aria-hidden /> Templates</Button>
  const none = <EmptyState title="Nothing fits these filters" description="Take one away, or clear them all." action={<Button size="sm" onClick={clearFilters}>Clear the filters</Button>} />

  return (
    <AdsPage title={TITLE} subtitle={SUB} where={{ only: ['amazon'] }}>
      {said && <Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)} action={said.again ? <Button size="xs" onClick={() => { const a = said.again!; void switchOne(a.id, true, a.name).then((r) => done(r.said ? { tone: 'success', title: `“${a.name}” is on again`, words: r.said.words } : { tone: 'danger', title: `“${a.name}” is still off`, words: r.res.error })) }}>Turn it on again</Button> : undefined}>{said.words}</Banner>}
      {words && on.length > 0 ? <Banner tone="warning" title="No plan sets anything now">{words}</Banner> : board.data?.test && on.length > 0 && <Banner tone="info" title="Amazon is in test mode">Plans run and are counted here, and nothing goes to Amazon.</Banner>}
      {(board.error || run.error) && read && <Banner tone="warning" title={`These numbers are from ${whenSaid(new Date(board.at ?? Date.now()))}`} action={<Button size="sm" onClick={() => void again()}>Try again</Button>}>Newer ones could not be read. Your plans go on as before.</Banner>}
      {Math.abs(run.data?.clock?.skewMinutes ?? 0) >= 3 && <Banner tone="warning" title={`The clock of the server is ${Math.abs(run.data!.clock!.skewMinutes!)} minutes off`}>The plans follow the clock of the database, so every hour still begins at its time.</Banner>}
      <MapCard ready={where.ready} markets={markets} plans={plans ?? []} campaigns={campaigns} picked={picked} onPicked={setPicked} brush={brushLevel ?? null} levels={levels} onBrush={setBrush} money={money} may={may} onAdd={() => setWin({ kind: 'add' })} onTemplate={() => setWin({ kind: 'templates', picked: true })} q={q} put={put} />
      {failed ? <MetricStrip metrics={['Campaigns with a plan', 'Without a plan', 'Set today', 'Bids still held low'].map((label) => ({ label, value: '–', hint: 'Not read' }))} /> : (
        <MetricStrip metrics={[
          { label: 'Campaigns with a plan', value: campaigns ? `${covered} of ${campaigns.length}` : '…', accent: 'var(--nds-success)', hint: !plans ? 'Reading' : empty ? 'No plan yet' : `${plural(on.length, 'plan')} ${words ? (on.length === 1 ? 'is on' : 'are on') : on.length === 1 ? 'works' : 'work'}.${off ? ` ${off} more are in a plan that is off` : ''}`, onClick: () => put({ view: 'campaigns', 'f.plan': on.map((p) => p.id).join(',') || null }) },
          { label: 'Without a plan', value: campaigns ? free.length : '…', accent: 'var(--nds-warning)', hint: !campaigns ? 'Reading' : empty ? 'They pay the same price all day' : free.length ? `${spentFree ? `${spentFree} spent in 30 days. ` : ''}Look and add` : 'Every campaign has one', onClick: () => setWin({ kind: 'noplan' }) },
          { label: 'Set today', value: campaigns ? changes.toLocaleString('en-GB') : '…', accent: 'var(--nds-primary)', hint: !on.length ? 'No plan sets anything' : perDay != null ? `of about ${perDay.toLocaleString('en-GB')} changes a day` : 'changes since midnight', ...(board.data && !markets ? { trend: { values: board.data.today.byHour.slice(0, momentIn('Europe/Rome', new Date(board.data.now)).hour + 1), label: 'Changes each hour today' } } : {}), href: '/marketing/ads/changelog' },
          { label: 'Bids still held low', value: low.data ? low.data.campaigns : low.error ? '–' : '…', accent: low.data?.campaigns ? 'var(--nds-danger)' : 'var(--nds-success)', hint: low.data ? (low.data.campaigns ? 'Left from an old plan. Give them back' : 'All bids are your own') : low.error ? 'Not read' : 'Reading', onClick: () => setWin({ kind: 'low' }) },
        ]} linkAs={AdsLink} />
      )}
      {failed ? <NotRead what="Your plans" onRetry={() => void again()}>Your plans go on as before. Nexus tries again every minute.</NotRead>
        : empty && view === 'plans' ? <Card title="Your plans"><EmptyState title="No plan yet" description="A plan pays more in the hours that sell and almost nothing at night. Your bids always come back." action={<span className="ads-row tight">{makeNew}<Button size="sm" onClick={() => setWin({ kind: 'templates' })}>Start from a template</Button></span>} /></Card>
        : view === 'plans' ? (
          <ListCard<PlanLine> key="plans" noun="plans" remember="hourly-plans" rows={lines} total={plans?.length ?? 0} cols={planCols} kind="two-line" pager={false} views={VIEWS} view={view} onView={onView} totals={totals} nothing={none}
            searchIn={(l) => `${l.name} ${l.sub} ${l.plan?.members.map((c) => c.name).join(' ') ?? ''}`} rowMenu={planMenu} rowMenuName={(l) => `More for ${l.name}`} onOpen={(l) => l.plan && put({ plan: l.id, tab: null })} hrefOf={(l) => `${PATH}?plan=${l.id}`} onClear={clearFilters}
            handlers={{ onMode: (l: PlanLine, next: string) => l.plan && setMode(l.plan, next === 'AUTO') }}
            filters={[multi('mode', 'Mode', STEPS.map((s) => ({ ...s, count: count((p) => p.on === (s.value === 'AUTO')) }))), multi('works', 'Works?', WORKS_WORDS.map((v) => ({ value: v, label: v, count: count((p) => p.works.word === v) })).filter((o) => o.count || chosen('works').includes(o.value))), multi('portfolio', 'Portfolio', portfolios)]}
            more={[multi('product', 'Product', products), multi('campaign', 'Campaign', (campaigns ?? []).filter((r) => r.plan).map((r) => ({ value: r.id, label: r.c.name }))), { key: 'bare', label: 'No painted hours', kind: 'toggle', value: bare, onChange: (v: boolean) => put({ bare: v ? '1' : null }) }, multi('rest', 'All other hours', levelOptions)]}
            bulk={may ? (ticked) => <>
              <Menu label="Set mode…" triggerProps={{ className: 'nds-btn sm' }} items={STEPS.map((s) => ({ id: s.value, label: s.label, onSelect: () => { for (const l of ticked) if (l.plan) setMode(l.plan, s.value === 'AUTO') } }))} />
              <Button size="sm" onClick={() => setWin({ kind: 'templates', ticked: ticked.map((l) => l.id) })}>Use a template…</Button><Button size="sm" onClick={() => setWin({ kind: 'delete', ids: ticked.map((l) => l.id) })}>Delete…</Button>
            </> : undefined}
            card={{ works: { role: 'hidden' }, mode: { draw: (l) => (l.mode === 'AUTO' ? 'Auto' : 'Off') }, name: { role: 'title', draw: (l) => l.name } }} cardSub={(l) => l.sub} cardMeta={(l) => (l.plan ? <Tag tone={WORKS_TONE[l.plan.works.word]}>{l.plan.works.word}</Tag> : null)} actions={<>{templates}{makeNew}</>} />
        ) : (
          <ListCard<CampaignRow> key="campaigns" noun="campaigns" remember="hourly-campaigns" rows={shownCampaigns} total={campaigns?.length ?? 0} cols={campCols} views={VIEWS} view={view} onView={onView} nothing={none} searchIn={(r) => `${r.c.name} ${r.plan?.name ?? ''}`} onClear={clearFilters}
            rowMenuName={(r) => `More for ${r.c.name}`} rowMenu={phone ? (r) => [
              ...(r.plan ? [{ id: 'open', label: 'Open its plan', onSelect: () => put({ plan: r.plan!.id, tab: null }) }] : []), { id: 'look', label: 'What waits at Amazon', onSelect: () => setWin({ kind: 'look', id: r.id }) },
              ...(may ? [{ id: 'put', label: r.plan ? 'Into another plan…' : 'Add to a plan…', onSelect: () => setWin({ kind: 'put', ids: [r.id] }) }, ...(r.plan ? [{ id: 'out', label: 'Take out of the plan…', onSelect: () => setWin({ kind: 'out', ids: [r.id] }) }] : [])] : []),
            ] : undefined}
            filters={[multi('plan', 'Plan', [{ value: 'none', label: 'No plan', count: free.length }, ...(plans ?? []).map((p) => ({ value: p.id, label: p.name, count: p.members.length }))]), multi('now', 'Now', levelOptions), multi('portfolio', 'Portfolio', portfolios)]}
            more={[multi('product', 'Product', products), multi('campaign', 'Campaign', (campaigns ?? []).map((r) => ({ value: r.id, label: r.c.name }))), multi('cap', 'Highest click price', [{ value: 'held', label: 'Holds the % down' }, { value: 'over', label: 'The bid alone is over it' }, { value: 'free', label: 'Not reached' }, { value: 'none', label: 'None set' }]), multi('state', 'State now', ['As the plan says', 'Held down', 'At the lowest bid', 'Refused', 'Nexus may not', 'Out of budget', 'Another plan', 'Campaign paused', 'Plan is off', 'No plan'].map((v) => ({ value: v, label: v }))), multi('status', 'Campaign status', [{ value: 'enabled', label: 'Enabled' }, { value: 'paused', label: 'Paused' }])]}
            bulk={may ? (ticked) => <><Button size="sm" variant="primary" onClick={() => setWin({ kind: 'put', ids: ticked.map((r) => r.id) })}>Add {ticked.length} to a plan…</Button><Button size="sm" heldReason={ticked.some((r) => r.plan) ? null : 'None of them is in a plan'} onClick={() => setWin({ kind: 'out', ids: ticked.map((r) => r.id) })}>Take out of the plan…</Button></> : undefined}
            card={{ plan: { role: 'hidden' } }} cardSub={(r) => r.plan?.name ?? 'No plan'} />
        )}
      {drafts.length > 0 && <EditModeBar message={<><b>{plural(drafts.length, 'plan')}</b> with a new mode, not saved</>} count={drafts.length} applyLabel="Look and save…" onApply={() => setReview(true)} onDiscard={() => setDraft({})} />}

      {review && drafts.length > 0 && <ModeReview drafts={drafts} onClose={() => setReview(false)} engine={words} test={!!board.data?.test} onSave={switchOne} onDone={(results) => {
        setReview(false); setDraft(Object.fromEntries(results.filter((r) => !r.ok).map((r) => [r.id, r.on])))
        const bad = results.filter((r) => !r.ok), one = results.length === 1 ? results[0]! : null
        done(one ? { tone: one.ok ? (one.warn ? 'warning' : 'success') : 'danger', title: one.ok ? `“${one.name}” is ${one.on ? 'on' : 'off'}` : `“${one.name}” is still ${one.on ? 'off' : 'on'}`, words: one.words, ...(one.ok && !one.on ? { again: { id: one.id, name: one.name } } : {}) } : { tone: bad.length ? 'warning' : 'success', title: `${results.length - bad.length} of ${results.length} plans are saved`, words: results.map((r) => `${r.name}: ${r.words}`).join(' ') })
      }} />}
      {openPlan && board.data && <PlanWindow plan={openPlan} board={board.data} rows={rows} campaigns={read!.campaigns} writes={writes[openPlan.id] ?? null} tab={tab} onTab={(t) => put({ tab: t === 'week' ? null : t })} nav={{ ids: (lines ?? []).map((l) => l.id).includes(openPlan.id) ? lines!.map((l) => l.id) : [openPlan.id], onGo: (id) => put({ plan: id }) }} may={may} onClose={() => put({ plan: null, tab: null })} onChanged={() => { void again(); void low.again() }} onCopy={() => router.push(`${NEW_PLAN}?copy=${openPlan.id}`)} onEdit={() => router.push(planPage(openPlan.id))} />}
      {openId && read && !openPlan && <Banner tone="warning" title="This plan is not there any more" onDismiss={() => put({ plan: null, tab: null })}>Somebody deleted it. Its campaigns run with your own bids.</Banner>}
      {win?.kind === 'add' && brushLevel && <AddWindow spots={picked} level={brushLevel} plans={read?.plans ?? []} levels={levels} onClose={() => setWin(null)} onDone={(s) => { setPicked(new Set()); done(s) }} />}
      {win?.kind === 'noplan' && <NoPlanWindow markets={markets} plans={read?.plans ?? []} onClose={() => setWin(null)} onDone={done} />}
      {win?.kind === 'low' && board.data && <LowWindow board={board.data} onClose={() => setWin(null)} onDone={done} onOpen={(id) => { setWin(null); put({ plan: id, tab: 'camps' }) }} />}
      {win?.kind === 'templates' && <TemplatesWindow levels={levels} plans={read?.plans ?? []} ticked={win.ticked} saveOf={win.saveOf} picked={win.picked && brushLevel ? { week: paintSpots(emptyWeek(), picked, brushLevel.key) } : undefined} onClose={() => setWin(null)} onDone={(title) => done({ tone: 'success', title })} onNew={(id) => router.push(`${NEW_PLAN}?template=${encodeURIComponent(id)}`)} />}
      {win?.kind === 'delete' && <DeleteWindow plans={(read?.plans ?? []).filter((p) => win.ids.includes(p.id))} onClose={() => setWin(null)} onDone={done} onTemplate={(id) => setWin({ kind: 'templates', saveOf: id })} />}
      {win?.kind === 'rename' && read?.plans.some((p) => p.id === win.id) && <RenameWindow plan={read.plans.find((p) => p.id === win.id)!} plans={read.plans} onClose={() => setWin(null)} onDone={done} />}
      {win?.kind === 'put' && <PutInPlan rows={(read?.campaigns ?? []).filter((r) => win.ids.includes(r.id))} plans={read?.plans ?? []} onClose={() => setWin(null)} onDone={done} />}
      {win?.kind === 'out' && <TakeOut rows={(read?.campaigns ?? []).filter((r) => win.ids.includes(r.id))} onClose={() => setWin(null)} onDone={done} />}
      {win?.kind === 'look' && read?.campaigns.some((r) => r.id === win.id) && <CampaignLook row={read.campaigns.find((r) => r.id === win.id)!} test={!!board.data?.test} onClose={() => setWin(null)} />}
    </AdsPage>
  )
}

/** The mode of a plan; the line of the sums has none. */
const PlanMode = (x: ICellRendererParams<PlanLine> & ModeCellParams<PlanLine>) => (x.data?.plan ? <ModeCell {...x} /> : null)

/** Campaigns with a plan first, plan by plan; then those without one, biggest spenders first. */
const planFirst = (a: CampaignRow, b: CampaignRow) => Number(!a.plan) - Number(!b.plan) || (a.plan && b.plan ? a.plan.name.localeCompare(b.plan.name) : (b.c.spendCents ?? 0) - (a.c.spendCents ?? 0)) || a.c.name.localeCompare(b.c.name)

/** One line of the list of plans, or the line with their sums (`plan` null). */
interface PlanLine { id: string; name: string; sub: string; mode: string; plan: Plan | null; sums: Plan['sums']; size: number; writes: WriteProjection | null; may: boolean }

/** When do my ads sell? Only this card is drawn again when its number, days or campaigns change. */
function MapCard({ ready, markets, plans, campaigns, picked, onPicked, brush, levels, onBrush, money, may, onAdd, onTemplate, q, put }: {
  /** The choice of the bar "Where" is known: before it nothing is asked. */
  ready: boolean; markets: readonly string[] | null; plans: readonly Plan[]; campaigns: readonly CampaignRow[] | null; picked: Set<string>; onPicked: (s: Set<string>) => void; brush: Level | null; levels: readonly Level[]; onBrush: (k: string) => void
  money: (c: number) => string; may: boolean; onAdd: () => void; onTemplate: () => void; q: URLSearchParams; put: (next: Record<string, string | null>) => void
}) {
  const noMoney = !!campaigns?.length && campaigns.every((r) => r.c.spendCents === undefined), numbers = HOUR_NUMBERS.filter((m) => !noMoney || !needsMoney(m))
  const wanted = q.get('number'), number: HourNumber = isHourNumber(wanted) && numbers.includes(wanted) ? wanted : 'Orders', who = q.get('of') ?? 'all', plan = plans.find((p) => p.id === who) ?? null
  const from = q.get('from'), to = q.get('to'), days = from && to ? { from, to } : null
  const ask = new URLSearchParams({ ...(plan ? { groupId: plan.id, tz: plan.timezone } : { scope: 'all' }), ...(days ?? { weeks: String(EIGHT_WEEKS / 7) }), ...(markets?.length ? { marketplace: markets.join(',') } : {}) })
  const read = useRead<Heatmap>(ready ? `dayparting/heatmap?${ask}` : null), d = read.data, grid = useMemo(() => hourGrid(d?.cells), [d])
  // Amounts of two kinds of money are not added up: the page asks for one market.
  const currencies = [...new Set((plan ? plan.members : (campaigns ?? []).map((r) => r.c)).filter((c) => (c.spendCents ?? 0) > 0).map((c) => c.currency))], mixed = needsMoney(number) && currencies.length > 1
  const best = bestHour(number, grid), quiet = quietHours(grid), range = { start: new Date(`${d?.from ?? ymdLocal(new Date(Date.now() - EIGHT_WEEKS * DAY))}T00:00:00`), end: new Date(`${d?.to ?? ymdLocal(new Date(Date.now() - DAY))}T00:00:00`) }
  const orders = addUp([...picked].map((s) => { const [a, b] = s.split('-').map(Number); return grid[a!]![b!]! })).orders, weeks = d ? Math.round(d.windowDays / 7) : 8, covered = d?.coverage?.daysWithData
  return (
    <Card title={<><span>When do my ads sell?</span><InfoTip size={14} tip="Without another choice only full weeks are read, so each day counts the same. Sales of the same day only: evening hours can look a little worse than they are. Amazon corrects the last 2 days later. Markets with another money are not added up: pick one market. The clock is Rome, or the clock of the plan you choose." /></>}
      sub={picked.size ? 'Now choose what to do with these hours.' : <>Drag over good hours to put them in a plan. {days ? `${d?.windowDays ?? '…'} days` : `${weeks} full weeks`}, {plan && plan.timezone === 'Europe/London' ? 'London' : 'Rome'} time.</>}
      right={<div className="ads-row tight">
        <Dates value={range} onChange={(r) => put({ from: ymdLocal(r.start), to: ymdLocal(r.end) })} />{days && <Button size="sm" variant="link" onClick={() => put({ from: null, to: null })}>8 full weeks</Button>}
        <Listbox size="sm" width={180} ariaLabel="Whose hours" value={plan ? plan.id : 'all'} onChange={(v) => put({ of: v === 'all' ? null : v })} searchable options={[{ value: 'all', label: 'All campaigns' }, ...plans.map((p) => ({ value: p.id, label: p.name }))]} />
        <Listbox size="sm" width={172} ariaLabel="Number in the map" value={number} onChange={(v) => put({ number: v === 'Orders' ? null : v })} options={numbers.map((m) => ({ value: m, label: m }))} />
      </div>}>
      {!d ? (read.error ? <NotRead what="The hours" onRetry={() => void read.again()} /> : <HourMap number={number} grid={grid} picked={picked} busy unread />)
        : !d.hasData ? <EmptyState title="No hours to show yet" description="Amazon sends numbers by the hour from the day you connect. The first map is ready after 2 full weeks." action={<Button asChild><AdsLink href="/settings/advertising">Look at the connection</AdsLink></Button>} />
        : mixed ? <EmptyState title="These markets pay in different money" description={`${number} cannot be added up over ${currencies.filter(Boolean).join(' and ')}. Pick one market in the bar “Where”, or look at orders.`} action={<Button onClick={() => put({ number: null })}>Show orders</Button>} />
        : <HourMap number={number} grid={grid} symbol={currencySymbol(currencies[0] ?? 'EUR')} picked={picked} onPicked={onPicked} busy={read.loading} />}
      {d && read.error && <Banner tone="warning" title="These hours are older" action={<Button size="sm" onClick={() => void read.again()}>Try again</Button>}>New ones could not be read.</Banner>}
      {d?.hasData && !mixed && (picked.size > 0 && brush ? (
        <div className="ads-pickbar" style={colour(brush)}>
          <b>{plural(picked.size, 'hour')} picked</b><span className="ads-sub">{spotWords(picked)} · {plural(orders, 'order')} in {days ? `${d.windowDays} days` : `${weeks} weeks`}</span><span className="ads-grow" />
          <span className="ads-sub">In these hours</span><Listbox size="sm" width={196} ariaLabel="Level" value={brush.key} onChange={onBrush} options={levels.map((l) => ({ value: l.key, label: l.name, note: levelSays(l, money) }))} />
          <Button size="sm" variant="primary" heldReason={may ? null : 'You may look, not change'} onClick={onAdd}>Put in a plan…</Button><Button size="sm" heldReason={may ? null : 'You may look, not change'} onClick={onTemplate}>Save as template…</Button><Button size="sm" variant="link" onClick={() => onPicked(new Set())}>Clear</Button>
        </div>
      ) : (
        <div className="ads-row ads-small ads-sub">{best && <span>Best hour: <b>{best.words}</b></span>}{best && quiet && <span>·</span>}{quiet && <span>Quiet hours: {quiet.words}</span>}<span className="ads-grow" /><span>Darker is more. Today is left out, it is not over yet.{covered != null && covered < d.windowDays && ` ${covered} of ${d.windowDays} days have numbers.`}{d.windowDays % 7 !== 0 && ' These are not full weeks: some days of the week count once more.'}</span></div>
      ))}
    </Card>
  )
}

interface ModeResult { id: string; on: boolean; ok: boolean; warn: boolean; name: string; words: string }
/** Before a plan goes on or off: what it does to the bids, plan by plan. Off asks the server which bids come back. */
function ModeReview({ drafts, engine, test, onClose, onSave, onDone }: { drafts: Array<{ p: Plan; on: boolean }>; engine: string | null; test: boolean; onClose: () => void; onSave: (id: string, on: boolean, name: string) => Promise<{ res: { ok: boolean; error: string }; said: { ok: boolean; words: string } | null }>; onDone: (r: ModeResult[]) => void }) {
  const [state, setState] = useState<{ phase: 'reading' } | { phase: 'ready' } | { phase: 'saving'; done: number }>({ phase: 'reading' }), [back, setBack] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    void Promise.all(drafts.filter((d) => !d.on).map(async ({ p }) => {
      const res = await call<{ restore: number; bids: number; waitWhy: string | null }>('GET', `rank-schedule-groups/${p.id}/release-preview`), b = res.body
      return [p.id, !res.ok || !b ? 'Every bid it holds low goes back to your own value.' : !b.restore ? 'No bid is held low now.' : b.waitWhy ? `${plural(b.bids, 'bid')} stay low for now, because ${b.waitWhy}. You give them back in “Bids still held low”.` : `${plural(b.bids, 'bid')} in ${plural(b.restore, 'campaign')} go back to your own value now.`] as const
    })).then((all) => { if (live) { setBack(Object.fromEntries(all)); setState({ phase: 'ready' }) } })
    return () => { live = false }
  }, [])
  const save = async () => {
    const out: ModeResult[] = []
    for (const { p, on } of drafts) { setState({ phase: 'saving', done: out.length }); const { res, said } = await onSave(p.id, on, p.name); out.push({ id: p.id, on, ok: res.ok, warn: !!said && !said.ok, name: p.name, words: said?.words ?? res.error }) }
    onDone(out)
  }
  const closed = (p: Plan) => p.members.filter((c) => c.whyNoWrite).length
  return (
    <ReviewChangesModal open onClose={onClose} state={state} saveLabel={`Save ${drafts.length}`} onSave={() => void save()}
      warnings={drafts.some((d) => d.on) && (test || engine) ? [test ? 'Amazon is in test mode: nothing goes to Amazon.' : `${engine} A plan you switch on waits until then.`] : undefined}
      changes={drafts.map(({ p, on }) => ({ id: p.id, where: p.name, what: 'Mode', now: p.on ? 'Auto' : 'Off', next: on ? 'Auto' : 'Off', raise: on, note: on ? `Nexus sets ${plural(p.size, 'campaign')} from now on. ${firstLow(p)}${closed(p) ? ` In ${closed(p)} of them Nexus may not change anything.` : ''}` : `${back[p.id] ?? ''} The place % stays as it is.` }))} />
  )
}
