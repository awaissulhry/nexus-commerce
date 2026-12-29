'use client'

/**
 * eBay › Listings: every listing that is for sale, under its product and market, with and without an ad. Match it with a
 * product, give it its cost, promote it, change its rate, take it out, or see which listing of a product sells best.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Info, Rows3 } from 'lucide-react'
import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import { EmptyState, type MenuItemDef } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { NEEDS_MARGINS, NEEDS_MONEY, whole as sumOfAll } from '../../_shared/whole'
import { limitsFrom, losesWords } from '../../_shared/leaves'
import { thumb, type Col } from './columns'
import { attrs, button, domCell, h, icon, link, losesCell, muted, nameWords, reactCell, tag, twoLines, type Draw } from './dom'
import { LISTING_FILTERS, NO_RATE, askListings, generalRate, listingGroups, ratesOf, type EbayListing, type ListingGroup, type WireListings } from './ebayListings'
import { DASH, count, money, percent } from './format'
import { ManagerList } from './ManagerList'
import { NotRead, Reading } from './parts'
import { RowMenu, type MenuAt } from './RowMenu'
import { useRead } from './read'
import type { Row } from './rows'
import type { Outcome } from './send'
import { stamp } from './stamps'
import type { Days } from './view'
import { CostWindow, MatchWindow, PromoteWindow, RateWindow, TakeOutWindow, WinsWindow } from './windows/EbayWindows'

type Win = { kind: 'match' | 'cost'; l: EbayListing } | { kind: 'promote' | 'rate' | 'out'; list: EbayListing[] } | { kind: 'wins'; g: ListingGroup } | { kind: 'paste' }
interface AdsPage { lines: AdsManagerAdLine[]; page: { pages: number } }
/** Listings of one product before "5 more". */
const NEAR = 3
/** Groups on one page. */
const SIZE = 25
const SORTS: Record<'spend' | 'sales' | 'orders' | 'clicks' | 'views', (l: EbayListing) => number> = { spend: (l) => l.feesCents ?? 0, sales: (l) => l.salesCents ?? 0, orders: (l) => l.orders, clicks: (l) => l.clicks, views: (l) => l.views }

