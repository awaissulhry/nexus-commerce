'use client'

/**
 * The view Searches: every search that sold, in the list a person picked with the chips. Its columns and the saved views are
 * the ones of the page before (`ads-harvest-terms`): each column keeps the name they know. A press on a row opens its window.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Copy, Sprout, Undo2, X } from 'lucide-react'
import { Countdown, EmptyState, Menu, Sparkline, type MenuItemDef } from '@/design-system/components'
import { GridViewsMenu, useGridState, type ColDef, type GridStateKey, type RowVerb } from '@/design-system/grid'
import { useNarrow } from '@/design-system/components/useNarrow'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { ChannelMark, marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { ListCard } from '../../../_parts/ListCard'
import { ShowChips } from '../../../_parts/ShowChips'
import { scopeDims } from '../../bid/_shared/scopeDims'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import type { SkipDays } from '../_shared/types'
import { Two, HowTag, ProductCell, Go } from './parts'
import { actsOf, barOf, asker, backHeld, cash, goesTo, harvestedAt, isPage, judgedIn, lockOf, makerOf, mayskip, nameOf, onlyRead, pct, placeWhy, plural, searches, sendHeld, SHOW_WORD, SHOWS, SKIPS, stateOf, termOf, together, type ActKind, type Row, type Show } from './searchModel'
import type { Numbers } from './useNumbers'
import { actWords, type Act, type SearchTasks } from './useSearchTasks'

/** The three lists of the page keep the same room for their count, so the switch of the views stays where it is. */
export const ROOM = ['8,888 searches', '888 of 8,888']

export interface Line { id: string; r: Row; act: Act | null; /** Its own press can still be stopped, or taken back. */ way: 'stop' | 'back' | null; weeks: ReadonlyArray<number | null> | null; src: string | null }
export interface Opens {
  row: (id: string, tab?: string) => void
  /** "Harvest to…": the place Nexus says, one you pick, or the bid first. */
  to: (rows: Row[], start?: 'plan' | 'pick' | 'bid') => void
  back: (rows: Row[]) => void; lower: (r: Row) => void; look: (rows: Row[]) => void; source: (r: Row) => void
  /** The place where a market is opened for changes. */
  accounts: () => void
}
type Cell = { data: Line; /** The table; none on a phone, where a row is a card. */ api?: unknown }
const KEEP: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'sort']
const PAST: readonly Show[] = ['harvested', 'worse', 'part'], WHY: readonly Show[] = ['stale', 'notready', 'read']

/** What a row can say after a press: the column has room for it before. */
const ACT_WORDS = [...(['harvest', 'yes', 'no', 'keep', 'undo'] as const).map((k) => actWords(k)), actWords('skip', 30), actWords('skip', null), 'goes in 20 s']
/** The state of a row: what was just done to it, or what it is. */
export function StateCell({ l }: { l: Line }) {
  const s = stateOf(l.r), a = l.act
  if (a) return <Two a={a.words} b={a.busy ? undefined : a.stopAt ? <Countdown to={a.stopAt} label={(t) => `goes in ${t}`} doneLabel="sent" announce={false} /> : a.kind === 'yes' || a.kind === 'undo' ? 'sent' : 'now'} />
  return <span title={s.why ?? undefined}><Tag tone={s.tone === 'info' ? 'info' : s.tone}>{s.word}</Tag></span>
}
/** The ACoS as a search and as a keyword, or why there is none. */
const helpSaid = (r: Row): string => { const n = r.c.sinceHarvest, b = n?.acosPct; return typeof b === 'number' ? `${pct(r.c.lastHarvest?.before?.acosPct)} → ${pct(b)}` : n && n.days > 0 && b === null && r.c.lastHarvest?.verdict ? 'no sale yet' : judgedIn(r.c.lastHarvest?.judge?.after) ? `known ${judgedIn(r.c.lastHarvest?.judge?.after)}` : 'no numbers yet' }
export function GoesCell({ r }: { r: Row }) {
  const to = goesTo(r.c)
  if (!to) return <Two a={<span className="ads-muted">No place yet</span>} b={placeWhy(r.c)} />
  const bid = r.c.startBidCents !== null && <span>{cash(r.c, r.c.startBidCents)}</span>
  // A campaign that is not there yet says so first: its name is long, and nobody knows it.
  return <span className="ads-h-goes"><b>{to.isNew ? <Tag tone="info">New campaign</Tag> : <Go href={to.groupHref}>{to.group}</Go>}{bid}</b><em><Go href={to.campaignHref}>{to.campaign}</Go></em></span>
}
const inDays = (r: Row): string => `in ${plural(r.c.sinceHarvest?.days ?? 0, 'day')}`
const words = (r: Row) => { const to = goesTo(r.c); return [r.c.term, r.c.product.name, r.c.market, ...r.c.sources.flatMap((s) => [s.campaign.name, s.adGroup.name, s.portfolio?.name ?? '']), to?.campaign ?? '', to?.group ?? '', stateOf(r).word, r.c.waiting?.by.name ?? ''].join(' ') }

