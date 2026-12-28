'use client'

/** The view Words: a word that wastes money in many searches, blocked once. The saved views of the page before go on working (`ads-neg-words`). */
import { Fragment, useMemo, type ReactNode } from 'react'
import { Ban, ShieldCheck } from 'lucide-react'
import { EmptyState, type MenuItemDef } from '@/design-system/components'
import { useNarrow } from '@/design-system/components/useNarrow'
import { GridViewsMenu, type ColDef, type RowVerb } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { ListCard } from '../../../_parts/ListCard'
import { ShowChips } from '../../../_parts/ShowChips'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'
import { scopeDims } from '../../bid/_shared/scopeDims'
import { ProductCell, Two } from '../../_searches/parts'
import { useShowViews } from '../../_searches/useShowViews'
import { StateCell, TakeAway } from '../parts'
import { cash, plural, searches } from '../waste/rows'
import type { Where } from '../waste/wasteTypes'
import { actWords, type Act, type WasteTasks, type WordItem } from '../waste/useWasteTasks'
import { ROOM } from '../waste/WasteList'
import { blockHeld, examplesOf, examplesSaid, WORD_SHOW, WORD_SHOWS, wordState, wordText, type WordShow } from './words'

export interface WordLine { id: string; r: WordItem; act: Act | null; way: 'stop' | null }
export interface WordOpens { row: (id: string, tab?: string) => void; block: (rows: WordItem[], where?: Where) => void; protect: (words: string[]) => void }
type Cell = { data: WordLine; api?: unknown }
/** Only the names of the searches may end in "…"; how many more there are is always read. */
function Examples({ v }: { v: WordItem['v'] }) {
  const { show, rest } = examplesOf(v)
  return <span className="ads-n-ex ads-sub" title={examplesSaid(v)}>{show.length ? show.map((x, i) => <Fragment key={x}>{i > 0 && <span>·</span>}<i>{x}</i></Fragment>) : <span>{examplesSaid(v)}</span>}{show.length > 0 && rest > 0 && <span>· {rest.toLocaleString('en-GB')} more</span>}</span>
}
const ACT_WORDS = [actWords('word'), 'goes in 20 s']
export function WordsList(p: {
  rows: WordItem[] | null; counts: Record<WordShow, number> | null; show: WordShow; onShow: (s: WordShow) => void
  viewSwitch: { views: { value: string; label: string }[]; view: string; onView: (v: string) => void }
  filter: ScopeFilter; q: string; onQ: (q: string) => void; clearAll: () => void
  t: WasteTasks; opens: WordOpens; order: { current: () => string[] }; held: string | null; protectHeld: string | null; unread: boolean; nothing?: ReactNode; news?: ReactNode
}) {
  const { t, opens, show, held } = p, phone = useNarrow(), live = t.can.map((q) => q.queueId).join('|')
  const lines = useMemo(() => p.rows?.map((r): WordLine => { const act = t.acts[r.id] ?? null; return { id: r.id, r, act, way: act?.stop && live.split('|').includes(act.stop.queueId) ? 'stop' : null } }) ?? null, [p.rows, t.acts, live])
  const verbs = (l: WordLine): RowVerb<WordLine>[] => (l.act ? (l.way === 'stop' ? [{ label: 'Stop', ariaLabel: () => `Stop: ${l.r.v.word}`, onClick: () => void t.stop([l.act!.stop!]), disabled: () => (t.stopping ? 'One moment…' : null) }] : []) : [{ label: 'Block word…', ariaLabel: () => `Block the word ${l.r.v.word}`, onClick: () => opens.block([l.r]), disabled: () => blockHeld(l.r, held) }])
  const menu = ({ r }: WordLine): MenuItemDef[] => {
    const shut = (w: string | null) => (w ? { disabled: true, description: w } : {})
    return [{ id: 'o', label: 'Open', onSelect: () => opens.row(r.id) }, { id: 'w', label: 'Block word in the whole campaigns…', ...shut(blockHeld(r, held)), onSelect: () => opens.block([r], 'campaign') }, { id: 'p', label: 'Protect this word…', ...shut(p.protectHeld), onSelect: () => opens.protect([r.v.word]) }, { id: 'x', separator: true as const }, { id: 'c', label: 'Copy the word', onSelect: () => void t.copy([r.v.word]) }]
  }
  const cols = useMemo<ColDef<WordLine>[]>(() => {
    const rows = lines ?? [], num = (o: Partial<ColDef<WordLine>>): ColDef<WordLine> => ({ type: 'rightAligned', ...(o.cellRenderer ? { cellClass: 'nds-ag-cell' } : {}), ...o }), wide = (min: number, of: (l: WordLine) => Array<string | null>, more?: number) => fitWidth(rows.flatMap(of), { min, more })
    return ([
      { colId: 'word', headerName: 'Word', width: fitWidth(rows.map((l) => l.r.v.word), { min: 200, max: 280 }), valueGetter: (x) => x.data?.r.v.word, cellRenderer: ({ data: l, api }: Cell) => (api ? <Two a={l.r.v.word} b={`in ${searches(l.r.v.terms)}`} /> : <span className="ads-h-wrap">{l.r.v.word}</span>) },
      { colId: 'terms', headerName: 'Searches with this word', flex: 1, minWidth: 220, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.v.terms, valueFormatter: (x) => (x.data ? examplesSaid(x.data.r.v) : ''), cellRenderer: ({ data: l }: Cell) => <Examples v={l.r.v} /> },
      { colId: 'products', headerName: 'Products', width: 132, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.r.v.product?.name ?? plural(x.data.r.v.products, 'product')), cellRenderer: ({ data: l }: Cell) => { const v = l.r.v; return v.product ? <ProductCell name={v.product.name} market={v.market} /> : <Two a={plural(v.products, 'product')} b={marketName(v.market)} /> } },
      num({ colId: 'spend', headerName: 'Spent', width: wide(112, (l) => [cash(l.r.v, l.r.v.d.spendCents), plural(l.r.v.d.clicks, 'click')], 36), valueGetter: (x) => x.data?.r.v.d.spendCents ?? x.data?.r.v.d.clicks, valueFormatter: (x) => (x.data ? cash(x.data.r.v, x.data.r.v.d.spendCents) : ''), cellRenderer: ({ data: l }: Cell) => <Two right a={cash(l.r.v, l.r.v.d.spendCents)} b={plural(l.r.v.d.clicks, 'click')} /> }),
      num({ colId: 'orders', headerName: 'Sold', width: 88, valueGetter: (x) => x.data?.r.v.d.orders }), num({ colId: 'places', headerName: 'Ad groups', width: 118, valueGetter: (x) => x.data?.r.v.places.adGroups }),
      { colId: 'state', headerName: 'State', width: Math.max(wide(136, (l) => [wordState(l.r.v).word], 44), fitWidth(ACT_WORDS, { min: 0 })), cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && (x.data.act?.words ?? wordState(x.data.r.v).word), cellRenderer: ({ data: l }: Cell) => <StateCell s={wordState(l.r.v)} act={l.act} /> },
      num({ colId: 'impressions', headerName: 'Views', hide: true, width: 104, valueGetter: (x) => x.data?.r.v.d.impressions }), num({ colId: 'clicks', headerName: 'Clicks', hide: true, width: 100, valueGetter: (x) => x.data?.r.v.d.clicks }),
      num({ colId: 'cpc', headerName: 'Price of a click', hide: true, width: 144, valueGetter: (x) => x.data?.r.v.d.cpcCents, valueFormatter: (x) => (x.data ? cash(x.data.r.v, x.data.r.v.d.cpcCents) : '') }),
      num({ colId: 'acos', headerName: 'ACoS', hide: true, width: 100, valueGetter: (x) => x.data?.r.v.d.acosPct, valueFormatter: (x) => { const d = x.data?.r.v.d; return d?.acosPct == null ? (d?.orders ? '–' : 'No sale') : `${d.acosPct.toFixed(1)}%` } }),
      num({ colId: 'sold', headerName: 'Searches that sold', hide: true, width: 166, valueGetter: (x) => x.data?.r.v.sold }), num({ colId: 'stockOut', headerName: 'Days without stock', hide: true, width: 166, valueGetter: (x) => x.data?.r.v.stockOutDays }),
      { colId: 'covered', headerName: 'Also stops with', hide: true, width: 150, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data?.r.v.coveredBy ?? '–' },
      { colId: 'market', headerName: 'Market', hide: true, width: 110, cellClass: 'nds-ag-cell', valueGetter: (x) => x.data && marketName(x.data.r.v.market) },
    ] satisfies ColDef<WordLine>[]).map((c): ColDef<WordLine> => ({ ...c, equals: () => false }))
  }, [show, p.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const { views, saved } = useShowViews({ surface: 'ads-neg-words:2', views: 'ads-neg-words', show, shows: WORD_SHOWS, onShow: p.onShow }), dims = scopeDims(p.filter)
  const bulk = (ls: WordLine[]) => {
    const rows = ls.filter((l) => !l.act).map((l) => l.r), can = rows.filter((r) => !blockHeld(r, held))
    const away = <TakeAway rows={ls} file="negative-targeting-words" words={(l) => l.r.v.word} copy={(w) => void t.copy(w)} columns={[['Word', (l) => l.r.v.word], ['Searches', (l) => l.r.v.terms], ['Searches that sold', (l) => l.r.v.sold], ['Spent', (l) => cash(l.r.v, l.r.v.d.spendCents)], ['Clicks', (l) => l.r.v.d.clicks], ['Sold', (l) => l.r.v.d.orders], ['Ad groups', (l) => l.r.v.places.adGroups], ['Products', (l) => l.r.v.product?.name ?? l.r.v.products], ['Market', (l) => l.r.v.market], ['State', (l) => wordState(l.r.v).word]]} />
    if (held) return away
    return <><Button size="sm" variant="primary" heldReason={can.length ? null : rows[0] ? blockHeld(rows[0], held) : 'These are on their way'} onClick={() => opens.block(rows)}><Ban size={13} aria-hidden /> Block {can.length || ''} {can.length === 1 ? 'word' : 'words'}…</Button>
      <Button size="sm" heldReason={p.protectHeld} onClick={() => opens.protect(rows.map((r) => r.v.word))}><ShieldCheck size={13} aria-hidden /> Protect…</Button>{away}</>
  }
  return (<>
    <ShowChips unread={p.unread} options={WORD_SHOWS.map((s) => ({ value: s, word: WORD_SHOW[s], n: p.counts ? p.counts[s] : null }))} value={show} onChange={(v) => p.onShow(v as WordShow)} right={<GridViewsMenu views={views} heldReason={phone ? 'Save a view on a wide screen: a phone has no columns' : null} />} />
    {p.news}
    <ListCard<WordLine> unread={p.unread} noun="words" one="word" searchWords="Search a word" rows={lines} total={Math.max(p.counts?.[show] ?? 0, lines?.length ?? 0)} room={ROOM} cols={cols} searchIn={(l) => wordText(l.r)} remember={`negative-words-${show}`} saved={saved} kind="two-line"
      {...p.viewSwitch} q={p.q} onQ={p.onQ} filters={[dims.product, dims.portfolio, dims.campaign, dims.adGroup]} onClear={p.clearAll} order={p.order}
      onOpen={(l) => opens.row(l.id)} verbs={verbs} rowMenu={menu} rowMenuName={(l) => `More for ${l.r.v.word}`} bulk={bulk}
      nothing={p.nothing ?? <EmptyState title="No word here" description="Nothing fits this list, your words and your filters." action={<Button size="sm" onClick={p.clearAll}>Clear all</Button>} />}
      card={{ word: { role: 'title' }, state: { role: 'hidden' }, terms: { role: 'hidden' }, products: { role: 'hidden' }, places: { role: 'hidden' }, orders: { role: 'hidden' }, spend: { label: 'Spent', draw: (l) => <span className="ads-num"><b>{cash(l.r.v, l.r.v.d.spendCents)}</b> on {plural(l.r.v.d.clicks, 'click')}, {l.r.v.d.orders} sold</span> } }}
      cardSub={(l) => `In ${searches(l.r.v.terms)}: ${examplesSaid(l.r.v)}. ${l.r.v.product?.name ?? plural(l.r.v.products, 'product')}, ${marketName(l.r.v.market)}`} cardMeta={(l) => <StateCell s={wordState(l.r.v)} act={l.act} />} />
  </>)
}
