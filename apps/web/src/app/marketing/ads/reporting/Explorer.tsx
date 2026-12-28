'use client'

/** Reporting › Explorer: every euro by product, portfolio, market or channel, down to what is inside one campaign. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { FolderSearch } from 'lucide-react'
import { ADS_MANAGER_STATUSES, type AdsManagerAdLine, type AdsManagerAnswer, type AdsManagerKeywordLine, type AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { EmptyState, Thumbnail, type MenuItemDef } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, ExpandToggle, SegmentedControl } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../_shared/whole'
import { AdsLink, ChannelMark, type Where } from '../_frame'
import { ShareBar } from '../_insight/parts'
import { ListCard } from '../_parts/ListCard'
import { NotRead } from '../_parts/states'
import type { AddressChange } from '../_today/useAddress'
import { count, money, percent } from '../campaigns/_manager/format'
import { getJson, useRead } from '../campaigns/_manager/read'
import type { Days } from './address'
import { acosOf, foundOf, insideOf, KEY_MANY, KEY_NAME, keyOf, KEYS, leavesOf, productsOf, sumOf, treeOf, type Held, type Inside, type Node, type Sum } from './tree'
import type { useCampaigns } from './useCampaigns'

const ADS = '/marketing/ads', SIZE = 200, NO_PRODUCTS = productsOf([]), NOTHING: ReadonlyMap<string, Held> = new Map()
export const KIND_OPTIONS = [{ value: 'sp', label: 'Product ads' }, { value: 'sb', label: 'Brand ads' }, { value: 'sd', label: 'Display ads' }, { value: 'ebay', label: 'eBay ads' }, { value: 'other', label: 'Google, Meta and others' }]
const kindOf = (k: string): string => (k.startsWith('sp') ? 'sp' : k === 'sb' || k === 'sd' ? k : k.startsWith('ebay') ? 'ebay' : 'other')
const amounts = (s: Sum, k: 'spend' | 'sales'): string => (s.money.length ? s.money.map((m) => money(m[k], m.currency, true)).join(' + ') : '–')
const hrefOf = (r: Node): string | null => (!r.campaign ? null : r.campaign.channel === 'EBAY' ? `${ADS}/ebay/campaigns/${encodeURIComponent(r.campaign.id)}` : `${ADS}/campaigns/${encodeURIComponent(r.campaign.id)}`)

/** What stands in the open campaigns; each is read once for its days, and again when a person asks for it. */
function useInside(open: readonly { key: string; id: string }[], what: Inside, query: Record<string, string>, days: Days) {
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map()), scope = `${what}|${days.from}|${days.to}|${new URLSearchParams(query)}`, at = useRef({ scope, asked: new Set<string>() })
  if (at.current.scope !== scope) at.current = { scope, asked: new Set() }
  const read = useCallback(async (c: { key: string; id: string }) => {
    const mine = at.current, put = (x: Held) => { if (at.current === mine) setHeld((h) => new Map(h).set(`${scope}#${c.key}`, x)) }
    mine.asked.add(c.key); put({ state: 'reading' })
    try {
      const a = await getJson<AdsManagerAnswer<AdsManagerAdLine | AdsManagerKeywordLine>>(`/advertising/manager/lines?${new URLSearchParams({ ...query, level: what === 'products' ? 'ads' : 'keywords', campaign: c.id, from: days.from, to: days.to, status: ADS_MANAGER_STATUSES.join(','), sort: 'spend', dir: 'desc', size: String(SIZE) })}`)
      put({ state: 'read', leaves: leavesOf(a.lines), more: Math.max(0, a.page.lines - a.lines.length) })
    } catch (e) { put({ state: 'failed', words: e instanceof Error ? e.message : String(e) }) }
  }, [scope]) // eslint-disable-line react-hooks/exhaustive-deps
  const ids = open.map((c) => c.key).join('|')
  useEffect(() => { for (const c of open) if (!at.current.asked.has(c.key)) void read(c) }, [ids, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => new Map([...held].flatMap(([k, v]) => (k.startsWith(`${scope}#`) ? [[k.slice(scope.length + 1), v] as const] : []))), [held, scope])
}

