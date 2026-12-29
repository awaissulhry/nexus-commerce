'use client'

/** Insights › Profit: what is left of the sales, which product loses money, and the button that repairs it. */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Search } from 'lucide-react'
import { Banner, EmptyState, SummaryTable } from '@/design-system/components'
import { Waterfall, type WaterfallStep } from '@/design-system/charts/waterfall'
import { GridCard, GridSheetFooter, NexusGrid, type ColDef } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePageKeys } from '@/lib/page-keys'
import { useChildRows } from '../../fulfillment/_ui/table/useChildRows'
import type { How, ProfitAnswer, ProfitNumbers, ProfitProduct } from '../_lib/answers'
import { tabPath } from '../_lib/api'
import { askedFor } from '../_lib/choice'
import { amazonAgainWords, matches } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { euros, IN_GRID, NO_RATE, NOT_KNOWN, pct, plural, px, roomFor, shortTitle } from '../_lib/words'
import { About } from '../_parts/About'
import { InsightsPage } from '../_parts/InsightsPage'
import { Box, ChannelName, Unknown } from '../_parts/parts'
import { useAddress, useInsights } from '../_shell/InsightsShell'
import { CostWindow } from './CostWindow'
import { profitColumns, type ProfitRow } from './profitColumns'
import { WhatIf } from './WhatIf'
import f from '../_parts/insights.module.css'
import s from './profit.module.css'

type Chip = 'all' | 'loss' | 'nocost' | 'low'
const CHIPS: readonly Chip[] = ['all', 'loss', 'nocost', 'low']
const CHIP_WORDS: Record<Chip, string> = { all: 'All', loss: 'Loses money', nocost: 'No cost', low: 'Under 30 %' }
/** Under this a product keeps too little (the server counts the same way). */
export const LOW = 30
const IS: Record<Chip, (p: ProfitProduct) => boolean> = { all: () => true, loss: (p) => p.profit !== null && p.profit < 0, nocost: (p) => p.sizesWithoutCost > 0, low: (p) => p.margin !== null && p.margin < LOW }
const HOW: Record<How, string> = { REAL: 'Real', ESTIMATE: 'Estimate', PARTLY: 'Real and estimate', NONE: '—' }
const HINTS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'Enter', label: 'Open the sizes' }, { keyLabel: 'e', label: 'Export' }]
const PLAIN: ColDef = { suppressHeaderMenuButton: true, suppressHeaderContextMenu: true, resizable: true }
const HEIGHT = (p: { node: { rowPinned?: string | null } }) => (p.node.rowPinned ? 40 : 36)
const ROW_ID = (r: ProfitRow) => r.id
const HAS_KIDS = (r: ProfitRow) => (r.kids?.length ?? 0) > 0
const KIDS = (r: ProfitRow) => r.kids

type Step = ProfitAnswer['steps'][number]
const LABEL: Record<Step['key'], string> = { PAID: 'Buyers paid', VAT: 'VAT', SALES: 'Sales', REFUNDS: 'Refunds', FEES: 'Channel fees', SHIPPING: 'Shipping', RETURN_LABELS: 'Return labels', ADS: 'Ads', GOODS: 'Product cost', NOT_COUNTED: 'Not counted', PROFIT: 'Profit' }
const MORE: Partial<Record<Step['key'], string>> = {
  RETURN_LABELS: 'Labels of the way back that you paid, and the parcels with another size. On the day the label was made.',
  REFUNDS: 'Money that went back in these days, without VAT.', SHIPPING: 'The labels you bought. What Amazon takes to send your parcels stands in its fees.',
  GOODS: 'What the sold pieces cost you: the cost that the order kept, else the cost of today. Pieces that came back into stock are taken off.', ADS: 'Ads of Google and Meta belong to no channel: they stand in a line of their own.',
}

/** Wide enough for its longest sum. */
const moneyRoom = (cents: readonly number[], least: number) => roomFor(cents.map(euros), least)

function stepsOf(a: ProfitAnswer, onNoCost: () => void): WaterfallStep[] {
  const without = a.products.filter((p) => p.sizesWithoutCost > 0)
  return a.steps.filter((x) => x.key !== 'NOT_COUNTED' || x.eur !== 0).map((x): WaterfallStep => {
    const kind = x.key === 'PAID' ? 'start' : x.key === 'SALES' || x.key === 'PROFIT' ? 'total' : 'step'
    const detail = x.key === 'NOT_COUNTED' ? (
      <div className={s.pop}>
        <p>No cost, so nobody knows their profit. This is what they brought before their cost:</p>
        <ul>{without.slice(0, 8).map((p) => <li key={p.key}>{shortTitle(p.name)}{p.sub ? `, ${p.sub}` : ''}: {euros(p.notCounted)}</li>)}</ul>
        {without.length > 8 && <p>and {without.length - 8} more.</p>}
        <Button size="sm" onClick={onNoCost}>Show them</Button>
      </div>
    ) : kind === 'step' && x.key !== 'VAT' && x.eur !== 0 ? (
      <div className={s.pop}>
        {MORE[x.key] && <p>{MORE[x.key]}</p>}
        <SummaryTable label={`${LABEL[x.key]} by channel`} columns={['Channel', 'How we know', 'Money']} align={['left', 'left', 'right']} widths={['104px', undefined, px(moneyRoom(x.channels.map((c) => c.eur), 76))]}
          rows={x.channels.map((c) => ({ id: c.channel ?? 'ads', cells: [<ChannelName key="c" channel={c.channel} name={c.name} />, HOW[c.how], <span key="m" className={f.num}>{euros(c.eur)}</span>] }))} />
      </div>
    ) : undefined
    return { id: x.key, kind, label: LABEL[x.key], amount: x.eur / 100, detail }
  })
}