/** `start`: the filters it opens with (a tile of another page that counted these listings). */
export function EbayListings({ q, onWords, markets, days, phone, testMode, tools, lead, start, onCount, onChanged }: { q: string; /** How many listings are for sale in the chosen markets, whatever the filters leave: null while they are read. */ onCount?: (n: number | null) => void; /** The switch of the views of the page it stands on. */ lead?: ReactNode; start?: Record<string, string[]>; onWords: (q: string) => void; markets: ReadonlySet<string> | null; days: Days; phone: boolean; testMode: boolean; tools: ReactNode; onChanged: (o: readonly Outcome[]) => void }) {
  const router = useRouter(), inBusiness = useWorkspaceHref()
  const read = useRead<WireListings>(`/ebay-ads/products?${new URLSearchParams({ startDate: days.from, endDate: days.to, marketplace: 'all' })}`)
  // The rates stand with the ads: two pages of 200, then a rate is a dash with its reason.
  const adsPath = (page: number) => `/advertising/manager/lines?${new URLSearchParams({ level: 'ads', channels: 'ebay', kind: 'ebay_general', size: '200', page: String(page), from: days.from, to: days.to })}`
  const ads = useRead<AdsPage>(adsPath(1)), ads2 = useRead<AdsPage>((ads.data?.page.pages ?? 1) > 1 ? adsPath(2) : null)
  const groups = useMemo(() => (read.data ? listingGroups(read.data, ratesOf([...(ads.data?.lines ?? []), ...(ads2.data?.lines ?? [])])) : null), [read.data, ads.data, ads2.data])

  const here = useMemo(() => (groups ? askListings(groups, { q: '', picks: {}, ranges: {}, markets }).reduce((n, g) => n + g.listings.length, 0) : null), [groups, markets])
  useEffect(() => { onCount?.(here) }, [here, onCount])

  const [picks, setPicks] = useState<Record<string, string[]>>(start ?? {}), [ranges, setRanges] = useState<Record<string, string>>({}), [page, setPage] = useState(1), [size, setSize] = useState(SIZE), [sort, setSort] = useState<{ sort: 'spend' | 'sales' | 'orders' | 'clicks' | 'views' | 'name'; dir: 'asc' | 'desc' }>({ sort: 'spend', dir: 'desc' })
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set()), [wide, setWide] = useState<ReadonlySet<string>>(new Set()), [picked, setPicked] = useState<Row[]>([]), [win, setWin] = useState<Win | null>(null), [menu, setMenu] = useState<MenuAt<Row> | null>(null)
  useEffect(() => { setPage(1); setPicked([]) }, [q, picks, ranges, markets, size])
  const fits = useMemo(() => {
    const list = groups ? askListings(groups, { q, picks, ranges, markets }) : [], by = sort.sort === 'name' ? null : SORTS[sort.sort], up = sort.dir === 'asc' ? 1 : -1
    const of = (g: ListingGroup) => g.listings.reduce((a, l) => a + (by?.(l) ?? 0), 0)
    return [...list].sort((a, b) => up * (by ? of(a) - of(b) : a.name.localeCompare(b.name)))
  }, [groups, q, picks, ranges, markets, sort])
  const all = fits.flatMap((g) => g.listings), shown = fits.slice((page - 1) * size, page * size)
  const rows = useMemo((): Row[] => shown.flatMap((g): Row[] => {
    const one = (l: EbayListing): Row => ({ kind: 'listing', key: l.key, name: l.title, listing: l, group: g })
    if (g.listings.length === 1 || phone) return g.listings.map(one)
    return [{ kind: 'listing-group', key: g.key, name: g.name, group: g }, ...(shut.has(g.key) ? [] : wide.has(g.key) || g.listings.length <= NEAR + 1 ? g.listings.map(one) : [...g.listings.slice(0, NEAR).map(one), { kind: 'listing-more' as const, key: `${g.key}:more`, name: `${g.listings.length - NEAR} more listings of ${g.name}`, group: g }])]
  }), [shown, shut, wide, phone]) // eslint-disable-line react-hooks/exhaustive-deps

  const cols = useColumns(shut, phone, sort, all.some((l) => !l.matched)), idle = all.filter((l) => !l.runs.length).length
  const sum = (of: (l: EbayListing) => number) => all.reduce((a, l) => a + of(l), 0), sums = { fees: sumOfAll(all, (l) => l.feesCents), sales: sumOfAll(all, (l) => l.salesCents), orders: sum((l) => l.orders), clicks: sum((l) => l.clicks), views: sum((l) => l.views) }
  const cur = all[0]?.currency ?? 'EUR', one = new Set(all.map((l) => l.currency)).size <= 1
  const totals: Row[] = all.length && one ? [{ kind: 'total', key: 'total', name: all.length === 1 ? 'The one listing shown' : `All ${count(all.length)} listings shown`, channel: 'EBAY', currency: cur, lines: all.length, numbers: { spendCents: sums.fees, salesCents: sums.sales, acos: sums.sales && sums.fees != null ? (sums.fees / sums.sales) * 100 : null, roas: null, orders: sums.orders, clicks: sums.clicks, views: sums.views, cpcCents: null, ctr: null, cvr: null, cpaCents: null, aovCents: null }, total: { channel: 'EBAY', currency: cur, lines: all.length, numbers: {} as never } }] : []

  const again = (o: readonly Outcome[]) => { read.again(); ads.again(); setPicked([]); onChanged(o) }
  const dims: FilterDimension[] = Object.entries(LISTING_FILTERS).map(([key, f]) => ({ key, label: f.label, kind: 'multiselect', value: picks[key] ?? [], options: f.options.map(([value, label]) => ({ value, label })), onChange: (v) => setPicks((p) => ({ ...p, [key]: v })) }))
  const more: FilterDimension[] = ([['rate', 'Rate', '%'], ['spend', 'Ad fees', '€'], ['sales', 'Sales', '€'], ['orders', 'Orders', ''], ['price', 'Price', '€'], ['views', 'Views', ''], ['clicks', 'Clicks', '']] as Array<[string, string, '€' | '%' | '']>).map(([key, label, unit]) => { const [min = '', max = ''] = (ranges[key] ?? '').split('..'); return { key, label, kind: 'range', unit, min, max, onChange: (a, b) => setRanges((r) => { const next = { ...r }, n = (s: string) => s.trim().replace(',', '.'); if (n(a) || n(b)) next[key] = `${n(a)}..${n(b)}`; else delete next[key]; return next }) } })
  const on = Object.values(picks).filter((x) => x.length).length + Object.keys(ranges).length, chosen = picked.flatMap((r) => (r.kind === 'listing' ? [r.listing] : []))
  const items = (row: Row): MenuItemDef[] => {
    if (row.kind === 'listing-group') return [{ id: 'w', label: 'Which one wins?', onSelect: () => setWin({ kind: 'wins', g: whole(row.group) }) }, { id: 'p', label: 'Promote its other listings…', onSelect: () => setWin({ kind: 'promote', list: row.group.listings.filter((l) => !l.runs.length) }), disabled: row.group.listings.every((l) => l.runs.length) }, ...(row.group.listings[0]!.productId ? [{ id: 'o', label: 'Open the product in Commerce', href: inBusiness(`/products/${row.group.listings[0]!.productId}/edit`), target: '_blank' as const }] : [])]
    if (row.kind !== 'listing') return []
    const l = row.listing, general = l.runs.some((r) => r.general)
    return [
      { id: 'p', label: 'Promote…', onSelect: () => setWin({ kind: 'promote', list: [l] }) }, ...(generalRate(l) != null ? [{ id: 'r', label: 'Change the rate…', onSelect: () => setWin({ kind: 'rate', list: [l] }) }] : []), ...(general ? [{ id: 't', label: 'Take out of the ads…', onSelect: () => setWin({ kind: 'out', list: [l] }) }] : []),
      ...(row.group.listings.length > 1 ? [{ id: 'w', label: 'Compare with its sisters…', onSelect: () => setWin({ kind: 'wins', g: whole(row.group) }) }] : []), { id: 'm', label: 'Match with a product…', onSelect: () => setWin({ kind: 'match', l }) }, { id: 'c', label: l.hasCost ? 'Change the cost…' : 'Add its cost…', onSelect: () => setWin({ kind: 'cost', l }), ...(l.matched ? {} : { disabled: true, description: 'Match it with a product first' }) },
      { id: 's', separator: true } as MenuItemDef, ...(l.productId ? [{ id: 'o', label: 'Open the product in Commerce', href: inBusiness(`/products/${l.productId}/edit`), target: '_blank' as const }] : []), { id: 'e', label: 'See it at eBay', href: `https://www.ebay.com/itm/${l.itemId}`, target: '_blank' as const },
    ]
  }
  /** The product with all its listings, not only the ones a filter left. */
  const whole = (g: ListingGroup) => groups?.find((x) => x.key === g.key) ?? g
  const onAct = (what: string, row: Row, el: HTMLElement) => {
    if (what === 'menu') { setMenu({ row, at: el.getBoundingClientRect(), el }); return }
    if (row.kind === 'listing-group') { if (what === 'shut') setShut((s) => { const n = new Set(s); if (!n.delete(row.key)) n.add(row.key); return n }); else setWin({ kind: 'wins', g: whole(row.group) }); return }
    if (row.kind === 'listing-more') { setWide((s) => new Set(s).add(row.group.key)); return }
    if (row.kind !== 'listing') return
    const l = row.listing
    if (what === 'match' || what === 'cost') setWin({ kind: what, l }); else if (what === 'promote') setWin({ kind: 'promote', list: [l] }); else if (what === 'rate') setWin({ kind: 'rate', list: [l] })
  }
  const act = (words: string, run: () => void, primary = false, why: string | null = null) => <Button size="sm" variant={primary ? 'primary' : undefined} heldReason={why} onClick={run}>{words}</Button>
  const close = () => setWin(null)
  if (read.error && !groups) return <NotRead what="The listings of eBay" why={read.error} again={() => read.again()} />
  if (!groups) return <Reading label="the listings of eBay" />
  return (
    <>
      <ManagerList noun={all.length === 1 ? 'listing' : 'listings'} total={all.length} rows={rows} totals={totals} cols={cols} phone={phone} widths={{}} onWidth={() => {}} search={{ words: 'Name or eBay number', value: q, onChange: onWords }}
        filters={{ chips: dims, more, on, onClear: () => { setPicks({}); setRanges({}); onWords('') } }} lead={lead} tools={<>{tools}<Button size="sm" variant="primary" onClick={() => setWin({ kind: 'paste' })}>Promote…</Button></>}
        sort={{ ...sort, onChange: (s, dir) => setSort({ sort: s as 'spend', dir }) }} page={{ number: page, pages: Math.max(1, Math.ceil(fits.length / size)), size, onPage: setPage, onSize: setSize }}
        picked={{ rows: picked, all: false, onChange: setPicked, bar: <><b className="am-picked">{chosen.length} picked</b>{act(`Promote ${chosen.length}…`, () => setWin({ kind: 'promote', list: chosen }), true)}{act(`Rate of ${chosen.length}…`, () => setWin({ kind: 'rate', list: chosen }))}{act('Cost…', () => setWin({ kind: 'cost', l: chosen[0]! }), false, chosen.length === 1 ? null : 'One cost at a time')}{act('Take out of the ads…', () => setWin({ kind: 'out', list: chosen }))}<Button size="sm" variant="link" onClick={() => setPicked([])}>Clear</Button></> }}
        onAct={onAct} onOpen={(r) => { if (r.kind === 'listing-group' || (r.kind === 'listing' && r.group.listings.length > 1)) setWin({ kind: 'wins', g: whole(r.group) }) }} waiting={read.waiting} redraw={{ keys: [], stamp: 0 }}
        state={!rows.length ? <EmptyState icon={<Rows3 size={22} />} title={on || q ? 'No listing fits these filters' : 'No listing is for sale here'} description={on || q ? `${count(groups.reduce((a, g) => a + g.listings.length, 0))} listings are here. Your filters hide them all.` : 'Nexus found no live eBay listing in the chosen markets.'} action={on || q ? <Button size="sm" onClick={() => { setPicks({}); setRanges({}); onWords('') }}>Clear the filters</Button> : undefined} /> : undefined} />
      <p className="am-help"><Info size={14} aria-hidden /><span>These are the listings of Nexus Commerce, with the names they have there. {idle > 0 && <>{count(idle)} more {idle === 1 ? 'is' : 'are'} for sale without an ad: <Button variant="link" inline onClick={() => setPicks((p) => ({ ...p, runs: ['no_ads'] }))}>show them</Button>. </>}What is left for you after cost, eBay fees and sending <b>is not known yet</b>: “Loses over” says how much of a sale the ads may take.</span></p>
      {menu && <RowMenu key={menu.row.key} at={menu.at} el={menu.el} name={menu.row.name} items={items(menu.row)} onNavigate={(href) => router.push(href)} onClose={() => setMenu(null)} />}
      {win?.kind === 'match' && <MatchWindow l={win.l} onClose={close} onDone={() => again([])} />}
      {win?.kind === 'cost' && <CostWindow l={win.l} onClose={close} onDone={() => again([])} />}
      {win?.kind === 'promote' && <PromoteWindow chosen={win.list} testMode={testMode} onClose={close} onChanged={again} />}
      {win?.kind === 'paste' && <PromoteWindow testMode={testMode} onClose={close} onChanged={again} />}
      {win?.kind === 'rate' && <RateWindow list={win.list} testMode={testMode} onClose={close} onChanged={again} />}
      {win?.kind === 'out' && <TakeOutWindow list={win.list} testMode={testMode} onClose={close} onChanged={again} />}
      {win?.kind === 'wins' && <WinsWindow g={win.g} testMode={testMode} onClose={close} onChanged={again} />}
    </>
  )
}