type Cell = { data: Node }
const cell = 'nds-ag-cell', line = (r: Node | undefined) => r && r.kind !== 'say' ? r : null, first = (r: Node | undefined, k: 'spend' | 'sales' | 'earned') => line(r)?.sum.money[0]?.[k] ?? null
/** No money came with this line: this person may not see it. So no line says "By channel" either: inside of it there is nothing more to see. */
const hid = (r: Node): boolean => !r.sum.money.length, Hidden = <span className="ads-muted" title={NEEDS_MONEY}>–</span>
const colsOf = (h: { current: { flip: (r: Node) => void } }, hides: boolean): ColDef<Node>[] => [
  { colId: 'name', headerName: 'Name', flex: 1, minWidth: 330, sortable: false, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: r }: Cell) => { const href = hrefOf(r); return (
    <span className="ads-i-tree" data-level={r.level} style={{ '--level': r.level } as CSSProperties}>{r.open !== null ? <ExpandToggle expanded={r.open} label={r.open ? `Close ${r.name}` : `Open ${r.name}`} onClick={() => h.current.flip(r)} /> : <span className="sp" />}
      {r.img !== undefined ? <span className="pic"><Thumbnail src={r.img} alt="" /></span> : r.channel && r.kind !== 'say' ? <ChannelMark channel={r.channel} size={15} /> : null}
      {href ? <AdsLink className="ads-link nm" href={href}>{r.name}</AdsLink> : r.kind === 'say' ? <span className="ads-muted nm">{r.name}</span> : <span className="ads-two-line nm"><b className={r.kind === 'rest' ? 'ads-muted' : undefined}>{r.name}</b><em>{r.sub}</em></span>}</span>) } },
  { colId: 'share', headerName: 'Part of the money', width: 172, sortable: false, cellClass: cell, valueGetter: (p) => line(p.data)?.share, cellRenderer: ({ data: r }: Cell) => (r.kind === 'say' ? null : r.share === null && !r.sum.money.length ? <span className="ads-muted">–</span> : r.share === null ? <span className="ads-muted" title="It is paid in another currency">Another currency</span> : <ShareBar v={r.share} max={Math.max(30, r.level ? 30 : r.share)} text={percent(r.share)} />) },
  { colId: 'spend', headerName: 'Spend', width: 112, sortable: false, type: 'rightAligned', valueGetter: (p) => first(p.data, 'spend'), valueFormatter: (p) => (line(p.data) ? amounts(p.data!.sum, 'spend') : '') },
  { colId: 'sales', headerName: 'Sales from ads', width: 132, sortable: false, type: 'rightAligned', headerTooltip: 'Where two channels stand in one line, open it: each counts a sale in its own way', valueGetter: (p) => (p.data?.mixed ? null : first(p.data, 'sales')), cellRenderer: ({ data: r }: Cell) => (r.kind === 'say' ? null : hid(r) ? Hidden : r.mixed ? <span className="ads-muted" title="Every channel counts a sale in its own way. Open the row to see each one.">By channel</span> : amounts(r.sum, 'sales')) },
  { colId: 'acos', headerName: 'ACoS', width: 118, sortable: false, type: 'rightAligned', valueGetter: (p) => (line(p.data) && !p.data!.mixed ? acosOf(p.data!.sum) : null), cellRenderer: ({ data: r }: Cell) => { if (r.kind === 'say') return null; if (hid(r)) return Hidden; const a = acosOf(r.sum); return r.mixed ? <span className="ads-muted">By channel</span> : a !== null ? percent(a) : <span className="ads-muted">{r.sum.money.length > 1 ? 'By currency' : r.sum.money[0]?.spend ? 'No sale' : '–'}</span> } },
  { colId: 'orders', headerName: 'Orders', width: 92, sortable: false, type: 'rightAligned', valueGetter: (p) => line(p.data)?.sum.orders, valueFormatter: (p) => (p.value == null ? '' : count(Math.round(p.value as number))) },
  { colId: 'clicks', headerName: 'Clicks', width: 96, sortable: false, type: 'rightAligned', valueGetter: (p) => line(p.data)?.sum.clicks, valueFormatter: (p) => (p.value == null ? '' : count(Math.round(p.value as number))) },
  { colId: 'earned', headerName: 'Ads earned', width: 118, sortable: false, headerTooltip: 'Sales from ads, less product cost, fees and ads. Not said where a product cost is not known, or a campaign has several products.', type: 'rightAligned', valueGetter: (p) => (p.data?.mixed ? null : first(p.data, 'earned')), cellRenderer: ({ data: r }: Cell) => { if (r.kind === 'say') return null; const m = r.sum.money; if (m.length && r.mixed && m.every((x) => x.earned !== null)) return <span className="ads-muted">By channel</span>; if (!m.length || m.some((x) => x.earned === null)) return <span className="ads-muted" title={hides ? NEEDS_MARGINS : undefined}>{hides ? '–' : 'Not known'}</span>; return <b className={m[0]!.earned! < 0 ? 'ads-i-bad' : undefined}>{m.map((x) => money(Math.round(x.earned!), x.currency, true)).join(' + ')}</b> } },
  { colId: 'views', hide: true, headerName: 'Views', width: 110, sortable: false, type: 'rightAligned', valueGetter: (p) => line(p.data)?.sum.views, valueFormatter: (p) => (p.value == null ? '' : count(Math.round(p.value as number))) },
  { colId: 'ctr', hide: true, headerName: 'Clicks of views', width: 130, sortable: false, type: 'rightAligned', valueGetter: (p) => { const s = line(p.data)?.sum; return s?.views ? (s.clicks / s.views) * 100 : null }, valueFormatter: (p) => (p.value == null ? '' : percent(p.value as number, 2)) },
  { colId: 'cpc', hide: true, headerName: 'Price of a click', width: 130, sortable: false, type: 'rightAligned', valueGetter: (p) => { const s = line(p.data)?.sum; return s?.clicks && s.money.length === 1 ? s.money[0]!.spend / s.clicks : null }, valueFormatter: (p) => (p.value == null ? '' : money(Math.round(p.value as number), line(p.data)?.sum.money[0]?.currency)) },
]

