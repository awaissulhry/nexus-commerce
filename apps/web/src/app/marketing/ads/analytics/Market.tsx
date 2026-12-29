'use client'

/** Analytics › Market: where buyers go away from us, and every search of the week with the one thing to do about it. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Gavel, KeyRound, PackageSearch, Radar } from 'lucide-react'
import type { AdsMarketAnswer, AdsSearchAct, AdsSearchRow } from '@nexus/shared/ads-insight'
import { Banner, Disclosure, EmptyState, type MenuItemDef } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, InfoTip, Tag } from '@/design-system/primitives'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { AdsLink, marketName } from '../_frame'
import { MiniSteps, ShareBar } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { ListCard } from '../_parts/ListCard'
import { NotRead, ReadingLines } from '../_parts/states'
import { Table } from '../_parts/Table'
import { listOf } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count } from '../campaigns/_manager/format'
import type { Read } from '../campaigns/_manager/read'
import { ActCell, NewsLine, Two } from '../rules-automation/_searches/parts'
import { plural, searches } from '../rules-automation/_searches/words'
import { weekWords } from '../rules-automation/keyword-tracker/rank'
import { FollowPlace, rankHref } from './FollowPlace'
import { MakeKeywords, type ProductOf } from './MakeKeywords'
import { ACT, ANY, chosen, inView, losesMost, ordersSay, partOf, partWords, STATE, STATES, STEP_NAMES, stepsSay, together, viewOf, weekLines, type Choice, type View } from './marketWords'
import { RaiseBids, RAISE_MOST } from './RaiseBids'
import { SearchWindow } from './SearchWindow'
import { Steps } from './Steps'
import type { Kind, SearchActs } from './useSearchActs'

const cell = 'nds-ag-cell', ICON = { make: KeyRound, raise: Gavel, product: ExternalLink, follow: Radar } as const, MOST_MAKE = 200
interface Hands { acts: SearchActs['acts']; many: boolean; productOf: ProductOf; heldFor: (act: AdsSearchAct, r: AdsSearchRow) => string | null; onAct: (act: AdsSearchAct, r: AdsSearchRow) => void }
type Cell = { data: AdsSearchRow }
const nameOf = (h: Hands, r: AdsSearchRow): string => { const p = h.productOf(r); return p ? p.name ?? p.sku ?? p.asin : 'None of your products was seen' }
const doWords = (r: AdsSearchRow): string => (r.act === 'follow' && r.followed ? 'You follow it' : ACT[r.act])
/** As in the picture: a number and a tag have no menu in their head. The sort is a press on the head, the filters stand above. */
const SLIM = { suppressHeaderMenuButton: true }
const colsOf = (h: { current: Hands }): ColDef<AdsSearchRow>[] => [
  { colId: 'word', headerName: 'Buyers search', flex: 1, minWidth: 212, valueGetter: (p) => p.data?.word, cellRenderer: ({ data: r }: Cell) => <Two a={r.word} b={h.current.many ? `${marketName(r.market)} · ${nameOf(h.current, r)}` : nameOf(h.current, r)} /> },
  { colId: 'market', headerName: 'Seen a week', width: 110, ...SLIM, type: 'rightAligned', headerTooltip: 'Views of all sellers in the week', valueGetter: (p) => p.data?.steps[0]?.all, valueFormatter: (p) => count(p.value) },
  { colId: 'share', headerName: 'Your part of views', width: 184, cellClass: cell, valueGetter: (p) => p.data?.parts[0] ?? null, cellRenderer: ({ data: r }: Cell) => <ShareBar v={r.parts[0] ?? null} max={0.2} text={partWords(r.parts[0])} tone={(r.parts[0] ?? 1) < 0.04 ? 'bad' : 'cat-1'} /> },
  { colId: 'steps', headerName: 'Seen to bought', width: 122, ...SLIM, sortable: false, cellClass: cell, headerTooltip: 'Your part at each step: seen, clicked, in the cart, bought', valueGetter: (p) => (p.data ? stepsSay(p.data) : ''), cellRenderer: ({ data: r }: Cell) => <MiniSteps parts={r.parts} say={stepsSay(r)} /> },
  { colId: 'sold', headerName: 'Orders you got', width: 122, ...SLIM, type: 'rightAligned', valueGetter: (p) => p.data?.parts[3] ?? null, cellRenderer: ({ data: r }: Cell) => <Two right a={partWords(r.parts[3])} b={ordersSay(r.steps[3])} /> },
  { colId: 'kw', headerName: 'Your keywords', width: 118, ...SLIM, type: 'rightAligned', valueGetter: (p) => p.data?.keywords, cellRenderer: ({ data: r }: Cell) => (r.keywords ? r.keywords : <span className="ads-muted">{r.off ? `None, ${r.off} off` : 'None'}</span>) },
  { colId: 'lost', headerName: 'What happens', width: 128, ...SLIM, cellClass: cell, valueGetter: (p) => (p.data ? STATE[p.data.state].tag : ''), cellRenderer: ({ data: r }: Cell) => { const a = h.current.acts[r.id]; return a ? <ActCell act={a} /> : <Tag tone={STATE[r.state].tone}>{STATE[r.state].tag}</Tag> } },
  { colId: 'top', hide: true, headerName: 'Top of search', width: 130, type: 'rightAligned', headerTooltip: 'How often your ads stood at the very top: the campaigns with this word, 30 days', valueGetter: (p) => p.data?.top ?? null, valueFormatter: (p) => (p.value == null ? 'Not known' : partWords(p.value, 0)) },
  { colId: 'volume', hide: true, headerName: 'Searches', width: 110, type: 'rightAligned', valueGetter: (p) => p.data?.volume ?? null, valueFormatter: (p) => count(p.value) },
  { colId: 'pages', hide: true, headerName: 'Your products seen', width: 150, type: 'rightAligned', valueGetter: (p) => p.data?.products },
  { colId: 'weighted', hide: true, headerName: 'Part, by place', width: 130, type: 'rightAligned', headerTooltip: 'A view low on the page counts less', valueGetter: (p) => p.data?.byPlace ?? null, valueFormatter: (p) => (p.value == null ? 'Not known' : partWords(p.value)) },
  { colId: 'ours', hide: true, headerName: 'Your views', width: 110, type: 'rightAligned', valueGetter: (p) => p.data?.steps[0]?.ours ?? null, valueFormatter: (p) => count(p.value) },
  { colId: 'myclicks', hide: true, headerName: 'Your part of the clicks', width: 170, type: 'rightAligned', valueGetter: (p) => p.data?.parts[1] ?? null, valueFormatter: (p) => partWords(p.value) },
  { colId: 'mycart', hide: true, headerName: 'Your part in the cart', width: 160, type: 'rightAligned', valueGetter: (p) => p.data?.parts[2] ?? null, valueFormatter: (p) => partWords(p.value) },
  { colId: 'topmix', hide: true, headerName: 'Your views at the top', width: 160, type: 'rightAligned', headerTooltip: 'Of the views of your ads in the search', valueGetter: (p) => p.data?.topMix ?? null, valueFormatter: (p) => (p.value == null ? 'Not known' : partWords(p.value, 0)) },
  { colId: 'mbuys', hide: true, headerName: 'All orders', width: 110, type: 'rightAligned', valueGetter: (p) => p.data?.steps[3]?.all, valueFormatter: (p) => count(p.value) },
  { colId: 'do', headerName: 'Do it', width: 172, ...SLIM, sortable: false, cellClass: cell, valueGetter: (p) => (p.data ? `${p.data.act}|${p.data.followed}` : ''), cellRenderer: ({ data: r }: Cell) => { const I = ICON[r.act], done = r.act === 'follow' && r.followed; return <Button size="sm" variant={r.act === 'make' || r.act === 'raise' ? 'tonal' : undefined} heldReason={h.current.acts[r.id]?.busy ? 'One moment…' : done ? 'It stands on a list of Rank & share' : h.current.heldFor(r.act, r)} onClick={() => h.current.onAct(r.act, r)}><I size={13} aria-hidden /> {doWords(r)}</Button> } },
]

