'use client'

/**
 * The two lists of searches: the words a person watches (`keywords`), and every search of Amazon's report (`market`). One table;
 * the market shows our best product, the words show their twelve weeks. "Look at this" says one thing about a row, the weightiest.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Eye, EyeOff, Gauge, ListPlus } from 'lucide-react'
import { EmptyState, Sparkline, type MenuItemDef } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import { GridViewsMenu, type ColDef, type RowVerb } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { marketName } from '../../_frame'
import { fitWidth } from '../../_parts/fitWidth'
import { ListCard } from '../../_parts/ListCard'
import { ShowChips } from '../../_parts/ShowChips'
import { NEEDS_MONEY } from '../../_shared/whole'
import { ProductCell, Two } from '../_searches/parts'
import { useShowViews } from '../_searches/useShowViews'
import { cash, plural } from '../_searches/words'
import { byShare, change, int, lastDay, PLANNED, pct, searchText, SHOW_WORD, SHOWS, signOf, weekWords, type Row, type Show } from './rank'
import { bidsSaid, cardSub, searchesUnder, ShareCell, SignCell, underName, type RankAct } from './parts'
import { ACT_WORDS, type RankTasks } from './useRankTasks'

export interface Line { id: string; r: Row; act: RankAct | null; way: 'stop' | 'back' | null }
type Cell = { data: Line; api?: unknown }
export interface Opens { word: (id: string, tab?: string) => void; bids: (r: Row) => void; lists: (words?: string[]) => void; file: (rows: Row[] | null) => void; accounts: () => void }
export const ROOM = ['8,888 searches', '888 of 8,888']
/** A person can start to bid here once Nexus can make the first keyword of a search from this page. */
export const NO_START = 'Planned: Nexus cannot make the first keyword of a search from this page yet. Until then: New campaign, or Keyword harvest'

export interface RankListProps {
  market: boolean; week: string | null
  rows: Row[] | null; counts: Record<Show, number> | null; show: Show; onShow: (s: Show) => void
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filters: FilterDimension[]; more: FilterDimension[]; q: string; onQ: (q: string) => void; clearAll: () => void
  t: RankTasks; opens: Opens; order: { current: () => string[] }
  /** The list that "Watch it" puts a word on. */ list: { id: string; name: string } | null
  /** Why lists cannot change, and why bids cannot. */ held: string | null; bidHeld: string | null
  adDays: string; onAdDays: (d: string) => void
  /** Views that a person saved on the page Share of voice. */ older?: ReactNode
  unread: boolean; nothing?: ReactNode; news?: ReactNode
}