function WhereYouKeep({ rows }: { rows: ProfitAnswer['channels'] }) {
  const most = Math.max(1, ...rows.map((r) => Math.abs(r.profit ?? 0)))
  if (!rows.length) return <p className={f.quiet}>No sale in these days.</p>
  return (
    <ul className={s.where}>
      {rows.map((r) => (
        <li key={r.channel ?? 'ads'}>
          <ChannelName channel={r.channel} name={r.name} />
          <span className={s.track} aria-hidden>{r.profit !== null && r.profit !== 0 && <span className={s.fill} data-channel={r.channel ?? undefined} data-loss={r.profit < 0 || undefined} style={{ width: `${Math.max(2, (Math.abs(r.profit) / most) * 100)}%` }} />}</span>
          <b className={`${f.num} ${r.profit !== null && r.profit < 0 ? s.lossWord : ''}`}>{r.profit === null ? <Unknown /> : euros(r.profit)}</b>
          <span className={f.num}>{r.margin === null ? '—' : pct(r.margin)}</span>
        </li>
      ))}
    </ul>
  )
}

export function ProfitClient() {
  const { choice, ready, narrow, tick, refresh } = useInsights()
  usePageKeys(narrow ? null : HINTS)
  const { has } = useAuth()
  const search = useSearchParams()
  const [chip, setChip] = useState<Chip>(() => CHIPS.find((c) => c === search.get('show')) ?? 'all')
  const [typed, setTyped] = useState(() => search.get('q') ?? '')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [cost, setCost] = useState<ProfitProduct | null>(null)
  const query = useMemo(() => askedFor(choice), [choice])
  const read = useAnswer<ProfitAnswer>(ready ? tabPath('/profit', query) : null, tick)
  useAddress({ show: chip === 'all' ? null : chip, q: typed || null })

  const all = useMemo<ProfitRow[]>(() => (read.data?.products ?? []).map((p) => ({ id: p.key, product: p, numbers: p, kids: p.sizes.length > 1 || p.sizes[0]?.size ? p.sizes.map((z) => ({ id: `${p.key}|${z.key}`, product: p, size: z, numbers: z })) : undefined })), [read.data])
  const rows = useMemo(() => all.filter((r) => IS[chip](r.product) && matches(typed, r.product.name, r.product.sku, r.product.sub, ...r.product.sizes.map((z) => z.sku))), [all, chip, typed])
  const tree = useChildRows<ProfitRow>({
    rows, rowId: ROW_ID, hasChildren: HAS_KIDS, childrenOf: KIDS, open,
    onToggle: (r, next) => setOpen((was) => { const now = new Set(was); if (next) now.add(r.id); else now.delete(r.id); return now }),
    linesWords: (r) => plural(r.kids?.length ?? 0, 'size'), nameOf: (r) => [shortTitle(r.product.name), r.product.sub].filter(Boolean).join(', '),
  })
  const prices = has('pricing.edit'), costs = has('pricing.costs.edit')
  const labels = !!read.data?.totals.returnLabels
  /** One room for each column of money: of the products and their sum. */
  const room = useMemo(() => (least: number, get: (x: ProfitNumbers) => number | null) => roomFor([...(read.data?.products ?? []), ...(read.data ? [read.data.totals] : [])].map((x) => { const v = get(x); return x.noRate ? NO_RATE : v === null ? NOT_KNOWN : euros(v) }), least, IN_GRID), [read.data])
  const columns = useMemo(() => profitColumns({ tree: tree.control, low: LOW, labels, room, onCost: setCost, heldPrice: prices ? null : 'You do not have the right to change prices. Ask an owner.', heldCost: costs ? null : 'You do not have the right to change costs. Ask an owner.' }), [tree.control, labels, room, prices, costs])

  return (
    <InsightsPage read={read} name="Profit" file={{ path: tabPath('/profit/export', query), name: 'insights-profit.csv' }} className={f.fixed}>
      {(a) => {
        const whole = rows.length === all.length
        const sum = (of: (r: ProfitRow) => number | null) => rows.reduce((n, r) => n + (of(r) ?? 0), 0)
        const counted = rows.filter((r) => r.numbers.profit !== null)
        const some = { sales: sum((r) => r.numbers.sales), profit: counted.length ? sum((r) => r.numbers.profit) : null }
        const total: ProfitRow[] = [{
          id: '__all', product: a.products[0], total: whole ? 'All' : rows.length === 1 ? 'This one' : `These ${rows.length}`,
          numbers: whole ? a.totals : { pieces: sum((r) => r.numbers.pieces), orders: 0, sales: some.sales, noRate: null, refunds: sum((r) => r.numbers.refunds), fees: sum((r) => r.numbers.fees), shipping: sum((r) => r.numbers.shipping), returnLabels: sum((r) => r.numbers.returnLabels), ads: sum((r) => r.numbers.ads), goods: sum((r) => r.numbers.goods), profit: some.profit, margin: null, why: null },
        }]
        const chips = (
          <>
            <FilterChip pressed={chip === 'all'} count={a.counts.all} onClick={() => setChip('all')}>All</FilterChip>
            <FilterChip pressed={chip === 'loss'} count={a.counts.loss} onClick={() => setChip('loss')}>Loses money</FilterChip>
            <FilterChip pressed={chip === 'nocost'} count={a.counts.noCost} onClick={() => setChip('nocost')}>No cost</FilterChip>
            <FilterChip pressed={chip === 'low'} count={a.counts.under30} onClick={() => setChip('low')}>Under {LOW} %</FilterChip>
          </>
        )
        const searchBox = <Input size={narrow ? 'md' : 'sm'} className={s.search} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search" value={typed} onChange={(e) => setTyped(e.target.value)} />
        const empty = rows.length ? null : (
          <EmptyState title={typed ? 'Nothing here' : chip === 'loss' ? 'No product loses money' : chip === 'nocost' ? 'Every product here has a cost' : 'Nothing here'}
            description={typed ? (chip !== 'all' && all.some((r) => matches(typed, r.product.name, r.product.sku, r.product.sub, ...r.product.sizes.map((z) => z.sku))) ? `"${typed}" is there, but not under "${CHIP_WORDS[chip]}".` : `No product with "${typed}".`) : chip === 'loss' || chip === 'nocost' ? 'Good. Nothing to do.' : all.length ? 'No product with these choices.' : 'No sale with these choices. Take another channel, market or period.'}
            action={all.length ? <Button onClick={() => { setChip('all'); setTyped('') }}>Show all products</Button> : undefined} />
        )
        const foot = `${plural(rows.length, 'product')} · the ones that need you are on top${whole && a.adsWithoutProduct ? ` · ${euros(a.adsWithoutProduct)} of ads belong to no product` : ''}`
        return (
          <>
          {a.amazonAgain && <Banner tone="info" title="Nexus reads older days of Amazon again">{amazonAgainWords(a.amazonAgain)}</Banner>}
          <div className={s.grid}>
            <div className={s.left}>
              <Box title="From sales to profit" action={narrow ? undefined : <About about={a.about} period={a.period} />}>
                <Waterfall label="From sales to profit" steps={stepsOf(a, () => setChip('nocost'))} format={(x) => euros(Math.round(x * 100))} />
                {narrow && <About about={a.about} period={a.period} />}
              </Box>
              <Box title="Where you keep most" sub="profit by channel"><WhereYouKeep rows={a.channels} /></Box>
              <WhatIf a={a} />
            </div>
            <div className={s.table}>
              {narrow ? (
                <GridCardList<ProfitRow> label="Profit by product" rows={tree.list} rowId={ROW_ID} columns={columns} count={plural(rows.length, 'product')} tree={tree.cardTree as never} beforeHeader={<div className={s.phoneChips}>{chips}</div>} search={searchBox}
                  photo={(r) => (r.size ? null : { src: r.product.photo })} state={empty ?? undefined}
                  fields={{ name: { role: 'title', draw: (r) => (r.size ? `Size ${r.size.size ?? r.size.sku}` : <span className={s.cardName}>{[shortTitle(r.product.name), r.product.sub].filter(Boolean).join(', ')}{r.product.why && <span className={s.why}>{r.product.why}</span>}</span>) }, do: { role: 'actions' } }} />
              ) : (
                <GridCard className={s.card} toolbar={<GridToolbar wrap right={searchBox}>{chips}</GridToolbar>} footer={<GridSheetFooter count={foot} hints={HINTS} />}>
                  {empty ?? <NexusGrid<ProfitRow> {...tree.gridProps} rows="media-line" fill columnDefs={columns} defaultColDef={PLAIN} pinnedBottomRowData={total} getRowHeight={HEIGHT} alwaysShowVerticalScroll />}
                </GridCard>
              )}
            </div>
            {cost && <CostWindow product={cost} onClose={() => setCost(null)} onChanged={refresh} />}
          </div>
          </>
        )
      }}
    </InsightsPage>
  )
}