export interface MarketProps { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; read: Read<AdsMarketAnswer>; t: SearchActs; held: string | null; heldBids: string | null; /** Why Nexus may not write in a market. */ block: (market: string) => string | null }
export function Market({ q, put, read, t, held, heldBids, block }: MarketProps) {
  const a = read.data, view = viewOf(q.get('view')), openId = q.get('open'), [c, setC] = useState<Choice>(ANY), [win, setWin] = useState<{ act: 'make' | 'raise' | 'follow'; rows: AdsSearchRow[] } | null>(null), order = useRef<() => string[]>(() => [])
  const markets = a?.markets ?? [], many = markets.length > 1, rows = a?.rows ?? null, currencyOf = useCallback((m: string) => markets.find((x) => x.market === m)?.currency ?? 'EUR', [markets]) // eslint-disable-line react-hooks/exhaustive-deps
  const productOf = useCallback<ProductOf>((r) => (r.best && a?.products[r.best] ? { ...a.products[r.best]!, asin: r.best } : null), [a]), productName = useCallback((r: AdsSearchRow) => { const p = productOf(r); return p?.name ?? p?.sku ?? '' }, [productOf])
  const middle = useCallback((m: string) => { const b = (rows ?? []).flatMap((r) => (r.market === m && r.bidCents ? [r.bidCents] : [])).sort((x, y) => x - y); return b.length ? b[(b.length - 1) >> 1]! : null }, [rows])
  const families = useMemo(() => [...new Map(Object.values(a?.products ?? {}).flatMap((p) => (p.family ? [[p.family, { id: p.family, name: p.name ?? p.sku ?? p.family }] as const] : []))).values()].sort((x, y) => x.name.localeCompare(y.name)), [a])

  const heldFor = (act: AdsSearchAct, r: AdsSearchRow): string | null => (act === 'product' ? (productOf(r)?.id ? null : 'Nexus does not know this product') : act === 'follow' ? held ?? (r.followed ? 'You follow it already' : null) : held ?? block(r.market) ?? (act === 'raise' ? heldBids ?? (r.keywords ? null : 'You have no keyword with these words') : null))
  const onAct = (act: AdsSearchAct, r: AdsSearchRow) => { if (act === 'product') { window.open(workspaceHref(browserWorkspaceId(), `/products/${productOf(r)!.id}/edit`), '_blank', 'noopener'); return } setWin({ act, rows: [r] }) }
  const hands = useRef<Hands>(null!); hands.current = { acts: t.acts, many, productOf, heldFor, onAct }
  // A row that got an answer, or another choice of markets: its cells are drawn again.
  const cols = useMemo(() => colsOf(hands), [t.acts, many, held, a]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => rows?.filter((r) => inView(r, view) && chosen(r, c, productName)) ?? null, [rows, view, c, productName]), nOf = (v: View) => (rows ?? []).filter((r) => inView(r, v)).length, n = { all: nOf('all'), room: nOf('room'), do: nOf('do'), win: nOf('win'), away: nOf('away') }
  useEffect(() => { if (view === 'away' && rows && !n.away) put({ view: null }) }, [view, rows, n.away, put])
  if (read.error && !a) return <NotRead what="The market" onRetry={() => read.again()}>Your ads go on as before. {read.error}</NotRead>
  if (!a) return <><ReadingLines rows={4} label="the market" /><ReadingLines rows={8} label="the searches" /></>
  if (!a.week) return <Card title="Amazon has not sent the searches yet"><EmptyState icon={<PackageSearch size={24} aria-hidden />} title="No report of the searches" description="Amazon sends them once a week, for brands that are registered with Amazon. When the first one comes, it stands here." /></Card>

  const names = markets.map((m) => marketName(m.market)), lines = weekLines(markets), now = together(markets.map((m) => m.weeks.at(-1)?.steps ?? [])), trend = STEP_NAMES.map((_, i) => lines.map((l) => l.parts[i] ?? null)), here = lines.at(-1), thin = here?.out ?? null, one = markets.length === 1 ? markets[0]! : null
  const counted = markets.reduce((x, m) => x + m.counted, 0), advertised = markets.reduce((x, m) => x + m.advertised, 0), waits = markets.filter((m) => m.weeks.at(-1)?.state === 'none').map((m) => marketName(m.market)), inWeek = rows!.length
  const filters: FilterDimension[] = [
    { key: 'lost', label: 'What happens', kind: 'multiselect', value: c.states, onChange: (states) => setC((x) => ({ ...x, states })), options: STATES.map((s) => ({ value: s, label: STATE[s].tag, count: rows!.filter((r) => inView(r, view) && r.state === s).length })).filter((o) => o.count > 0 || c.states.includes(o.value)) },
    { key: 'prod', label: 'Product', kind: 'multiselect', value: c.products, onChange: (products) => setC((x) => ({ ...x, products })), options: [...new Set(rows!.map(productName))].filter(Boolean).sort((x, y) => x.localeCompare(y)).map((p) => ({ value: p, label: p })) },
  ]
  const more: FilterDimension[] = [{ key: 'share', label: 'Your part of views', kind: 'range', min: c.min, max: c.max, onChange: (min: string, max: string) => setC((x) => ({ ...x, min, max })), suffix: '%' } as FilterDimension, { key: 'nokw', label: 'Without a keyword', kind: 'toggle', value: c.nokw, onChange: (nokw) => setC((x) => ({ ...x, nokw })) }]
  const views = [{ value: 'all', label: 'All' }, { value: 'room', label: `Most to win (${n.room})` }, { value: 'do', label: `Do something (${n.do})` }, { value: 'win', label: `You win (${n.win})` }, ...(n.away ? [{ value: 'away', label: `Not for me (${n.away})` }] : [])]
  const menu = (r: AdsSearchRow): MenuItemDef[] => [
    { id: 'o', label: 'Open', onSelect: () => put({ open: r.id }, true) }, { id: 'k', label: 'Make a keyword…', disabled: !!heldFor('make', r), description: heldFor('make', r) ?? undefined, onSelect: () => onAct('make', r) }, { id: 'r', label: 'Raise the bid…', disabled: !!heldFor('raise', r), description: heldFor('raise', r) ?? undefined, onSelect: () => onAct('raise', r) },
    { id: 'p', label: 'Open product in Commerce', disabled: !!heldFor('product', r), onSelect: () => onAct('product', r) }, { id: 'f', label: r.followed ? 'You follow it' : 'Follow the place…', disabled: !!heldFor('follow', r), onSelect: () => onAct('follow', r) },
    { id: 'b', label: 'Block this search…', description: 'Opens Negative targeting with this search', onSelect: () => window.open(workspaceHref(browserWorkspaceId(), `/marketing/ads/rules-automation/negative-targeting?show=all&q=${encodeURIComponent(r.word)}&chs=amazon&mks=${r.market}`), '_self') },
    { id: 'n', label: r.away ? 'Back in the list' : 'Not for me', disabled: !!held || a.awayUnread, description: held ?? (a.awayUnread ? 'What you put away could not be read' : r.away ? undefined : 'It leaves this list. Nothing changes at Amazon'), onSelect: () => void t.putAway([r], !r.away) },
  ]
  const open = openId ? rows!.find((r) => r.id === openId) ?? null : null, close = (clear?: () => void) => () => { setWin(null); clear?.() }
  const bulk = (picked: AdsSearchRow[]) => { const make = picked.filter((r) => !heldFor('make', r)), raise = picked.filter((r) => !heldFor('raise', r)), follow = picked.filter((r) => !heldFor('follow', r)), oneMarket = new Set(follow.map((r) => r.market)).size === 1; return <>
    <Button size="sm" variant="primary" heldReason={held ?? (!make.length ? 'Nexus may not write there' : make.length > MOST_MAKE ? `At most ${MOST_MAKE} at once` : null)} onClick={() => setWin({ act: 'make', rows: make })}><KeyRound size={13} aria-hidden /> Make {plural(make.length, 'keyword')}…</Button>
    <Button size="sm" heldReason={held ?? (raise.length ? null : 'None of them is a keyword of yours')} onClick={() => setWin({ act: 'raise', rows: raise.slice(0, RAISE_MOST) })}>Raise bids of {raise.length}…</Button>
    <Button size="sm" heldReason={held ?? (!follow.length ? 'You follow them already' : oneMarket ? null : 'Pick searches of one market: a list belongs to one')} onClick={() => setWin({ act: 'follow', rows: follow })}>Follow the place…</Button>
    <Button size="sm" heldReason={held ?? (a.awayUnread ? 'What you put away could not be read' : null)} onClick={() => void t.putAway(picked, view !== 'away')}>{view === 'away' ? 'Back in the list' : 'Not for me'}</Button></> }
  return (
    <>
      {read.error && <NotRead what="The newest numbers" onRetry={() => read.again()}>These are the ones from before. {read.error}</NotRead>}
      {waits.length > 0 && <Banner tone="info" title={`${listOf(waits)}: no report for this week`}>{waits.length === 1 ? 'It is' : 'They are'} not in the numbers below. Choose another week above to see {waits.length === 1 ? 'it' : 'them'}.</Banner>}
      {thin && thin !== 'no report' && <Banner tone="warning" title={thin === 'too little' ? 'Amazon sent too little for this week' : 'This week was read in a wrong way'}>{thin === 'too little' ? 'The numbers below come from fewer searches than usual. Do not compare them with other weeks.' : 'The market is right, your own part is missing. That is not a zero.'}</Banner>}
      <Card title="Where you lose buyers" sub={`All ${searches(inWeek)} of ${listOf(names)} together, week ${weekWords(a.week)}.`} right={<span className="ads-row tight ads-small ads-sub"><span>At least this much</span><InfoTip tip="Amazon counts only a part of your advertised products here. Your real part can only be higher. Amazon sends a week about 10 days after it ends." /></span>}>
        {now ? <Steps steps={now} trend={trend} byPlace={one?.byPlace} /> : <p className="ads-sub">Amazon sent nothing for this week.</p>}
        {many && <Table label="By market" columns={['Market', 'Seen', 'Clicked', 'In the cart', 'Bought', 'You lose most']} widths={['20%', '16%', '16%', '16%', '14%', '18%']} align={[undefined, 'right', 'right', 'right', 'right', undefined]} rows={markets.map((m) => { const p = (m.weeks.at(-1)?.steps ?? []).map(partOf), none = !p.length; return { id: m.market, ...(none ? { tone: 'muted' as const } : {}), cells: [<b key="b">{marketName(m.market)}</b>, ...STEP_NAMES.map((s, i) => <span key={s} className="ads-num">{partWords(p[i])}</span>), none ? 'No report' : losesMost(p) ?? 'Nowhere'] } })} />}
        <p className="ads-small ads-sub">Amazon counts {count(counted)} of your {plural(advertised, 'advertised product')} here, so your real part can only be higher. {one?.lowPlaceCounts ? `A view at the top is worth ${(1 / one.lowPlaceCounts).toFixed(1)} times a view lower on the page (your own clicks, 90 days). ` : ''}Amazon sends a week about 10 days after it ends. To watch these searches and set their bids: <AdsLink className="ads-link" href={`${rankHref(markets[0]!.market)}&view=market`}>Rank & share, the same list</AdsLink>.</p>
        <Disclosure summary="Week by week, and how much Amazon sent" open={q.get('weeks') === '1' || undefined}><Table label="Week by week" columns={['Week', ...STEP_NAMES, 'Searches Amazon sent']} widths={['22%', '14%', '14%', '14%', '14%', '22%']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={[...lines].reverse().map((w) => ({ id: w.week, ...(w.out ? { tone: 'muted' as const } : {}), cells: [<b key="b">{weekWords(w.week)}</b>, ...w.parts.map((p, i) => (w.out && p === null ? <span key={i} className="ads-muted">Left out</span> : <span key={i} className="ads-num">{partWords(p)}</span>)), w.out ? <span key="n" className="ads-row tight">{count(w.searches)} <Tag tone="warning">{w.out}</Tag></span> : count(w.searches)] }))} /></Disclosure>
      </Card>
      {!openId && !win && <NewsLine<AdsSearchRow, Kind> t={t} />}
      {a.awayUnread && <Banner tone="warning" title="What you put away could not be read">So nothing is hidden: searches you said “Not for me” to stand here too.</Banner>}
      <ListCard<AdsSearchRow> key={view} noun="searches" one="search" rows={shown} total={n[view]} cols={cols} kind="two-line" remember="analytics-market" searchWords="Search a word" searchIn={(r) => `${r.word} ${productName(r)}`} views={views} view={view} onView={(v) => put({ view: v === 'all' ? null : v })} filters={filters} more={more} onClear={() => setC(ANY)}
        bulk={bulk} rowMenu={menu} rowMenuName={(r) => `More for ${r.word}`} onOpen={(r) => put({ open: r.id }, true)} order={order} cardSub={(r) => (many ? `${marketName(r.market)} · ${nameOf(hands.current, r)}` : nameOf(hands.current, r))} card={{ steps: { role: 'hidden' } }}
        nothing={<EmptyState icon={<PackageSearch size={28} aria-hidden />} title={view === 'do' || view === 'room' ? 'Nothing to do here' : 'No search fits'} description={view === 'do' || view === 'room' ? 'Nexus found no search where a press would help. Look at the view “All”.' : 'Take a filter away, or choose another market above.'} />} />
      {openId && <SearchWindow r={open} reading={read.waiting} onRetry={() => read.again()} week={a.week} currency={open ? currencyOf(open.market) : 'EUR'} productOf={productOf} t={t} stamp={t.news} nav={open ? { ids: order.current(), current: open.id, onGo: (id) => put({ open: id }), noun: 'search' } : undefined} icon={(r) => { const I = ICON[r.act]; return <I size={16} /> }} heldFor={heldFor} onAct={onAct} onClose={() => put({ open: null })} />}
      {win?.act === 'make' && <MakeKeywords rows={win.rows} productOf={productOf} families={families} currency={currencyOf} middle={middle} t={t} held={held} onClose={close()} />}
      {win?.act === 'raise' && <RaiseBids rows={win.rows} week={a.week} currency={currencyOf} t={t} held={held} onClose={close()} />}
      {win?.act === 'follow' && <FollowPlace rows={win.rows} productOf={productOf} t={t} held={held} onClose={close()} />}
    </>
  )
}