export function RankList(p: RankListProps) {
  const { t, opens, market, show } = p, phone = useNarrow(), [land] = useState(true), live = t.can.map((q) => q.queueId).join('|')
  const lines = useMemo(() => p.rows?.map((r): Line => {
    const act = t.acts[r.id] ?? null
    return { id: r.id, r, act, way: !act || act.busy ? null : act.stop && live.split('|').includes(act.stop.queueId) ? 'stop' : act.back ? 'back' : null }
  }) ?? null, [p.rows, t.acts, live])

  const verbs = (l: Line): RowVerb<Line>[] => {
    const { r, act } = l, v = (label: string, onClick: () => unknown, no: string | null, long: string): RowVerb<Line> => ({ label, ariaLabel: () => `${long}: ${r.q}`, onClick: () => void onClick(), disabled: () => no })
    if (act && act.kind !== 'later') return act.busy ? [] : l.way === 'stop' ? [v('Stop', () => t.stop([act.stop!]), t.stopping ? 'One moment…' : null, 'Stop')] : l.way === 'back' && t.news?.back ? [v('Take back', () => t.undoSaid([act.row], t.news!.back!), p.held, 'Take back')] : []
    if (r.block) return [v(`Open ${marketName(r.market)}…`, opens.accounts, null, `Nexus may only read Amazon ${marketName(r.market)}. Open it`)]
    if (r.ask) return [v('Yes', () => t.yes(r), p.bidHeld, `Yes to the new bids`), v('No', () => t.no(r), p.bidHeld, 'No to the new bids')]
    return r.bids ? [v('Set bids…', () => opens.bids(r), p.bidHeld, 'Set all bids')] : [v('Start to bid…', () => {}, NO_START, 'Start to bid')]
  }
  const menu = (l: Line): MenuItemDef[] => {
    const { r } = l, no = r.block ?? p.bidHeld, shut = (w: string | null) => (w ? { disabled: true, description: w } : {}), on = !!p.list && r.watched.includes(p.list.id)
    return [
      { id: 'o', label: 'Open', onSelect: () => opens.word(r.id) },
      r.bids ? { id: 'b', label: 'Set all bids to…', ...shut(no), onSelect: () => opens.bids(r) } : { id: 'b', label: 'Start to bid…', ...shut(NO_START) },
      { id: 'w', label: on ? 'Stop watching' : 'Watch it', ...shut(p.held), onSelect: () => (p.list ? void t.watch([r], p.list.id, !on) : opens.lists([r.q])) },
      { id: 'l', label: 'Put on another list…', ...shut(p.held), onSelect: () => opens.lists([r.q]) },
      { id: 'x', separator: true as const }, { id: 'c', label: 'Copy the word', onSelect: () => void t.copy([r.q]) },
    ]
  }

  const cols = useMemo<ColDef<Line>[]>(() => {
    const rows = lines ?? [], wide = (min: number, of: (l: Line) => Array<string | null>, more?: number) => fitWidth(rows.slice(0, 400).flatMap(of), { min, more })
    const num = (colId: string, headerName: string, width: number, of: (r: Row) => number | null | undefined, say: (r: Row, v: number) => string): ColDef<Line> => ({ colId, headerName, width, hide: true, type: 'rightAligned', valueGetter: (x) => (x.data ? of(x.data.r) : null), valueFormatter: (x) => (x.data && x.value != null ? say(x.data.r, x.value as number) : x.data && x.value === undefined ? 'Hidden' : '–') })
    return ([
      { colId: 'q', headerName: market ? 'Search' : 'Keyword', flex: 1, minWidth: market ? 176 : 190, valueGetter: (x) => x.data?.r.q, cellRenderer: ({ data: l, api }: Cell) => (api ? <Two a={l.r.q} title={l.r.q} b={underName(l.r, market)} /> : <span>{l.r.q}</span>) },
      { colId: 'volume', headerName: 'Searches a week', width: fitWidth(rows.slice(0, 400).map((l) => searchesUnder(l.r)), { min: 150, more: 22, px: 11.5, weight: 400 }), type: 'rightAligned', cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.searches, cellRenderer: ({ data: l }: Cell) => <Two right a={int(l.r.searches)} b={market ? (l.r.views == null ? undefined : `${int(l.r.views)} views`) : searchesUnder(l.r)} /> },
      ...(market ? [] : [{ colId: 'season', headerName: '12 weeks', width: 104, cellClass: 'nds-ag-cell', sortable: false, cellRenderer: ({ data: l }: Cell) => { const s = l.r.w?.searches ?? [], known = s.filter((v): v is number => v != null); return known.length > 1 ? <Sparkline values={known} label={`Searches a week for ${l.r.q}, ${known.length} weeks`} shape="line" domain={[0, null]} format={int} /> : <span className="ads-muted">–</span> } }] satisfies ColDef<Line>[]),
      { colId: 'share', headerName: 'Our share of views', width: wide(164, (l) => [l.r.gapWeeks && l.r.share != null ? '10.0% +10.0 in 3 weeks' : null], 24), type: 'rightAligned', cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.share, comparator: byShare((r) => r.share, (r) => !!r.r?.lowConfidence) as ColDef<Line>['comparator'], valueFormatter: (x) => pct(x.data?.r.share), cellRenderer: ({ data: l }: Cell) => <ShareCell r={l.r} /> },
      { colId: 'click', headerName: 'Of clicks', width: market ? 98 : 108, type: 'rightAligned', valueGetter: (x) => x.data?.r.click, comparator: byShare((r) => r.click, (r) => !!r.r?.lowConfidenceClicks) as ColDef<Line>['comparator'], valueFormatter: (x) => pct(x.data?.r.click) },
      ...(market ? [{ colId: 'best', headerName: 'Best product', width: 144, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.best?.name ?? '', cellRenderer: ({ data: l }: Cell) => (l.r.best ? <ProductCell name={l.r.best.name} src={l.r.best.image} under={l.r.products > 1 ? `${pct(l.r.best.share)} alone` : 'the only one'} /> : <span className="ads-muted">None</span>) }] satisfies ColDef<Line>[] : []),
      { colId: 'camps', headerName: 'Our ads', width: wide(150, (l) => [bidsSaid(l.r)], 32), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.bids?.campaigns ?? 0, valueFormatter: (x) => (x.data ? bidsSaid(x.data.r) : ''), cellRenderer: ({ data: l }: Cell) => (l.r.bids ? <Two a={bidsSaid(l.r)} b={(market ? l.r.adCents : l.r.spentCents) === undefined ? <span title={NEEDS_MONEY}>cost hidden</span> : market ? `${cash(l.r, l.r.adCents)} in ${p.adDays} days` : `${cash(l.r, l.r.spentCents)} that week`} /> : <span className="ads-muted">No bid</span>) },
      num('spendWeek', 'Spent that week', 150, (r) => r.spentCents, (r, v) => cash(r, v)), num('spend', `Spent, ${p.adDays} days`, 144, (r) => r.adCents, (r, v) => cash(r, v)), num('cpc', 'Price of a click', 144, (r) => (r.r?.ad ? r.r.ad.cpcCents : null), (r, v) => cash(r, v)),
      num('score', 'Amazon’s search score', 180, (r) => r.r?.bestSearchQueryScore, (_, v) => int(v)),
      { colId: 'asof', headerName: 'Week of the number', width: 162, hide: true, cellClass: 'nds-ag-cell', valueGetter: (x) => (!x.data ? '' : x.data.r.share != null ? (p.week ? weekWords(p.week) : '') : x.data.r.seen ? `last ${lastDay(x.data.r.seen.week)}` : 'Never') },
      { colId: 'market', headerName: 'Market', width: 110, hide: true, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && marketName(x.data.r.market) },
      num('alone', 'Best product alone', 164, (r) => r.best?.share ?? null, (_, v) => pct(v)), num('views', 'Views a week, all sellers', 194, (r) => r.views, (_, v) => int(v)), num('orders', 'Of orders', 112, (r) => (r.share == null ? null : r.w?.orderShare ?? null), (_, v) => pct(v)),
      num('grow', 'Change of searches', 162, (r) => change(r.searches, r.before), (_, v) => `${Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : ''}${Math.abs(Math.round(v))}%`),
      { colId: 'sign', headerName: 'Look at this', width: Math.max(wide(136, (l) => [signOf(l.r)?.word ?? null], 40), fitWidth([...ACT_WORDS, 'goes in 20 s'], { min: 0, more: 26 })), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.act?.words ?? signOf(x.data.r)?.word ?? ''), cellRenderer: ({ data: l }: Cell) => <SignCell r={l.r} act={l.act} /> },
    ] satisfies ColDef<Line>[]).map((c): ColDef<Line> => ({ ...c, equals: () => false }))
  }, [p.rows, market, p.adDays, p.week]) // eslint-disable-line react-hooks/exhaustive-deps

  const { views, saved } = useShowViews({ surface: `ads-rank:${market ? 'market' : 'words'}`, views: `ads-rank-${market ? 'market' : 'words'}`, land, show, shows: SHOWS, onShow: p.onShow })
  const n = p.counts, chips = SHOWS.filter((s) => (s === 'waits' || (market && (s === 'has' || s === 'none'))) ? s === show || (s === 'waits' && !!n?.waits) : market || s === show || s in PLANNED || !n || n[s] > 0)
  const bulk = (ls: Line[], clear: () => void) => {
    const rows = ls.filter((l) => !l.act).map((l) => l.r), go = (f: () => unknown) => () => { clear(); f() }, own = rows.filter((r) => p.list && r.watched.includes(p.list.id)), fresh = rows.filter((r) => !p.list || !r.watched.includes(p.list.id)), bid = rows.filter((r) => r.bids)
    return <>
      {fresh.length > 0 && <Button size="sm" variant={market ? 'primary' : undefined} heldReason={p.held} onClick={() => (p.list ? go(() => t.watch(fresh, p.list!.id, true))() : opens.lists(fresh.map((r) => r.q)))}><Eye size={13} aria-hidden /> Watch {fresh.length}</Button>}
      {own.length > 0 && <Button size="sm" heldReason={p.held} onClick={go(() => t.watch(own, p.list!.id, false))}><EyeOff size={13} aria-hidden /> Stop watching {own.length}</Button>}
      <Button size="sm" heldReason={p.held} onClick={() => opens.lists(rows.map((r) => r.q))}><ListPlus size={13} aria-hidden /> Put on a list…</Button>
      <Button size="sm" heldReason={p.bidHeld ?? (rows.length > 1 ? 'One word at a time: every word has its own lines and its own price' : !bid.length ? 'You do not bid on it' : bid[0]!.block)} onClick={() => opens.bids(bid[0]!)}><Gauge size={13} aria-hidden /> Set all bids to…</Button>
      <Button size="sm" onClick={() => opens.file(ls.map((l) => l.r))}>Download…</Button><Button size="sm" onClick={() => void t.copy(ls.map((l) => l.r.q))}>Copy words</Button>
    </>
  }
  return (<>
    <ShowChips unread={p.unread} options={chips.map((s) => ({ value: s, word: SHOW_WORD[s], n: s in PLANNED ? null : n ? n[s] : null, ...(PLANNED[s] ? { held: PLANNED[s] } : {}) }))} value={show} onChange={(v) => p.onShow(v as Show)} right={<>{p.older}<GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} /></>} />
    {p.news}
    <ListCard<Line> key={market ? 'market' : 'words'} unread={p.unread} noun={market ? 'searches' : 'keywords'} one={market ? 'search' : 'keyword'} searchWords={market ? 'Search a search' : 'Search a keyword'} rows={lines} total={Math.max(n?.[show] ?? 0, lines?.length ?? 0)} room={ROOM} cols={cols} searchIn={(l) => searchText(l.r)} remember={market ? 'market-share' : 'rank-words'} saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} filters={p.filters} more={p.more} onClear={p.clearAll} order={p.order} onOpen={(l) => opens.word(l.id)} verbs={verbs} rowMenu={menu} rowMenuName={(l) => `More for ${l.r.q}`} bulk={bulk}
      onFile={() => opens.file(null)} actions={market ? <SegmentedControl size="sm" ariaLabel="Our ads, how many days" value={p.adDays} onChange={p.onAdDays} options={['7', '14', '30'].map((d) => ({ value: d, label: `Ads ${d} d` }))} /> : <Button size="sm" variant="primary" heldReason={p.held} onClick={() => opens.lists()}><ListPlus size={14} aria-hidden /> Lists and words…</Button>}
      nothing={p.nothing ?? <EmptyState title="Nothing here" description="Nothing fits this list, your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      card={{ q: { role: 'title' }, sign: { role: 'hidden' }, season: { role: 'hidden' }, best: { role: 'hidden' }, click: { role: 'hidden' }, share: { label: 'Our share' }, volume: { label: 'Searches', draw: (l) => <span className="ads-num"><b>{int(l.r.searches)}</b> a week</span> }, camps: { label: 'Our ads', draw: (l) => bidsSaid(l.r) } }}
      cardSub={(l) => cardSub(l.r)} cardMeta={(l) => <SignCell r={l.r} act={l.act} />} />
  </>)
}
export const askSaid = (r: Row): string => (r.ask ? `${plural(r.ask.bids, 'bid')} to ${cash(r, r.ask.askCents)} ${r.ask.bids === 1 ? 'waits' : 'wait'} for you` : '')
