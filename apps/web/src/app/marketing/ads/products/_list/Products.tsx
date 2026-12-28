'use client'

/** Products: what is the plan of each product, and is it working? One row is one product with all its sizes, over all chosen shops. */
import { useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Star } from 'lucide-react'
import type { AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { ADS_STAGES, type AdsProductFacts, type AdsProductStepKind } from '@nexus/shared/ads-products'
import { Banner, EmptyState, Thumbnail } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import type { ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { AdsLink, AdsPage, ChannelMark, useWhere } from '../../_frame'
import { Dates } from '../../_parts/Dates'
import { ListCard } from '../../_parts/ListCard'
import { headRoom } from '../../_parts/money/room'
import { categoryWords } from '../categoryWords'
import { NotRead, ReadingLines } from '../../_parts/states'
import { useAddress } from '../../_today/useAddress'
import { listOf, plural, sumWords } from '../../_today/values'
import { count, money, percent, ymd } from '../../campaigns/_manager/format'
import { CostWindow } from './CostWindow'
import { limitsOf, secondWords } from '../../_shared/leaves'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { costsSaid, hasAds, inTile, mainOf, namesOf, PRODUCTS, STAGE, stageOf, stepWords, sumBy, type ProductRow, type Tile } from './model'
import { SizeMini, StageTag, StockBar } from './parts'
import { useProducts } from './useProducts'

const VIEWS = [{ value: 'plan', label: 'Plan' }, { value: 'money', label: 'Money' }, { value: 'stock', label: 'Stock and sizes' }], CELL = 'nds-ag-cell', DAY = /^\d{4}-\d{2}-\d{2}$/
const ON: Readonly<Record<string, readonly string[]>> = { plan: ['name', 'stage', 'ads', 'profit', 'stock', 'sizes', 'next'], money: ['name', 'price', 'tax', 'fee', 'ship', 'back', 'cost', 'left', 'spend', 'profit'], stock: ['name', 'stock', 'pieces', 'atamz', 'old', 'sizes', 'stars', 'returns', 'next'] }
const STEP: Readonly<Record<AdsProductStepKind, string>> = { sold_out: 'Sold out, ads run', cost: 'Cost missing', ends_soon: 'Ends soon', sizes: 'Main sizes gone', stage: 'Ready for a new stage', old_stock: 'Old stock', no_ads: 'No ads' }
type Cell = { data: ProductRow }
const leavesOf = (p: AdsProductFacts['piece'] | undefined): string => { const l = limitsOf(p, 'AMAZON', p?.inForce); return l ? `${percent(l.first, 0)} for ads${l.second !== null ? ` · ${secondWords(l)}` : l.firstIs === 'without_tax' ? ', without the tax' : ', tax not known'}` : '' }
const none = <span className="ads-muted">–</span>, gone = (why: string) => <span className="ads-muted" title={why}>–</span>

export function Products() {
  const [q, put] = useAddress(), router = useRouter(), inBusiness = useWorkspaceHref(), where = useWhere(), from = q.get('from') ?? '', to = q.get('to') ?? '', days = useMemo(() => (DAY.test(from) && DAY.test(to) && from <= to ? { from, to } : null), [from, to]), read = useProducts(where, days), { rows, board } = read
  const view = VIEWS.some((v) => v.value === q.get('view')) ? q.get('view')! : 'plan', only = (['soon', 'sizes', 'stage', 'noads'] as const).find((t) => t === q.get('only')) ?? null, win = q.get('win'), mayCost = usePermission('pricing.costs.edit'), seesLeft = usePermission(FIELDS.financialsMarginsView), seesAds = usePermission(FIELDS.financialsAdspendView), heldCost = mayCost ? null : 'Needs the permission to change costs', [said, setSaid] = useState<string | null>(null)
  const cost = useRef<(id: string) => void>(() => {}); cost.current = (id) => put({ win: `cost-${id}` }, true)
  const open = (id: string) => router.push(`${PRODUCTS}/${encodeURIComponent(id)}`)

  // ── the filters ──
  const list = (k: string) => q.get(k)?.split(',').filter(Boolean) ?? [], fStage = list('st'), fNext = list('nx'), fCat = list('cat'), old = q.get('old') === '1', loses = q.get('lose') === '1'
  const losing = (r: ProductRow) => (r.line.profit ?? []).some((p) => (p.profitAfterAdsCents ?? 0) < 0), stages = (r: ProductRow) => { const s = [...new Set((r.facts?.stages ?? []).flatMap((x) => (x.stage ? [x.stage as string] : [])))]; return s.length ? s : [hasAds(r) ? 'none' : 'noads'] }
  const fits = (r: ProductRow, skip = '') => (skip === 'only' || !only || inTile(r, only)) && (skip === 'st' || !fStage.length || stages(r).some((s) => fStage.includes(s))) && (skip === 'nx' || !fNext.length || (r.facts?.steps ?? []).some((s) => fNext.includes(s.kind))) && (skip === 'cat' || !fCat.length || fCat.includes(r.facts?.category ?? '-')) && (!old || !!r.facts?.stock?.old) && (!loses || losing(r))
  const shown = rows?.filter((r) => fits(r)) ?? null, n = (skip: string, k: (r: ProductRow) => boolean) => (rows ?? []).filter((r) => fits(r, skip) && k(r)).length, cats = [...new Set((rows ?? []).map((r) => r.facts?.category ?? '-'))].sort()
  const filters: FilterDimension[] = [
    { key: 'st', label: 'Stage', kind: 'multiselect', value: fStage, onChange: (v) => put({ st: v.join(',') || null }), options: [...ADS_STAGES.map((s) => ({ value: s as string, label: STAGE[s].name })), { value: 'none', label: 'No stage yet' }, { value: 'noads', label: 'No ads yet' }].map((o) => ({ ...o, count: n('st', (r) => stages(r).includes(o.value)) })) },
    { key: 'nx', label: 'Next step', kind: 'multiselect', value: fNext, onChange: (v) => put({ nx: v.join(',') || null }), options: (Object.keys(STEP) as AdsProductStepKind[]).map((k) => ({ value: k, label: STEP[k], count: n('nx', (r) => (r.facts?.steps ?? []).some((s) => s.kind === k)) })) },
  ]
  const more: FilterDimension[] = [
    { key: 'cat', label: 'Category', kind: 'multiselect', value: fCat, onChange: (v) => put({ cat: v.join(',') || null }), options: cats.map((c) => ({ value: c, label: c === '-' ? 'None' : categoryWords(c), count: n('cat', (r) => (r.facts?.category ?? '-') === c) })), searchable: cats.length > 8 },
    { key: 'old', label: 'Old stock', kind: 'toggle', value: old, onChange: (v) => put({ old: v ? '1' : null }) }, { key: 'lose', label: 'Loses money', kind: 'toggle', value: loses, onChange: (v) => put({ lose: v ? '1' : null }) },
  ]
  const clear = () => put({ st: null, nx: null, cat: null, old: null, lose: null, only: null })

  // ── the table: the same columns in three orders ──
  const cols = useMemo((): ColDef<ProductRow>[] => {
    const p = (r: ProductRow) => r.facts?.piece, cur = (r: ProductRow) => p(r)?.currency ?? 'EUR', two = (a: React.ReactNode, b: React.ReactNode, right = false) => <span className={`ads-two-line${right ? ' ads-p-right' : ''}`}><b>{a}</b>{b && <em>{b}</em>}</span>
    const num = (colId: string, headerName: string, width: number, get: (r: ProductRow) => number | null | undefined, say: (v: number, r: ProductRow) => React.ReactNode, more: ColDef<ProductRow> = {}): ColDef<ProductRow> => ({ colId, headerName, width, type: 'rightAligned', valueGetter: (x) => (x.data ? get(x.data) ?? null : null), cellRenderer: ({ data: r }: Cell) => { const v = get(r); return v == null ? none : <span className="ads-num">{say(v, r)}</span> }, ...more })
    // Hidden is not the same as not known: Nexus knows it, and this person may not see it.
    const hidden = gone(NEEDS_MARGINS), less = (v: number, r: ProductRow) => `−${money(v, cur(r))}`, sums = (xs: ReadonlyArray<{ currency: string; cents?: number | null }>) => { const own = xs.flatMap((x) => (x.cents == null ? [] : [{ currency: x.currency, cents: x.cents }])); return own.length ? own.map((x) => money(x.cents, x.currency, true)).join(' + ') : null }
    const all: ColDef<ProductRow>[] = [
      { colId: 'name', headerName: 'Product', flex: 1, minWidth: 208, cellClass: 'nds-ag-cell nds-ag-cell-clip', valueGetter: (x) => x.data?.line.name, cellRenderer: ({ data: r }: Cell) => <span className="ads-p-prod"><span className="pic"><Thumbnail src={r.line.imageUrl} alt="" hoverPreview={false} /></span><span className="ads-two-line"><b title={r.line.name}>{r.line.name}</b><em>{r.line.sku}{r.line.variations ? ` · ${plural(r.line.variations, 'size')}` : ''}</em></span></span> },
      { colId: 'stage', headerName: 'Stage and goal', width: 150, cellClass: CELL, valueGetter: (x) => { const s = x.data && stageOf(x.data).stage; return s ? ADS_STAGES.indexOf(s) : 9 }, cellRenderer: ({ data: r }: Cell) => { const s = stageOf(r); return <span className="ads-two-line ads-p-stagecell"><StageTag stage={s.stage} words={s.words} small />{s.more && <em title={s.more}>{s.more}</em>}</span> } },
      { colId: 'ads', headerName: 'Sales from ads', headerTooltip: 'Each shop counts in its own way: Amazon the days after a click, eBay 30 days after any click. So there is no sum.', width: 168, cellClass: CELL, valueGetter: (x) => mainOf(x.data?.line.sales ?? [], x.data?.line.cost ?? [])?.salesCents ?? null, cellRenderer: ({ data: r }: Cell) => (r.line.sales.length ? <span className="ads-p-ads" data-grows>{r.line.sales.slice(0, 3).map((s) => <span key={`${s.channel}${s.currency}`}><ChannelMark channel={s.channel} size={14} /><b>{money(s.salesCents, s.currency, true)}</b>{s.spendCents !== undefined && <em>for {money(s.spendCents, s.currency, true)}</em>}</span>)}</span> : <span className="ads-muted">{hasAds(r) ? 'Not read' : 'No ads'}</span>) },
      num('profit', 'Profit after ads', 128, (r) => mainOf(r.line.profit ?? [], r.line.cost)?.profitAfterAdsCents, (_v, r) => <b>{sums((r.line.profit ?? []).map((x) => ({ currency: x.currency, cents: x.profitAfterAdsCents })))}</b>, { headerTooltip: 'Only of Amazon, and only when the cost of most of its sales is known' }),
      { colId: 'stock', headerName: 'Stock', width: 138, cellClass: CELL, valueGetter: (x) => x.data?.facts?.stock?.days ?? null, cellRenderer: ({ data: r }: Cell) => <StockBar s={r.facts?.stock ?? null} /> },
      { colId: 'sizes', headerName: 'Sizes', width: 170, cellClass: CELL, valueGetter: (x) => x.data?.facts?.servedPct ?? null, cellRenderer: ({ data: r }: Cell) => <SizeMini f={r.facts} /> },
      { colId: 'next', headerName: 'Next step', width: 222, cellClass: CELL, sortable: false, valueGetter: (x) => x.data?.facts?.steps.length ?? 0, cellRenderer: ({ data: r }: Cell) => {
        const own = r.facts?.steps ?? [], s = own[0] && stepWords(own[0], r.id)
        return !r.facts ? none : !s ? <span className="ads-lv ads-sub"><Check size={14} aria-hidden /> All fine</span> : <span className="ads-p-next"><span className="t"><b title={s.title}>{s.title}</b><em title={s.why}>{own.length > 1 ? `+${own.length - 1} more · ` : ''}{s.why}</em></span>{s.cost ? <Button size="xs" variant="tonal" aria-label={`${s.button}: ${s.title}, ${r.line.name}`} onClick={() => cost.current(r.id)}>{s.button}</Button> : <Button size="xs" variant="tonal" asChild><AdsLink href={s.href!} aria-label={`${s.button}: ${s.title}, ${r.line.name}`}>{s.button}</AdsLink></Button>}</span> } },
      num('price', 'Price', 84, (r) => p(r)?.priceCents, (v, r) => money(v, cur(r)), { headerTooltip: 'The middle price of its orders of 90 days, in the market it sells most in' }), num('tax', 'Tax', 84, (r) => p(r)?.taxCents, less), num('fee', 'Shop fee', 96, (r) => p(r)?.feeCents, less), num('ship', 'Shipping', 98, (r) => p(r)?.shippingCents, less),
      num('back', 'Returns', 98, (r) => p(r)?.returnsCents, less, { headerTooltip: 'What returns cost on each piece. “Not known” until Nexus reads it: it never says 0', cellRenderer: ({ data: r }: Cell) => { const v = p(r)?.returnsCents; return v != null ? <span className="ads-num">{less(v, r)}</span> : seesLeft ? <span className="ads-muted">Not known</span> : hidden } }),
      num('cost', 'Our cost', 104, (r) => p(r)?.costCents, less, { cellRenderer: ({ data: r }: Cell) => (r.facts?.costMissing ? <Button size="xs" variant="danger-outline" aria-label={`Fill in ${plural(r.facts.costMissing, 'cost')} of ${r.line.name}`} onClick={() => cost.current(r.id)}>Fill in {r.facts.costMissing}</Button> : p(r)?.costCents == null ? (seesLeft ? none : hidden) : <span className="ads-num">{less(p(r)!.costCents!, r)}</span>) }),
      num('left', 'Left before ads', 224, (r) => p(r)?.leftCents, (v, r) => two(money(v, cur(r)), leavesOf(p(r)), true), { headerTooltip: 'The money of one piece, with the tax taken off. Under it the part of a sale that is left for ads: first the number that the engines of Nexus use, then the other one' }),
      num('spend', 'Ads cost', 96, (r) => mainOf(r.line.cost ?? [], r.line.cost)?.spendCents, (_v, r) => sums((r.line.cost ?? []).map((x) => ({ currency: x.currency, cents: x.spendCents })))), num('shopall', 'All shop sales', 132, (r) => mainOf(r.line.shop, r.line.cost)?.grossRevenueCents, (_v, r) => sums(r.line.shop.map((x) => ({ currency: x.currency, cents: x.grossRevenueCents })))), num('tacos', 'Ads of all sales', 136, (r) => mainOf(r.line.shop, r.line.cost)?.tacos, (v) => percent(v, 1)),
      num('acos', 'ACoS, Amazon', 128, (r) => mainOf(r.line.sales.filter((s) => s.channel === 'AMAZON'), r.line.cost)?.acos, (v) => percent(v, 0)), num('pieces', 'Pieces', 84, (r) => r.facts?.stock?.units, (v) => count(v)), num('atamz', 'At Amazon', 104, (r) => r.facts?.stock?.atAmazon, (v) => count(v)), num('old', 'Old stock', 100, (r) => r.facts?.stock?.old, (v) => (v ? <Tag tone="warning">{count(v)}</Tag> : '0'), { headerTooltip: 'Over 180 days at Amazon' }),
      num('stars', 'Stars', 84, (r) => r.facts?.stars?.avg, (v, r) => <span className="ads-lv" title={plural(r.facts!.stars!.n, 'review')}><Star size={12} aria-hidden /> {v.toFixed(1)}</span>), num('returns', 'Came back', 108, (r) => r.facts?.returnsPct, (v) => percent(v, 1), { headerTooltip: 'Pieces that came back of 100 sold, in 12 months. A dash: not known' }), num('camps', 'Campaigns', 118, (r) => Object.values(r.line.campaigns).reduce((a, b) => a + b, 0), (v) => count(v)),
      { colId: 'cat', headerName: 'Category', width: 160, cellClass: CELL, valueGetter: (x) => categoryWords(x.data?.facts?.category ?? 'None') },
    ]
    const on = ON[view]!; return [...on.map((id) => ({ ...all.find((c) => c.colId === id)!, hide: false })), ...all.filter((c) => !on.includes(c.colId!)).map((c) => ({ ...c, hide: true }))].map((c) => headRoom({ ...c, suppressHeaderMenuButton: true }))
  }, [view, seesLeft])

  // ── the tiles ──
  const has = (t: Tile) => (rows ?? []).filter((r) => inTile(r, t)), ready = !!rows && !!board.data, tile = (t: Tile) => ({ active: only === t, onClick: () => put({ only: only === t ? null : t }) }), missing = (rows ?? []).filter((r) => (r.facts?.costMissing ?? 0) > 0), missingN = missing.reduce((s, r) => s + r.facts!.costMissing, 0), wait = (rows ?? []).reduce((s, r) => s + (r.facts?.steps.length ?? 0), 0)
  const num = (v: number) => (ready ? count(v) : board.error || read.error ? '–' : '…'), hint = (xs: readonly ProductRow[], nothing: string) => (!ready ? (board.error || read.error ? 'Could not be read' : 'Reading…') : xs.length ? namesOf(xs) : nothing), spent = shown && sumBy(shown, (l) => l.cost, (c) => ({ currency: c.currency, cents: c.spendCents })), earned = shown && sumBy(shown, (l: AdsManagerProductLine) => l.profit, (x) => ({ currency: x.currency, cents: x.profitAfterAdsCents })), lost = read.answer?.withoutProduct ?? []
  const costOf = win?.startsWith('cost') ? win.slice(5) || null : null
  return (
    <AdsPage where title="Products" subtitle="The plan of each product, and if it works." actions={<Dates value={days ? { start: new Date(`${days.from}T00:00:00`), end: new Date(`${days.to}T00:00:00`) } : { start: new Date(Date.now() - 30 * 86_400_000), end: new Date(Date.now() - 86_400_000) }} onChange={(d) => put({ from: ymd(d.start), to: ymd(d.end) })} />}>
      {said && <Banner tone="success" title={said} onDismiss={() => setSaid(null)} />}
      <Tiles minTileWidth={180} metrics={[
        { label: 'Runs out soon', value: num(has('soon').length), accent: 'var(--nds-danger)', hint: hint(has('soon'), 'All have stock for two weeks'), ...tile('soon') }, { label: 'Main sizes gone', value: num(has('sizes').length), accent: 'var(--nds-warning)', hint: hint(has('sizes'), 'Most buyers find their size'), ...tile('sizes') },
        { label: 'Ready for a new stage', value: num(has('stage').length), accent: 'var(--nds-primary)', hint: hint(has('stage'), 'No product now'), ...tile('stage') }, { label: 'Cost missing', value: num(missingN), accent: 'var(--nds-danger)', hint: !ready ? hint([], '') : missingN ? `In ${plural(missing.length, 'product')}. Fill them in here` : 'Every size has one', onClick: () => put({ win: 'cost' }, true) },
        { label: 'Without ads', value: num(has('noads').length), accent: 'var(--nds-text-3)', hint: hint(has('noads'), 'Every product has ads'), ...tile('noads') },
      ]} />
      {board.error && !board.data && <NotRead what="Stage, stock and next steps" onRetry={() => void board.again()}>The sales and the cost of the ads below are right. {board.error}</NotRead>}
      {(board.data?.unread.length ?? 0) > 0 && <NotRead what={listOf(board.data!.unread).replace(/^./, (c) => c.toUpperCase())} onRetry={() => void board.again()}>Where it is missing the list says “Not known”.</NotRead>}
      {read.error && !rows ? <NotRead what="Your products" onRetry={read.again}>{read.error}</NotRead> : !rows ? <ReadingLines rows={9} label="your products" /> : !rows.length ? <div className="ads-card"><EmptyState title="No products yet" description="Products come from Nexus Commerce. Add one there, and it stands here a minute later." action={<Button variant="primary" asChild><AdsLink href="/products">Open Commerce <ArrowRight size={14} aria-hidden /></AdsLink></Button>} /></div> : <>
        <ListCard<ProductRow> key={view} noun="products" rows={shown} total={rows.length} cols={cols} searchIn={(r) => `${r.line.name} ${r.line.sku}`} remember={`products-${view}`} kind="two-line" searchWords="Search a product, SKU" views={VIEWS} view={view} onView={(v) => put({ view: v === 'plan' ? null : v })} filters={filters} more={more} onClear={clear} onOpen={(r) => open(r.id)} hrefOf={(r) => `${PRODUCTS}/${encodeURIComponent(r.id)}`} cardSub={(r) => stageOf(r).words}
          rowMenu={(r) => [{ id: 'open', label: 'Open', onSelect: () => open(r.id) }, { id: 'cost', label: 'Fill in costs…', disabled: !r.facts?.costMissing, onSelect: () => cost.current(r.id) }, { id: 'camps', label: 'Its campaigns', onSelect: () => router.push(`/marketing/ads/campaigns?level=campaigns&product=${encodeURIComponent(r.id)}`) }, { id: 'commerce', label: 'Open in Commerce', onSelect: () => window.open(inBusiness(`/products/${encodeURIComponent(r.id)}`), '_blank', 'noopener') }]} rowMenuName={(r) => `More for ${r.line.name}`}
          nothing={<EmptyState title="No product fits" description={`Take a filter away to see all ${rows.length}.`} action={<Button onClick={clear}>Show all</Button>} />} />
        {view === 'money' && !(seesLeft && seesAds) && <p className="ads-sub">{[!seesAds && `${NEEDS_MONEY}: what the ads cost.`, !seesLeft && `${NEEDS_MARGINS}: the fees, our cost and what is left of a piece.`].filter(Boolean).join(' ')} A dash there is hidden from you, not zero.</p>}
        {view !== 'stock' && where.ready && !where.has('AMAZON') && where.has('EBAY') && <p className="ads-sub">Profit after ads is empty here: the fees of eBay are not in Nexus for each sale. What a sale leaves for ads stands on each product, under “Money”.</p>}
        <p className="ads-p-foot"><span><b>{plural(wait, 'next step')}</b> {wait === 1 ? 'waits' : 'wait'} for you.</span>{spent && <span>Ads cost of these products: <b>{sumWords(spent)}</b>{earned ? <>, profit after ads: <b>{earned.map((x) => money(x.cents, x.currency, true)).join(' + ')}</b></> : ''}.</span>}<span>Stage and stock are the same at all places. Sales from ads: each shop counts them in its own way.</span>{lost.length > 0 && lost.every((l) => l.spendCents !== undefined) && <span>{sumWords(lost.map((l) => ({ cents: l.spendCents!, currency: l.currency })))} were spent in campaigns whose product Nexus does not know.</span>}{read.cut > 0 && <span>{count(read.cut)} more products are not in this list: choose fewer places.</span>}</p>
      </>}
      {win?.startsWith('cost') && <CostWindow key={win} product={costOf} name={costOf ? rows?.find((r) => r.id === costOf)?.line.name : undefined} held={heldCost} onClose={() => put({ win: null })} onDone={(k, kept) => { put({ win: null }); setSaid(costsSaid(k, kept)); read.again() }} />}
    </AdsPage>
  )
}
