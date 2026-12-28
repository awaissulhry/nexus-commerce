'use client'

/**
 * The view Wasting: every search, keyword and product page that costs money and does not sell, in the list a person picked with
 * the chips. The saved views of the page before go on working (`ads-neg-wasting`): each column keeps the name they know.
 */
import { keywordWords } from '../../_shared/aimWords'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Ban, Check, ShieldCheck, X } from 'lucide-react'
import { EmptyState, Sparkline, type MenuItemDef } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import { GridViewsMenu, type ColDef, type RowVerb } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Tooltip } from '@/design-system/primitives'
import { marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { ListCard } from '../../../_parts/ListCard'
import { ShowChips } from '../../../_parts/ShowChips'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { ProductCell, Two } from '../../_searches/parts'
import { useShowViews } from '../../_searches/useShowViews'
import { scopeDims } from '../../bid/_shared/scopeDims'
import { Drop, Expected, NameCell, StateCell, TakeAway } from '../parts'
import { actsOf, cash, expectOf, expectSaid, followSaid, isOwn, kindWord, lockOf, mayskip, nameOf, noteOf, NO_FOREVER, ownerWord, plural, productWord, reachesSaid, searchText, SHOW_WORD, SHOWS, SKIPS, stateOf, stopHeld, termOf, together, underState, type ActKind, type Row, type Show } from './rows'
import { actWords, type Act, type WasteTasks } from './useWasteTasks'

export interface Line { id: string; r: Row; act: Act | null; /** Its own press can still be stopped, or taken back. */ way: 'stop' | 'back' | null }
export interface Opens {
  row: (id: string, tab?: string) => void
  /** "Stop…": how, where and what else stops, before it goes. */
  stop: (rows: Row[]) => void
  /** "Take the protection away and block…". */
  free: (rows: Row[]) => void
  protect: (words: string[]) => void
  /** What helps when Nexus may not stop a row. */
  mend: (r: Row) => void
  rule: (id: string) => void
  accounts: () => void
}
type Cell = { data: Line; /** The table; none on a phone, where a row is a card. */ api?: unknown }
/** The three lists of the page keep the same room for their count, so the switch of the views stays where it is. */
export const ROOM = ['8,888 searches', '888 of 8,888']
const WHY: readonly Show[] = ['on', 'clash', 'held', 'protected', 'read', 'skipped']
const NOTE: Partial<Record<Show, string>> = { read: 'Why not', held: 'Why not', protected: 'Kept safe by', skipped: 'Until' }
/** What a row can say after a press: the column has room for it before. */
const ACT_WORDS = [...(['stop', 'yes', 'no', 'free', 'unblock', 'safe', 'unskip'] as const).map((k) => actWords(k)), actWords('skip', 30), 'goes in 20 s']

export interface WasteListProps {
  rows: Row[] | null; counts: Record<Show, number | null> | null; show: Show; onShow: (s: Show) => void
  /** The names of the rules, for "Who looks after it". */
  ruleName: (id: string) => string | null
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; q: string; onQ: (q: string) => void; more: FilterDimension[]; clearAll: () => void
  t: WasteTasks; opens: Opens; order: { current: () => string[] }
  /** Why nothing may be sent (the permission), or null. */
  held: string | null; /** Why a protection may not be taken away, or null. */ freeHeld: string | null; /** Why the list of protected words may not be changed. */ protectHeld: string | null
  unread: boolean; nothing?: ReactNode; news?: ReactNode; /** The rows that a press on "Stop N…" takes. */ ready: Row[]
}

type Shape = 'open' | 'all' | 'why'
const shapeOf = (show: Show): Shape => (show === 'all' ? 'all' : WHY.includes(show) ? 'why' : 'open')
export function WasteList(p: WasteListProps) {
  // Another shape is another table: it must not take over the columns of the one before. Only the first one lands on the person's own view.
  const shape = shapeOf(p.show), first = useRef(true)
  useEffect(() => { first.current = false }, [])
  return <List key={shape} {...p} shape={shape} land={first.current && shape === 'open'} />
}
function List(p: WasteListProps & { shape: Shape; land: boolean }) {
  const { t, opens, show, held, shape } = p, why = shape === 'why', [land] = useState(p.land), phone = useNarrow(), all = p.rows ?? []
  // A button that stops lives as long as its seconds: the row is drawn again when they end.
  const live = t.can.map((q) => q.queueId).join('|')
  const lines = useMemo(() => p.rows?.map((r): Line => {
    const act = t.acts[r.id] ?? null
    return { id: r.id, r, act, way: !act || act.busy ? null : act.stop && live.split('|').includes(act.stop.queueId) ? 'stop' : act.back ? 'back' : null }
  }) ?? null, [p.rows, t.acts, live])

  // ── what a row offers ──
  const press: Record<ActKind, (r: Row, mine: Row[]) => unknown> = {
    yes: (_, mine) => t.decide(mine, true), no: (_, mine) => t.decide(mine, false), stop: (r) => t.stopRows([r]), stop2: (r) => opens.stop([r]), again: (r) => t.stopRows([r], true), unblock: (r) => t.unblockFor(r),
    safe: (r) => t.skip([r], 30, true), free: (r) => opens.free([r]), bring: (r) => t.unskip([r]), accounts: () => opens.accounts(), fix: (r) => opens.mend(r),
  }
  const verbs = (l: Line): RowVerb<Line>[] => {
    const { r, act } = l, name = nameOf(r.w), v = (label: string, onClick: () => unknown, no: string | null, long?: string): RowVerb<Line> => ({ label, ariaLabel: () => `${long ?? label.replace('…', '')}: ${name}`, onClick: () => void onClick(), disabled: () => no })
    // A row that was just changed offers its way back, and nothing else.
    if (act) return act.busy ? [] : l.way === 'stop' ? [v('Stop', () => t.stop([act.stop!]), t.stopping ? 'One moment…' : null)] : l.way === 'back' && t.news?.back ? [v('Take back', () => t.undoSaid([act.row], t.news!.back!), held)] : []
    const mine = r.group === 'waiting' ? together([r], all) : [r]
    return actsOf(r, held, show === 'all').map((a) => v(a.label, () => press[a.kind](r, mine), a.kind === 'free' ? a.held ?? p.freeHeld : a.held, a.long))
  }
  const menu = (l: Line): MenuItemDef[] => {
    const { r } = l, no = lockOf(r, held), shut = (w: string | null) => (w ? { disabled: true, description: w } : {}), own = isOwn(r.w), stops = r.w.state === 'RUNNING' && r.group !== 'waiting'
    return [
      { id: 'o', label: r.group === 'runs' ? 'Open' : 'Open: why is this waste?', onSelect: () => opens.row(r.id) },
      ...(stops ? [{ id: 'b', label: own ? 'Pause until…' : 'Block another way…', ...shut(no ?? stopHeld(r)), onSelect: () => opens.stop([r]) }] : []),
      { id: 'p', label: 'Protect this word…', ...shut(p.protectHeld), onSelect: () => opens.protect([termOf(r.w)]) },
      ...(mayskip(r) ? [{ id: 'h', heading: true as const, label: 'Skip for' }, ...SKIPS.map((s) => ({ id: `s${s.days}`, label: s.label, ...shut(no), onSelect: () => void t.skip([r], s.days) })), { id: 'sx', label: 'For good', ...shut(NO_FOREVER) }] : []),
      { id: 'x', separator: true as const }, { id: 'c', label: 'Copy the word', onSelect: () => void t.copy([termOf(r.w)]) },
    ]
  }

  // ── the columns ──
  const cols = useMemo<ColDef<Line>[]>(() => {
    const rows = lines ?? [], num = (o: Partial<ColDef<Line>>): ColDef<Line> => ({ type: 'rightAligned', ...(o.cellRenderer ? { cellClass: 'nds-ag-cell' } : {}), ...o }), d = (l?: Line) => l?.r.w.d, wide = (min: number, of: (l: Line) => Array<string | null>, more?: number) => fitWidth(rows.flatMap(of), { min, more })
    return ([
      { colId: 'term', headerName: 'Search or keyword', flex: 1, minWidth: 240, valueGetter: (x) => x.data && nameOf(x.data.r.w), cellRenderer: ({ data: l, api }: Cell) => <NameCell card={!api} r={l.r.w} campaign={l.r.w.campaign.name} /> },
      { colId: 'product', headerName: 'Product', width: fitWidth(rows.map((l) => productWord(l.r.w)), { min: 124, max: 146, more: 70 }), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && productWord(x.data.r.w), cellRenderer: ({ data: l }: Cell) => <ProductCell name={productWord(l.r.w)} market={l.r.w.market} /> },
      num({ colId: 'spend', headerName: show === 'all' || show === 'clash' ? 'Spent' : 'Wasted', width: wide(104, (l) => [cash(l.r.w, d(l)?.spendCents), plural(d(l)?.clicks ?? 0, 'click')], 36), valueGetter: (x) => d(x.data)?.spendCents ?? (x.data ? d(x.data)?.clicks : null), cellRenderer: ({ data: l }: Cell) => <Two right a={cash(l.r.w, d(l)?.spendCents)} b={plural(d(l)?.clicks ?? 0, 'click')} /> }),
      { colId: 'xCpa', headerName: 'Sold, of expected', width: wide(156, (l) => [expectSaid(expectOf(l.r.w))]), hide: show === 'held', cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (expectOf(x.data.r.w).sales ?? null), valueFormatter: (x) => (x.data ? expectSaid(expectOf(x.data.r.w)) : ''), cellRenderer: ({ data: l }: Cell) => { const e = expectOf(l.r.w); return e.perSaleCents !== null && !e.orders ? <Tooltip label={`One sale may cost ${cash(l.r.w, e.perSaleCents)}. This money was enough for ${(e.sales ?? 0).toFixed(1)}.`}><span><Expected w={l.r.w} /></span></Tooltip> : <Expected w={l.r.w} /> } },
      { colId: 'trend', headerName: 'A week', width: 104, hide: shape !== 'open', sortable: false, cellClass: 'nds-ag-cell', cellRenderer: ({ data: l }: Cell) => (l.r.w.spark?.length ? <Sparkline values={l.r.w.spark} label={`Spent a week on ${nameOf(l.r.w)}, ${l.r.w.spark.length} weeks`} shape="line" domain={[0, null]} format={(v) => cash(l.r.w, v)} /> : <span className="ads-muted">{l.r.w.spark ? '–' : 'Hidden'}</span>) },
      ...(why ? [{ colId: 'note', headerName: NOTE[show] ?? 'What is wrong', width: 326, autoHeight: true, cellClass: 'ads-tall', valueGetter: (x) => x.data && noteOf(x.data.r), cellRenderer: ({ data: l }: Cell) => <span className="ads-h-why">{noteOf(l.r)}{l.r.w.followUp && <em className="ads-n-follow">{followSaid(l.r.w)!.words}</em>}</span> }] satisfies ColDef<Line>[] : []),
      { colId: 'owner', headerName: 'Who looks after it', hide: why, width: 164, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && ownerWord(x.data.r.w.owner), cellRenderer: ({ data: l }: Cell) => { const o = l.r.w.owner, id = o.kind === 'RULE' ? o.id : null; return id ? <Button variant="link" size="xs" className="ads-n-rule" onClick={() => opens.rule(id)}><span className="ads-n-clip">{p.ruleName(id) ?? ownerWord(o)}</span></Button> : <span className={o.kind === 'NONE' ? 'ads-muted' : undefined}>{ownerWord(o)}</span> } },
      { colId: 'state', headerName: 'State', hide: why && show !== 'held', width: Math.max(wide(118, (l) => [stateOf(l.r).word], 40), fitWidth([...rows.map((l) => underState(l.r)?.words ?? null)], { min: 0, more: 34, px: 11.5, weight: 400 }), fitWidth(ACT_WORDS, { min: 0, more: 26 })), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.act?.words ?? stateOf(x.data.r).word), cellRenderer: ({ data: l }: Cell) => <StateCell s={stateOf(l.r)} act={l.act} under={underState(l.r)} /> },
      num({ colId: 'impressions', headerName: 'Views', hide: true, width: 104, valueGetter: (x) => d(x.data)?.impressions }), num({ colId: 'clicks', headerName: 'Clicks', hide: true, width: 100, valueGetter: (x) => d(x.data)?.clicks }), num({ colId: 'orders', headerName: 'Sold', hide: true, width: 90, valueGetter: (x) => d(x.data)?.orders }),
      num({ colId: 'cpc', headerName: 'Price of a click', hide: true, width: 144, valueGetter: (x) => d(x.data)?.cpcCents, valueFormatter: (x) => (x.data ? cash(x.data.r.w, d(x.data)?.cpcCents) : '') }),
      num({ colId: 'acos', headerName: 'ACoS', hide: true, width: 100, valueGetter: (x) => d(x.data)?.acosPct, valueFormatter: (x) => { const v = d(x.data)?.acosPct; return v == null ? (d(x.data)?.orders ? '–' : 'No sale') : `${v.toFixed(1)}%` } }),
      num({ colId: 'spend90', headerName: 'Wasted, 90 days', hide: true, width: 152, valueGetter: (x) => x.data?.r.w.d90?.spendCents, valueFormatter: (x) => (x.data ? cash(x.data.r.w, x.data.r.w.d90 ? x.data.r.w.d90.spendCents : null) : '') }),
      num({ colId: 'stockOut', headerName: 'Days without stock', hide: true, width: 166, valueGetter: (x) => x.data?.r.w.stockOutDays }), num({ colId: 'stillServes', headerName: 'Also runs in', hide: true, width: 130, valueGetter: (x) => x.data?.r.w.stillServesIn }),
      { colId: 'via', headerName: 'Shown through', hide: true, width: 170, cellClass: 'nds-ag-cell', valueGetter: (x) => keywordWords(x.data?.r.w.via?.name ?? '–') }, { colId: 'market', headerName: 'Market', hide: true, width: 110, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && marketName(x.data.r.w.market) },
      { colId: 'group', headerName: 'Ad group', hide: true, width: 170, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.w.adGroup.name },
    ] satisfies ColDef<Line>[]).map((c): ColDef<Line> => ({ ...c, equals: () => false }))
    // The widths are measured on the words of the list that is open, not on each press.
  }, [shape, show, p.rows, p.ruleName]) // eslint-disable-line react-hooks/exhaustive-deps

  const { views, saved } = useShowViews({ surface: `ads-neg-wasting:2:${shape}`, views: 'ads-neg-wasting', land, show, shows: SHOWS, onShow: p.onShow })
  const dims = scopeDims(p.filter), n = p.counts
  const bulk = (ls: Line[], clear: () => void) => {
    const rows = ls.filter((l) => !l.act).map((l) => l.r), go = (f: () => unknown) => () => { clear(); f() }
    const away = <TakeAway rows={ls} file="negative-targeting" words={(l) => termOf(l.r.w)} copy={(w) => void t.copy(w)} columns={[['Search or keyword', (l) => nameOf(l.r.w)], ['Kind', (l) => kindWord(l.r.w)], ['Campaign', (l) => l.r.w.campaign.name], ['Ad group', (l) => l.r.w.adGroup.name], ['Product', (l) => productWord(l.r.w)], ['Market', (l) => l.r.w.market], ['Spent', (l) => cash(l.r.w, l.r.w.d?.spendCents)], ['Clicks', (l) => l.r.w.d?.clicks], ['Sold, of expected', (l) => expectSaid(expectOf(l.r.w))], ['Who looks after it', (l) => ownerWord(l.r.w.owner)], ['State', (l) => stateOf(l.r).word]]} />
    if (held) return away
    if (show === 'read') return <><Button size="sm" onClick={opens.accounts}>Open {rows[0] ? marketName(rows[0].w.market) : 'it'}…</Button>{away}</>
    const mine = together(rows.filter((r) => r.group === 'waiting'), all), stop = rows.filter((r) => r.group !== 'waiting' && !stopHeld(r) && r.w.verb.action !== 'REMOVE_NEGATIVE'), safe = rows.filter((r) => r.group === 'protected'), skip = rows.filter(mayskip), back = rows.filter((r) => r.group === 'skipped')
    return <>
      {stop.length + mine.length > 0 && <Button size="sm" variant={show === 'waiting' ? undefined : 'primary'} heldReason={stop.length ? null : 'These wait for your yes or no'} onClick={() => opens.stop(rows.filter((r) => r.group !== 'waiting'))}><Ban size={13} aria-hidden /> Stop {stop.length || ''}…</Button>}
      {mine.length > 0 && <><Button size="sm" onClick={go(() => t.decide(mine, true))}><Check size={13} aria-hidden /> Yes to {mine.length}</Button><Button size="sm" onClick={go(() => t.decide(mine, false))}><X size={13} aria-hidden /> No to {mine.length}</Button></>}
      {safe.length > 0 && <><Button size="sm" onClick={go(() => t.skip(safe, 30, true))}>Keep {safe.length} safe, 30 days</Button><Button size="sm" heldReason={p.freeHeld} onClick={() => opens.free(safe)}>Take protection away and block…</Button></>}
      {back.length > 0 && <Button size="sm" onClick={go(() => t.unskip(back))}>Bring back {back.length}</Button>}
      {skip.length > safe.length && <Drop label="Skip" name={`Skip ${plural(skip.length, 'row')} for`} items={[...SKIPS.map((s): MenuItemDef => ({ id: String(s.days), label: s.label, onSelect: go(() => t.skip(skip, s.days)) })), { id: 'x', label: 'For good', disabled: true, description: NO_FOREVER }]} />}
      <Button size="sm" heldReason={p.protectHeld} onClick={() => opens.protect(rows.map((r) => termOf(r.w)))}><ShieldCheck size={13} aria-hidden /> Protect…</Button>
      {away}
    </>
  }
  return (<>
    <ShowChips unread={p.unread} options={SHOWS.map((s) => ({ value: s, word: SHOW_WORD[s], n: n ? n[s] : null }))} value={show} onChange={(v) => p.onShow(v as Show)} right={<><GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />
      {p.ready.length > 0 && <Button size="sm" variant="primary" heldReason={held} onClick={() => opens.stop(p.ready)}><Ban size={14} aria-hidden /> Stop {p.ready.length}…</Button>}</>} />
    {p.news}
    <ListCard<Line> unread={p.unread} noun={show === 'wasting' ? 'wasting' : 'rows'} one={show === 'wasting' ? 'wasting' : 'row'} searchWords="Search word or campaign" rows={lines} total={Math.max(n?.[show] ?? 0, lines?.length ?? 0)} room={ROOM} cols={cols} searchIn={(l) => searchText(l.r)} remember={`negatives-${show}`} saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} filters={[p.more[0]!, dims.product]} more={[dims.portfolio, dims.campaign, dims.adGroup, ...p.more.slice(1)]} onClear={p.clearAll} order={p.order}
      onOpen={(l) => opens.row(l.id)} verbs={verbs} rowMenu={menu} rowMenuName={(l) => `More for ${nameOf(l.r.w)}`} bulk={bulk}
      nothing={p.nothing ?? <EmptyState title="Nothing here" description="Nothing fits this list, your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      card={{ term: { role: 'title' }, state: { role: 'hidden' }, product: { role: 'hidden' }, trend: { role: 'hidden' }, owner: { label: 'Looks after it' },
        spend: { label: show === 'all' || show === 'clash' ? 'Spent' : 'Wasted', draw: (l) => <span className="ads-num"><b>{cash(l.r.w, l.r.w.d?.spendCents)}</b> on {plural(l.r.w.d?.clicks ?? 0, 'click')}</span> }, xCpa: { label: 'Sold' } }}
      cardSub={(l) => { const f = underState(l.r)?.words ?? reachesSaid(l.r.w); return `${kindWord(l.r.w)}, ${l.r.w.campaign.name}, ${productWord(l.r.w)}, ${marketName(l.r.w.market)}${f ? `. ${f}` : ''}` }} cardMeta={(l) => <StateCell s={stateOf(l.r)} act={l.act} />} />
  </>)
}