export interface SearchesListProps {
  /** The rows of every list, null while they are read; `all` also holds the ones that were just changed. */
  rows: Row[] | null; counts: Record<Show, number> | null; show: Show; onShow: (s: Show) => void
  pictures: Readonly<Record<string, string>>; numbers: Numbers; ruleName: (id: string) => string | null; criteria: Parameters<typeof barOf>[1]
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; q: string; onQ: (q: string) => void
  /** Behind "More filters": who asked, and a search or a page. */
  more: FilterDimension[]; clearAll: () => void
  t: SearchTasks; opens: Opens; order: { current: () => string[] }
  /** Why nothing may be sent (the permission), or null. */
  held: string | null
  unread: boolean; nothing?: ReactNode; news?: ReactNode
}

/** The three shapes of the list: what is to do, what was harvested, and why something is not ready. Each has its own columns and its own widths. */
const kindOf = (show: Show): 'open' | 'past' | 'why' => (PAST.includes(show) ? 'past' : WHY.includes(show) ? 'why' : 'open')
export function SearchesList(p: SearchesListProps) {
  // Another shape is another table: it must not take over the columns of the one before. Only the first one lands on the person's own view.
  const kind = kindOf(p.show), first = useRef(true)
  useEffect(() => { first.current = false }, [])
  return <List key={kind} {...p} kind={kind} land={first.current && kind === 'open'} />
}
function List(p: SearchesListProps & { kind: ReturnType<typeof kindOf>; land: boolean }) {
  const { t, opens, show, held, kind } = p, past = kind === 'past', why = kind === 'why', [land] = useState(p.land), phone = useNarrow()
  const shown = useMemo(() => p.rows, [p.rows])
  // A button that stops lives as long as its seconds: the row is drawn again when they end.
  const live = t.can.map((q) => q.queueId).join('|')
  const lines = useMemo(() => shown?.map((r): Line => {
    const act = t.acts[r.id] ?? null, n = p.numbers.of(r.id)
    return { id: r.id, r: act?.row ?? r, act, way: !act || act.busy ? null : act.stop && live.split('|').includes(act.stop.queueId) ? 'stop' : act.back ? 'back' : null, weeks: n ? n.weeks.map((w) => w.salesCents ?? null) : null, src: p.pictures[r.c.product.id] ?? null }
  }) ?? null, [shown, t.acts, live, p.numbers.version, p.pictures]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── what a row offers ──
  const press: Record<ActKind, (r: Row, mine: Row[]) => unknown> = {
    accounts: () => opens.accounts(), no: (_, mine) => t.decide(mine, false), yes: (_, mine) => t.decide(mine, true), look: (_, mine) => opens.look(mine), harvest: (r) => t.harvest([r]), to: (r) => opens.to([r]), pick: (r) => opens.to([r], 'pick'), bid: (r) => opens.to([r], 'bid'),
    bring: (r) => t.unskip([r]), source: (r) => opens.source(r), back: (r) => opens.back([r]), keep: (r) => t.keep([r]), finish: (r) => t.harvest([r]),
  }
  const verbs = (l: Line): RowVerb<Line>[] => {
    const { r, act } = l, name = nameOf(r.c), v = (label: string, onClick: () => unknown, no: string | null, long?: string): RowVerb<Line> => ({ label, ariaLabel: () => `${long ?? label.replace('…', '')}: ${name}`, onClick: () => void onClick(), disabled: () => no })
    // A row that was just changed offers its way back, and nothing else.
    if (act) return act.busy ? [] : l.way === 'stop' ? [v('Stop', () => t.stop([act.stop!]), t.stopping ? 'One moment…' : null)] : l.way === 'back' && t.news?.back ? [v('Take back', () => t.undoSaid([act.row], t.news!.back!), held)] : []
    const mine = r.group === 'waiting' || r.group === 'stale' ? together([r], p.rows ?? []) : [r]
    return actsOf(r, held, mine).map((a) => v(a.label, () => press[a.kind](r, mine), a.held, a.long))
  }
  const menu = (l: Line): MenuItemDef[] => {
    const { r } = l, no = lockOf(r, held), shut = (why_: string | null) => (why_ ? { disabled: true, description: why_ } : {})
    return [
      { id: 'o', label: 'Open', onSelect: () => opens.row(r.id) },
      ...(r.group === 'harvested' ? [{ id: 'l', label: 'Lower its bid…', ...shut(no ?? (r.c.lastHarvest?.keyword?.state === 'ENABLED' ? null : 'Its keyword does not run')), onSelect: () => opens.lower(r) }] : [{ id: 't', label: 'Harvest to…', ...shut(held ?? sendHeld(r)), onSelect: () => opens.to([r], r.group === 'place' ? 'pick' : 'plan') }]),
      ...(mayskip(r.c) && r.group !== 'read' ? [{ id: 'h', heading: true as const, label: 'Skip for' }, ...SKIPS.map((s) => ({ id: `s${s.days}`, label: s.label, ...shut(no), onSelect: () => void t.skip([r], s.days) }))] : []),
      { id: 'x', separator: true as const }, { id: 'c', label: isPage(r.c) ? 'Copy the number of the page' : 'Copy the search', onSelect: () => void t.copy([r.c.term]) },
    ]
  }

  // H on a row opens "Harvest to…" for it, as before.
  const byKey = useRef<(id: string) => void>(() => {})
  byKey.current = (id) => { const r = (p.rows ?? []).find((x) => x.id === id); if (r && !t.acts[id] && !lockOf(r, held) && !sendHeld(r)) opens.to([r], r.group === 'place' ? 'pick' : 'plan') }
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.altKey || !(document.activeElement instanceof HTMLElement) || !document.activeElement.matches('.ag-cell')) return; const id = document.activeElement.closest('.ag-row')?.getAttribute('row-id'); if (id) { e.preventDefault(); byKey.current(id) } }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])

  // ── the columns ──
  const cols = useMemo<ColDef<Line>[]>(() => {
    const all = lines ?? [], num = (o: Partial<ColDef<Line>>): ColDef<Line> => ({ type: 'rightAligned', ...(o.cellRenderer ? { cellClass: 'nds-ag-cell' } : {}), ...o }), m = (l?: Line) => l?.r.c.metrics
    const wide = (min: number, of: (l: Line) => Array<string | null>, more?: number) => fitWidth(all.flatMap(of), { min, more })
    return ([
      { colId: 'term', headerName: 'Search', flex: 1, minWidth: past ? 200 : 232, valueGetter: (x) => x.data && nameOf(x.data.r.c), cellRenderer: ({ data: l, api }: Cell) => { const c = l.r.c, first = c.sources[0]; if (!api) return <span className="ads-h-card"><ChannelMark channel="amazon" size={16} /><span>{nameOf(c)} {!past && <HowTag role={first?.role} />}</span></span>; return <span className="ads-h-q"><ChannelMark channel="amazon" size={16} /><span className="t"><span className="n">{isPage(c) && <span className="pre">Page</span>}<b>{termOf(c)}</b>{!past && <HowTag role={first?.role} />}</span>{first ? <em><i>{first.campaign.name}</i>{c.sources.length > 1 && <span>+{c.sources.length - 1}</span>}</em> : <em>Not found in the last days</em>}</span></span> } },
      { colId: 'product', headerName: 'Product', width: 128, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.c.product.name, cellRenderer: ({ data: l }: Cell) => <ProductCell name={l.r.c.product.name} market={l.r.c.market} src={l.src} /> },
      ...(past ? [
        { colId: 'at', headerName: 'Harvested', width: 140, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.c.lastHarvest?.at, cellRenderer: ({ data: l }: Cell) => <Two a={harvestedAt(l.r.c)} b={`by ${makerOf(l.r.c, p.ruleName)}`} /> },
        { colId: 'goesTo', headerName: 'Its keyword now', width: 184, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && goesTo(x.data.r.c)?.campaign, cellRenderer: ({ data: l }: Cell) => { const to = goesTo(l.r.c), k = l.r.c.lastHarvest?.keyword; return to ? <span className="ads-h-goes"><b><Go href={to.groupHref}>{to.group}</Go>{k?.bidCents != null && <span>{cash(l.r.c, k.bidCents)}</span>}</b><em><Go href={to.campaignHref}>{to.campaign}</Go></em></span> : <span className="ads-muted">–</span> } },
        num({ colId: 'since', headerName: 'Orders', width: wide(108, (l) => [inDays(l.r)]), valueGetter: (x) => x.data?.r.c.sinceHarvest?.orders, cellRenderer: ({ data: l }: Cell) => { const s = l.r.c.sinceHarvest; return s?.days ? <Two right a={s.orders} b={inDays(l.r)} /> : <span className="ads-muted">–</span> } }),
        { colId: 'helped', headerName: 'Did it help? ACoS', width: wide(150, (l) => [`${l.act?.words ?? stateOf(l.r).word} ${helpSaid(l.r)}`], 58), cellClass: 'nds-ag-cell', valueGetter: (x) => { const c = x.data?.r.c, a = c?.lastHarvest?.before?.acosPct, b = c?.sinceHarvest?.acosPct; return a != null && b != null ? b - a : null }, cellRenderer: ({ data: l }: Cell) => { const b = l.r.c.sinceHarvest?.acosPct; return l.act ? <StateCell l={l} /> : <span className="ads-h-help"><StateCell l={l} />{typeof b === 'number' ? <span>{pct(l.r.c.lastHarvest?.before?.acosPct)} → <b>{pct(b)}</b></span> : <span className="ads-muted">{helpSaid(l.r)}</span>}</span> } },
      ] satisfies ColDef<Line>[] : [
        num({ colId: 'orders', headerName: 'Orders', width: wide(106, (l) => [`${m(l)!.clicks.toLocaleString('en-GB')} clicks`]), valueGetter: (x) => m(x.data)?.orders, cellRenderer: ({ data: l }: Cell) => <Two right a={m(l)!.orders} b={plural(m(l)!.clicks, 'click')} /> }),
        num({ colId: 'acos', headerName: 'ACoS', width: wide(100, (l) => [`${cash(l.r.c, m(l)!.spendCents, true)} spent`]), valueGetter: (x) => m(x.data)?.acosPct, cellRenderer: ({ data: l }: Cell) => <Two right a={pct(m(l)!.acosPct)} b={`${cash(l.r.c, m(l)!.spendCents, true)} spent`} /> }),
        { colId: 'weeks', headerName: 'Sales a week', width: 128, hide: why, sortable: false, cellClass: 'nds-ag-cell', cellRenderer: ({ data: l }: Cell) => (l.weeks ? <Sparkline values={[...l.weeks]} label={`Sales a week of ${nameOf(l.r.c)}, 8 weeks`} shape="line" domain={[0, null]} format={(v) => cash(l.r.c, v, true)} emptyLabel="No sale in 8 weeks" /> : p.numbers.failed ? <span className="ads-muted">Not read</span> : l.r.c.sources.length ? <Skeleton width={88} height={12} /> : <span className="ads-muted">–</span>) },
        { colId: 'goesTo', headerName: why ? 'Why not' : 'Goes to', width: why ? 320 : 202, ...(why ? { autoHeight: true } : {}), cellClass: why ? 'ads-tall' : 'nds-ag-cell', valueGetter: (x) => x.data && (why ? stateOf(x.data.r).why : goesTo(x.data.r.c)?.campaign), cellRenderer: ({ data: l }: Cell) => { const s = stateOf(l.r); return why ? <span className="ads-h-why">{s.why ?? s.word}</span> : <GoesCell r={l.r} /> } },
      ] satisfies ColDef<Line>[]),
      { colId: 'status', headerName: 'State', hide: past, width: Math.max(wide(112, (l) => [stateOf(l.r).word], 44), fitWidth(ACT_WORDS, { min: 0 })), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.act?.words ?? stateOf(x.data.r).word), cellRenderer: ({ data: l }: Cell) => <StateCell l={l} /> },
      num({ colId: 'spend', headerName: 'Spent', hide: true, width: wide(98, (l) => [cash(l.r.c, m(l)!.spendCents)]), valueGetter: (x) => m(x.data)?.spendCents, valueFormatter: (x) => (x.data ? cash(x.data.r.c, m(x.data)!.spendCents) : '') }),
      num({ colId: 'cpc', headerName: 'Price of a click', hide: true, width: 144, valueGetter: (x) => m(x.data)?.cpcCents, valueFormatter: (x) => (x.data ? cash(x.data.r.c, m(x.data)!.cpcCents) : '') }),
      num({ colId: 'clicks', headerName: 'Clicks', hide: true, width: 100, valueGetter: (x) => m(x.data)?.clicks }), num({ colId: 'impressions', headerName: 'Views', hide: true, width: 104, valueGetter: (x) => m(x.data)?.impressions }),
      num({ colId: 'sales', headerName: 'Sales', hide: true, width: wide(104, (l) => [cash(l.r.c, m(l)!.salesCents)]), valueGetter: (x) => m(x.data)?.salesCents, valueFormatter: (x) => (x.data ? cash(x.data.r.c, m(x.data)!.salesCents) : '') }),
      num({ colId: 'startBid', headerName: 'First bid', hide: true, width: 110, valueGetter: (x) => x.data?.r.c.startBidCents, valueFormatter: (x) => (x.data ? cash(x.data.r.c, x.data.r.c.startBidCents) : '') }),
      { colId: 'owner', headerName: 'Asked by', hide: true, width: 160, cellClass: 'nds-ag-cell', valueGetter: (x) => (x.data?.r.c.waiting ? asker(x.data.r.c) : 'Nobody') },
      { colId: 'bar', headerName: 'The check', hide: true, width: 230, cellClass: 'nds-ag-cell', valueGetter: (x) => { if (!x.data) return ''; const b = barOf(x.data.r.c, p.criteria); return `${m(x.data)!.orders} of ${plural(b.orders, 'order')}, ACoS ${b.acosPct != null ? `under ${pct(b.acosPct)}` : 'under your target'}` } },
      { colId: 'toPortfolio', headerName: 'Goes to portfolio', hide: true, width: 160, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (goesTo(x.data.r.c)?.portfolio?.name ?? '–') },
      { colId: 'market', headerName: 'Market', hide: true, width: 110, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && marketName(x.data.r.c.market) },
    ] satisfies ColDef<Line>[]).map((c): ColDef<Line> => ({ ...c, equals: () => false }))
    // The widths are measured on the words of the list that is open, not on each press.
  }, [past, why, show, p.rows, p.ruleName, p.criteria, p.numbers.failed]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── saved views: the same ones as before; a view also knows its list ──
  const state = useRef<{ show?: Show }>({}); state.current = { show }
  const restoring = useRef(false)
  const views = useGridState<{ show?: Show }>({
    surface: `ads-harvest-terms:3:${kind}`, viewsSurface: 'ads-harvest-terms', landOnLateDefault: land, baseUrl: getBackendUrl(), persistKeys: KEEP, getPageState: () => state.current,
    applyPageState: (g) => { if (!restoring.current && g?.show && g.show !== state.current.show) p.onShow(g.show) },
  })
  const saved = useMemo(() => ({ initialState: views.initialState, bind: (api: Parameters<typeof views.bind>[0]) => { restoring.current = true; views.bind(api); restoring.current = false } }), [views])

  const byId = useRef(new Map<string, Row>()); byId.current = useMemo(() => new Map((p.rows ?? []).map((r) => [r.id, r])), [p.rows])
  const want = p.numbers.want, seen = useCallback((ids: string[]) => want(ids.flatMap((id) => byId.current.get(id) ?? [])), [want])
  useEffect(() => { if (lines && !past && !why && phone) seen(lines.slice(0, 25).map((l) => l.id)) }, [lines, past, why, phone, seen])

  const dims = scopeDims(p.filter), ready = (p.rows ?? []).filter((r) => r.group === 'ready' && !t.acts[r.id]), n = p.counts
  const bulk = (ls: Line[], clear: () => void) => {
    const rows = ls.filter((l) => !l.act).map((l) => l.r), copy = <Button size="sm" onClick={() => void t.copy(ls.map((l) => l.r.c.term))}><Copy size={13} aria-hidden /> Copy words</Button>, go = (f: () => unknown) => () => { clear(); f() }
    if (held) return copy
    if (past) { const back = rows.filter((r) => !r.block && !backHeld(r.c)); return <><Button size="sm" heldReason={back.length ? null : rows.find((r) => r.block) ? onlyRead(rows.find((r) => r.block)!.c) : 'They are taken back already'} onClick={go(() => opens.back(back))}><Undo2 size={13} aria-hidden /> Take back {back.length || ''}…</Button>{copy}</> }
    const mine = together(rows.filter((r) => r.group === 'waiting' || r.group === 'stale'), p.rows ?? []), yes = mine.filter((r) => r.group === 'waiting'), send = rows.filter((r) => !sendHeld(r)), skip = rows.filter((r) => mayskip(r.c) && !r.block), out = rows.filter((r) => r.group === 'skipped')
    return <>
      {send.length > 0 && <Button size="sm" variant="primary" onClick={() => opens.to(send)}><Sprout size={13} aria-hidden /> Harvest {send.length}…</Button>}
      {yes.length > 0 && <Button size="sm" onClick={go(() => (yes.some((r) => goesTo(r.c)?.isNew) ? opens.look(yes) : t.decide(yes, true)))}><Check size={13} aria-hidden /> Yes to {yes.length}</Button>}
      {mine.length > 0 && <Button size="sm" onClick={go(() => t.decide(mine, false))}><X size={13} aria-hidden /> No to {mine.length}</Button>}
      {out.length > 0 && <Button size="sm" onClick={go(() => t.unskip(out))}>Bring back {out.length}</Button>}
      {skip.length > 0 && <Menu label={<>Skip <ChevronDown size={13} aria-hidden /></>} triggerProps={{ className: 'nds-btn sm', 'aria-label': `Skip ${searches(skip.length)} for` }} items={SKIPS.map((s: { days: SkipDays; label: string }) => ({ id: String(s.days), label: s.label, onSelect: go(() => t.skip(skip, s.days)) }))} />}
      {copy}
    </>
  }
  return (<>
    <ShowChips unread={p.unread} options={SHOWS.map((s) => ({ value: s, word: SHOW_WORD[s], n: n ? n[s] : null }))} value={show} onChange={(v) => p.onShow(v as Show)} right={<><GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />
      {n && n.ready > 0 && <Button size="sm" variant="primary" heldReason={held} onClick={() => opens.to(ready)}><Sprout size={14} aria-hidden /> Harvest {n.ready}…</Button>}</>} />
    {p.news}
    <ListCard<Line> unread={p.unread} noun="searches" one="search" searchWords="Search a word" rows={lines} total={n ? Math.max(n[show], lines?.length ?? 0) : 0} room={ROOM} cols={cols} searchIn={(l) => words(l.r)} remember={`harvest-${show}`} saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} filters={[dims.product, dims.portfolio, dims.campaign, dims.adGroup]} more={p.more} onClear={p.clearAll} onSeen={past || why ? undefined : seen} order={p.order}
      onOpen={(l) => opens.row(l.id)} verbs={verbs} rowMenu={menu} rowMenuName={(l) => `More for ${nameOf(l.r.c)}`} bulk={bulk}
      nothing={p.nothing ?? <EmptyState title="No search here" description="Nothing fits this list, your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      card={{ term: { role: 'title' }, status: { role: 'hidden' }, product: { role: 'hidden' }, weeks: { role: 'hidden' }, acos: { role: 'hidden' },
        orders: { label: 'Sold', draw: (l) => <span className="ads-num"><b>{plural(m2(l).orders, 'time')}</b>, ACoS {pct(m2(l).acosPct)}, {cash(l.r.c, m2(l).spendCents, true)} spent</span> } }}
      cardSub={(l) => `${l.r.c.product.name}, ${marketName(l.r.c.market)}, found in ${plural(l.r.c.sources.length, 'place')}`} cardMeta={(l) => <StateCell l={l} />} />
  </>)
}
const m2 = (l: Line) => l.r.c.metrics