export function Explorer({ q, put, where, query, days, campaigns }: { q: URLSearchParams; put: (change: AddressChange) => void; where: Where; query: Record<string, string>; days: Days; campaigns: ReturnType<typeof useCampaigns> }) {
  const router = useRouter(), by = keyOf(q.get('by')), what = insideOf(q.get('in')), [openBy, setOpen] = useState<Record<string, ReadonlySet<string>>>({}), [kinds, setKinds] = useState<string[]>([]), [text, setText] = useState(''), open = openBy[by] ?? new Set<string>()
  const own = useRead<AdsManagerAnswer<AdsManagerProductLine>>(campaigns.data ? `/advertising/manager/lines?${new URLSearchParams({ ...query, level: 'products', from: days.from, to: days.to, sort: 'spend', dir: 'desc', size: String(SIZE) })}` : null), products = useMemo(() => (own.data ? productsOf(own.data.lines) : NO_PRODUCTS), [own.data])
  const all = campaigns.data?.lines ?? null, word = text.trim().toLowerCase(), some = useMemo(() => all?.filter((l) => (!kinds.length || kinds.includes(kindOf(l.kind))) && ((l.numbers.spendCents ?? 0) > 0 || (l.numbers.salesCents ?? 0) > 0 || (l.numbers.clicks ?? 0) > 0)) ?? null, [all, kinds])
  const currency = useMemo(() => sumOf(some ?? []).money[0]?.currency ?? 'EUR', [some]), found = useMemo(() => (some && word ? foundOf(some, word) : null), [some, word])
  // First the tree without what is inside the campaigns: the open ones of it are read.
  const draw = useCallback((inside: ReadonlyMap<string, Held>) => (!some ? null : treeOf({ lines: found ?? some, by: found ? null : by, open, inside, products, all: currency, whole: some })), [some, found, by, open, products, currency])
  const asked = useMemo(() => draw(NOTHING)?.flatMap((r) => (r.campaign && r.open ? [{ key: r.campaign.key, id: r.campaign.id }] : [])) ?? [], [draw]), inside = useInside(asked, what, query, days), rows = useMemo(() => draw(inside), [draw, inside])
  const flip = (r: Node) => { const next = new Set(open); if (next.has(r.id)) next.delete(r.id); else next.add(r.id); setOpen({ ...openBy, [by]: next }) }, hands = useRef({ flip }); hands.current = { flip }
  const cols = useMemo(() => colsOf(hands, products.hides), [products.hides]), top = rows?.filter((r) => !r.level).length ?? 0
  const filters: FilterDimension[] = [{ key: 'kind', label: 'Kind of ad', kind: 'multiselect', value: kinds, onChange: setKinds, options: KIND_OPTIONS.map((o) => ({ ...o, count: all?.filter((l) => kindOf(l.kind) === o.value).length ?? 0 })).filter((o) => o.count > 0) }]
  const seen = (f: Record<string, string>) => `${ADS}/campaigns?${new URLSearchParams({ level: 'campaigns', from: days.from, to: days.to, ...f })}`
  const menu = (r: Node): MenuItemDef[] => {
    const href = hrefOf(r)
    if (href) return [{ id: 'o', label: 'Open the campaign', onSelect: () => router.push(href) }, { id: 'h', label: 'What was changed in it', onSelect: () => router.push(`${ADS}/changelog?campaign=${encodeURIComponent(r.campaign!.id)}`) }]
    return r.filter ? [{ id: 'm', label: 'Open in the Ad Manager', onSelect: () => router.push(seen(r.filter!)) }, ...(r.product ? [{ id: 'g', label: 'Give it a goal…', onSelect: () => router.push(`${ADS}/ai-advertising/new-goal?product=${encodeURIComponent(r.product!)}`) }] : [])] : []
  }
  if (campaigns.error && !all) return <NotRead what="Your campaigns" onRetry={campaigns.again}>{campaigns.error}</NotRead>
  return (
    <>
      {campaigns.error && <NotRead what="The newest numbers" onRetry={campaigns.again}>These are the ones from before. {campaigns.error}</NotRead>}
      <ListCard<Node> key={by} noun={word ? 'campaigns' : 'lines'} rows={rows} total={word ? some?.length ?? 0 : rows?.length ?? 0} cols={cols} kind="two-line" pager={false} remember="reporting-explorer" searchWords="Campaign or product" searchIn={() => word} q={text} onQ={setText} filters={filters} onClear={() => setKinds([])}
        actions={<div className="ads-row tight"><span className="ads-sub">In a campaign</span><SegmentedControl size="sm" ariaLabel="In a campaign show" value={what} onChange={(v) => put({ in: v === 'products' ? null : v })} options={[{ value: 'products', label: 'Products' }, { value: 'keywords', label: 'Keywords' }]} /><span className="ads-sub">Start with</span><SegmentedControl size="sm" ariaLabel="Start with" value={by} onChange={(v) => put({ by: v === 'product' ? null : v })} options={KEYS.map((k) => ({ value: k, label: KEY_NAME[k] }))} /></div>}
        rowMenu={menu} rowMenuName={(r) => `More for ${r.name}`} cardSub={(r) => (r.kind === 'campaign' ? r.sub || 'Campaign' : [r.kind === 'say' ? null : r.kind !== 'group' ? 'In it' : r.level ? 'Part' : null, r.sub].filter(Boolean).join(' · '))} card={{ share: { role: 'hidden' }, clicks: { role: 'hidden' } }} cardOpens={false} onOpen={(r) => { if (r.open !== null) flip(r) }}
        nothing={<EmptyState icon={<FolderSearch size={28} aria-hidden />} title={word || kinds.length ? 'No campaign fits' : 'No ads cost money in these days'} description={word || kinds.length ? 'Take the words or the filter away to see the others.' : `${where.words}: choose other days or other places.`} action={(word || kinds.length) ? <Button size="sm" onClick={() => { setText(''); setKinds([]) }}>Show all</Button> : undefined} />}
        foot={<p className="ads-small ads-sub ads-listfoot">{word ? '' : `${count(top)} ${top === 1 ? KEY_NAME[by].toLowerCase() : KEY_MANY[by]}${rows?.some((r) => r.sum.money.length) === false ? '' : ', the most money first'}. `}Every line adds up to the line above it. What a shop does not tell has its own grey line.{campaigns.data?.more ? ` ${count(campaigns.data.more)} campaigns with less money are not in it.` : ''}{sumOf(some ?? []).money.length > 1 ? ` The parts are of the money in ${currency}.` : ''}</p>} />
    </>
  )
}