function useColumns(shut: ReadonlySet<string>, phone: boolean, sort: { sort: string; dir: 'asc' | 'desc' }, unmatched: boolean): Col[] {
  const closed = useRef(shut); closed.current = shut
  return useMemo(() => {
    type D = Draw<Row>
    const sumOf = (r: Row, f: (l: EbayListing) => number | null) => (r.kind === 'listing' ? f(r.listing) : r.kind === 'listing-group' ? sumOfAll(r.group.listings, f) : null), cur = (r: Row) => (r.kind === 'listing' ? r.listing.currency : r.kind === 'listing-group' ? r.group.listings[0]!.currency : r.kind === 'total' ? r.currency : 'EUR')
    const col = (id: string, head: string, width: number, value: (r: Row) => string | number | null, draw: D, o: { right?: boolean; sort?: string; hide?: boolean; flex?: boolean; hint?: string; pin?: 'right' } = {}): Col => ({
      colId: id, headerName: head, headerTooltip: o.hint, hide: o.hide, ...(o.flex ? { flex: 1, minWidth: width } : { width }), ...(o.pin ? { pinned: o.pin } : {}), valueGetter: (p) => (!p.data ? null : phone && id === 'name' ? p.data.name : value(p.data)), cellRenderer: phone ? reactCell(draw) : domCell(draw), ...(o.right ? { type: 'rightAligned', cellClass: 'nds-ag-cell am-r' } : { cellClass: 'nds-ag-cell' }),
      suppressHeaderMenuButton: true, sortable: !!o.sort, comparator: () => 0, sortingOrder: ['desc', 'asc'], sort: o.sort && o.sort === sort.sort ? sort.dir : null, context: { sort: o.sort, value, draw, right: o.right },
    })
    const n = (id: string, head: string, width: number, f: (l: EbayListing) => number | null, show: (v: number, c: string | null) => string, key: 'spendCents' | 'salesCents' | 'orders' | 'clicks' | 'views', o: { hide?: boolean } = {}) => col(id, head, width, (r) => (r.kind === 'total' ? r.numbers[key] ?? null : sumOf(r, f)), (r) => { const v = r.kind === 'total' ? r.numbers[key] : sumOf(r, f); return v == null ? (r.kind === 'listing-more' ? null : muted(DASH, NEEDS_MONEY)) : h(r.kind === 'listing' ? 'span' : 'b', 'am-num', show(v, cur(r))) }, { right: true, sort: id, ...o })
    const name: D = (r) => {
      if (r.kind === 'total') return h('b', '', r.name)
      if (r.kind === 'listing-group') { const g = r.group, open = !closed.current.has(g.key); return attrs(h('span', 'am-tree', attrs(button('am-x', 'shut', `${open ? 'Hide' : 'Show'} the listings of ${g.name}`, icon(open ? 'open' : 'shut')), { 'aria-expanded': String(open) }), h('span', 'am-prod', thumb(g.imageUrl), h('span', '', h('b', '', g.name), attrs(h('em', '', `${adsMarketName(g.market)} · ${g.listings.length} listings · ${g.stock == null ? 'stock not known' : `${g.stock || 'none'} in stock`}`), { title: 'They sell the same pieces from one stock' })))), { 'data-depth': '0' }) }
      if (r.kind === 'listing-more') return attrs(h('span', 'am-tree', button('am-link am-small', 'wide', undefined, r.name)), { 'data-depth': '1' })
      if (r.kind !== 'listing') return null
      const l = r.listing, many = r.group.listings.length > 1
      if (phone) return h('span', 'am-prod', thumb(l.imageUrl), h('span', '', nameWords(l.label === 'Listing' || !many ? r.group.name : l.label), h('em', '', `${adsMarketName(l.market)} · ${l.itemId}`)))
      const words = h('span', 'am-two', h('span', 'am-lv', nameWords(many ? l.label : r.group.name), many && r.group.best?.key === l.key ? tag('positive', 'Sells best') : many && l.main ? tag('neutral', 'Main') : null), attrs(h('em', '', `${many ? '' : `${adsMarketName(l.market)} · `}${l.itemId}${many && l.label === l.title ? '' : ` · ${l.title}`}`), { title: l.title }))
      return attrs(h('span', 'am-tree', many ? null : thumb(l.imageUrl), words), { 'data-depth': many ? '1' : '0' })
    }
    return [
      col('name', 'Product and its listings', 300, (r) => `${r.name}|${r.kind === 'listing-group' && closed.current.has(r.key) ? 1 : 0}`, name, { flex: true, sort: 'name' }),
      col('match', 'Product', 108, (r) => (r.kind === 'listing' ? (r.listing.matched ? 1 : 0) : null), (r) => (r.kind !== 'listing' ? null : r.listing.matched ? tag('positive', 'Matched') : small('Match…', 'match', `Match ${r.name}`)), { hide: !unmatched }),
      col('runs', 'Runs in', 180, (r) => (r.kind === 'listing' ? r.listing.runs.map((x) => x.name + x.hidden).join() : null), (r) => {
        if (r.kind === 'listing-group') return small('Which one wins?', 'wins', `Which listing of ${r.name} wins?`, true)
        if (r.kind !== 'listing') return null
        const runs = r.listing.runs; if (!runs.length) return small('Promote…', 'promote', `Promote ${r.name}`, true)
        const first = link(`/marketing/ads/ebay/campaigns/${runs[0]!.id}`, runs[0]!.name, 'am-name am-small'), more = runs.length > 1 ? attrs(h('span', 'am-small am-sub', `+${runs.length - 1}`), { title: runs.map((x) => x.name).join('\n') }) : null
        return h('span', 'am-lv', first, more, runs.some((x) => x.hidden) ? tag('warning', 'Hidden', 'eBay hides the ad: no stock') : null)
      }),
      col('rate', 'Rate', 84, (r) => (r.kind === 'listing' ? generalRate(r.listing) : r.kind === 'listing-group' ? r.group.listings.map(generalRate).join() : null), (r) => {
        if (r.kind === 'listing-group') { const xs = r.group.listings.map(generalRate).filter((x): x is number => x != null); return xs.length ? muted(Math.min(...xs) === Math.max(...xs) ? percent(xs[0], 1) : `${percent(Math.min(...xs), 1)} to ${percent(Math.max(...xs), 1)}`) : null }
        if (r.kind !== 'listing') return null
        const rate = generalRate(r.listing); if (rate == null) return muted(DASH, r.listing.runs.length ? 'It pays for clicks, or eBay sets the rate for the whole campaign' : 'No ad')
        const over = r.listing.losesOver != null && rate > r.listing.losesOver
        return button('am-edit', 'rate', `Rate of ${r.name}: ${percent(rate, 1)}. Change`, icon('pen', 'pen'), over ? twoLines(h('b', 'am-num am-over', percent(rate, 1)), 'loses money') : h('b', 'am-num', percent(rate, 1)))
      }, { right: true }),
      col('be', 'Loses over', 100, (r) => (r.kind === 'listing' ? `${r.listing.losesOver}${r.listing.hasCost}${r.listing.noRate ?? ''}` : null), (r) => { if (r.kind !== 'listing') return null; const l = r.listing; return !l.matched ? muted(DASH, 'Match the listing first') : l.losesOver === undefined ? muted(DASH, NEEDS_MARGINS) : l.losesOver == null && l.noRate ? muted('Not known', NO_RATE) : l.losesOver == null ? small(l.hasCost ? 'Not known' : 'Add cost…', 'cost', `Cost of ${r.name}`) : losesCell(limitsFrom(l.losesOver, l.losesOverTax)!, (words) => button('am-link am-num', 'cost', `${losesWords(limitsFrom(l.losesOver, l.losesOverTax)!)} Change its cost`, words)) }, { right: true, hint: 'The ads may take this part of a sale before it loses money. The first number is the one Nexus works with' }),
      col('price', 'Price', 80, (r) => (r.kind === 'listing' ? r.listing.priceCents : null), (r) => (r.kind === 'listing' ? h('span', 'am-num', money(r.listing.priceCents, r.listing.currency)) : null), { right: true }),
      col('stock', 'Stock', 78, (r) => (r.kind === 'listing' ? r.listing.stock : null), (r) => (r.kind !== 'listing' ? null : r.listing.stock == null ? muted(DASH) : r.listing.stock === 0 ? tag('warning', 'None') : h('span', 'am-num', count(r.listing.stock))), { right: true, hide: true }),
      n('views', 'Views', 82, (l) => l.views, (v) => count(v), 'views'), n('clicks', 'Clicks', 72, (l) => l.clicks, (v) => count(v), 'clicks'), n('orders', 'Orders', 74, (l) => l.orders, (v) => count(v), 'orders'), n('spend', 'Ad fees', 100, (l) => l.feesCents, (v, c) => money(v, c), 'spendCents'), n('sales', 'Sales', 88, (l) => l.salesCents, (v, c) => money(v, c, true), 'salesCents'),
      col('acos', 'ACoS', 78, (r) => (r.kind === 'listing' ? r.listing.acos : r.kind === 'total' ? r.numbers.acos ?? null : null), (r) => { const v = r.kind === 'listing' ? (r.listing.salesCents && r.listing.feesCents != null ? (r.listing.feesCents / r.listing.salesCents) * 100 : null) : r.kind === 'total' ? r.numbers.acos : undefined; return v === undefined ? null : v == null ? ((r.kind === 'listing' ? r.listing.salesCents : r.kind === 'total' ? r.numbers.salesCents : 0) == null ? muted(DASH, NEEDS_MONEY) : muted('No sale')) : h('span', 'am-num', percent(v)) }, { right: true, hide: true }),
      col('actions', '', 60, (r) => (r.kind === 'total' ? null : r.key), (r) => { if (r.kind === 'total' || r.kind === 'listing-more') return null; const el = stamp('more'); return attrs(el, { 'data-act': 'menu', 'aria-label': `More for ${r.name}`, 'aria-haspopup': 'menu' }) }, { pin: 'right' }),
    ]
  }, [phone, sort.sort, sort.dir, unmatched])
}
const small = (words: string, what: string, label: string, tonal = false) => { const el = stamp(tonal ? 'xs-tonal' : 'xs'); el.textContent = words; return attrs(el, { 'data-act': what, 'aria-label': label }) }
