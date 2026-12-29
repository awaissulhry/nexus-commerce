'use client'

/** Insights › Sales: what sells, where, when and in which size. One table, nine ways to group it; its rows always add up to the total. */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Search } from 'lucide-react'
import { EmptyState, Listbox, MetricStrip, type Metric } from '@/design-system/components'
import { csvFileName, downloadCsv, GridCard, GridSheetFooter, NexusGrid, toCsv, type ColDef } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, SegmentedControl } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import { SALES_GROUPS, type SalesAnswer, type SalesGroup, type SizesAnswer } from '../_lib/answers'
import { tabPath } from '../_lib/api'
import { askedFor, versusWords } from '../_lib/choice'
import { matches } from '../_lib/model'
import { SALES_PICKS, type SalesPick, type SalesView } from '../_lib/savedView'
import { useAnswer } from '../_lib/useAnswer'
import { useLaptop } from '../_lib/useLaptop'
import { count, euros, noRateWhy, NOT_KNOWN, pct, plural, tileEuros, zoneWords } from '../_lib/words'
import { About } from '../_parts/About'
import { InsightsPage } from '../_parts/InsightsPage'
import { Box } from '../_parts/parts'
import { useAddress, useInsights } from '../_shell/InsightsShell'
import { BuyHours } from './BuyHours'
import { ChannelsAndMarkets } from './ChannelsAndMarkets'
import { NotSold } from './NotSold'
import { rowName, salesColumns, type TableRow } from './salesColumns'
import { SizeMap, type SizeMode } from './SizeMap'
import { useViews, ViewPicker } from './views'
import f from '../_parts/insights.module.css'
import s from './sales.module.css'

const BY: { value: SalesGroup; label: string }[] = [
  { value: 'product', label: 'Product' }, { value: 'size', label: 'Size' }, { value: 'channel', label: 'Channel' }, { value: 'market', label: 'Market' }, { value: 'brand', label: 'Brand' },
  { value: 'type', label: 'Type' }, { value: 'day', label: 'Day' }, { value: 'hour', label: 'Hour' }, { value: 'sentby', label: 'Sent by' },
]
const MODES: readonly SizeMode[] = ['sold', 'back', 'days']
/** More rows than this scroll inside the table; fewer stand in full. */
const MOST_TALL = 60
const HINTS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'e', label: 'Export' }]
/** A page table sorts by a press on the head; a menu on every head would only cut the words. */
const PLAIN: ColDef = { suppressHeaderMenuButton: true, suppressHeaderContextMenu: true, resizable: true }
const HEIGHT = (p: { node: { rowPinned?: string | null } }) => (p.node.rowPinned ? 28 : 34)
const oneOf = <T extends string>(all: readonly T[], value: string | null, or: T): T => all.find((x) => x === value) ?? or

export function SalesClient() {
  const { choice, set, ready, narrow, tick } = useInsights()
  const search = useSearchParams()
  const [by, setBy] = useState<SalesGroup>(() => oneOf(SALES_GROUPS, search.get('by'), 'product'))
  const [pick, setPick] = useState<SalesPick>(() => oneOf(SALES_PICKS, search.get('pick'), 'all'))
  const [typed, setTyped] = useState(() => search.get('q') ?? '')
  const [mode, setMode] = useState<SizeMode>(() => oneOf(MODES, search.get('show'), 'sold'))
  const views = useViews()
  usePageKeys(narrow ? null : HINTS)
  const [view, setView] = useState('all')
  const query = useMemo(() => askedFor(choice), [choice])
  const read = useAnswer<SalesAnswer>(ready ? tabPath('/sales', { by, ...query }) : null, tick)
  const map = useAnswer<SizesAnswer>(ready ? tabPath('/sizes', { ...(choice.channel ? { channel: choice.channel } : {}), ...(choice.market ? { market: choice.market } : {}) }) : null, tick)
  useAddress({ by: by === 'product' ? null : by, pick: pick === 'all' ? null : pick, q: typed || null, show: mode === 'sold' ? null : mode })

  const photo = (read.data?.by ?? by) === 'product' || (read.data?.by ?? by) === 'size'
  // While another grouping is read, the old rows stay: they are drawn as what they are.
  const shownBy = read.data?.by ?? by
  const all = useMemo<TableRow[]>(() => {
    const most = Math.max(1, ...(read.data?.rows ?? []).map((r) => r.sales))
    return (read.data?.rows ?? []).map((r) => ({ ...r, most }))
  }, [read.data])
  const rows = useMemo(() => {
    const found = all.filter((r) => matches(typed, rowName(r, shownBy), r.name, r.sku, r.sub))
    if (pick === 'best') return [...found].sort((a, b) => b.sales - a.sales).slice(0, 5)
    if (pick === 'worst') return [...found].filter((r) => r.pieces > 0 && !r.noRate).sort((a, b) => a.sales - b.sales).slice(0, 5)
    return found
  }, [all, typed, pick, shownBy])
  const laptop = useLaptop()
  const columns = useMemo(() => salesColumns(shownBy, read.data && shownBy !== 'day' ? versusWords(read.data.period.compare) : '', read.data ? [...read.data.rows, { ...read.data.totals, perPiece: read.data.totals.pieces ? Math.round(read.data.totals.sales / read.data.totals.pieces) : null }] : []), [shownBy, read.data])
  const total = useMemo<TableRow[]>(() => {
    if (!read.data) return []
    const whole = rows.length === all.length
    const add = (of: (r: TableRow) => number) => rows.reduce((sum, r) => sum + of(r), 0)
    const [sales, pieces] = whole ? [read.data.totals.sales, read.data.totals.pieces] : [add((r) => r.sales), add((r) => r.pieces)]
    const lines = rows.map((r) => r.line)
    return [{
      key: '__all', name: whole ? 'All' : rows.length === 1 ? 'This one' : `These ${rows.length}`, sub: null, sku: null, photo: null, productId: null, groupId: null, total: true, most: 1,
      sales, noRate: whole ? read.data.totals.noRate : rows.length > 0 && rows.every((r) => r.noRate) ? rows[0].noRate : null, pieces, orders: whole ? read.data.totals.orders : add((r) => r.orders), change: whole ? read.data.totals.change : null, perPiece: pieces && sales ? Math.round(sales / pieces) : null,
      share: whole ? 100 : add((r) => r.share), stock: null, stockDays: null, soonGone: [], together: [], sentBackPercent: whole ? read.data.totals.sentBackPercent : null,
      line: (lines[0] ?? []).map((_, i) => lines.reduce((sum, l) => sum + (l[i] ?? 0), 0)),
    }]
  }, [rows, all, read.data])

  const group = (next: SalesGroup) => { setBy(next); if (pick !== 'all') setPick('all'); setView('') }
  const show = (v: SalesView | null) => {
    setView(v?.id ?? 'all')
    setBy(v?.by ?? 'product'); setPick(v?.pick ?? 'all'); setTyped(v?.q ?? '')
    if (v?.choice) set(v.choice)
    else if (!v) set({ channel: '', market: '' })
  }
  const saveNotSold = () => downloadCsv(csvFileName('insights-not-sold'), toCsv(read.data?.notSold ?? [],
    [{ header: 'Name', value: (r) => r.name }, { header: 'Size', value: (r) => r.size ?? '' }, { header: 'SKU', value: (r) => r.sku }, { header: 'Stock', value: (r) => r.stock }, { header: 'Money asleep, euro', value: (r) => (r.asleep == null ? '' : (r.asleep / 100).toFixed(2)) }, { header: 'Sold in 90 days', value: (r) => r.soldIn90Days }]))

  return (
    <InsightsPage read={read} name="Sales" file={{ path: tabPath('/export', { tab: 'sales', by, ...query }), name: `insights-sales-by-${by}.csv`, make: pick === 'none' ? saveNotSold : undefined }}>
      {(a) => {
        const strip: Metric[] = [
          { label: 'Sales', value: a.totals.noRate ? NOT_KNOWN : tileEuros(a.totals.sales), title: a.totals.noRate ? noRateWhy(a.totals.noRate) : euros(a.totals.sales) }, { label: 'Orders', value: count(a.totals.orders) }, { label: 'Pieces', value: count(a.totals.pieces) },
          { label: 'Per order', value: a.totals.perOrder === null ? '—' : euros(a.totals.perOrder) }, { label: 'Sent back', value: a.totals.sentBackPercent === null ? NOT_KNOWN : pct(a.totals.sentBackPercent), title: 'Pieces sent back of the pieces sold in the last 90 days' },
        ]
        const chips = (
          <>
            <FilterChip pressed={pick === 'all'} onClick={() => setPick('all')}>All</FilterChip>
            <FilterChip pressed={pick === 'best'} onClick={() => setPick('best')}>Best 5</FilterChip>
            <FilterChip pressed={pick === 'worst'} onClick={() => setPick('worst')}>Worst 5</FilterChip>
            <FilterChip pressed={pick === 'none'} count={count(a.notSold.length)} onClick={() => setPick('none')}>Not sold</FilterChip>
          </>
        )
        const everything = () => { setTyped(''); setPick('all'); set({ channel: '', market: '' }) }
        const nothing = rows.length > 0 ? null : all.length > 0
          ? <EmptyState title="Nothing found" description={`No row with "${typed}".`} action={<Button onClick={() => { setTyped(''); setPick('all') }}>Show all rows</Button>} />
          : <EmptyState title="Nothing sold here" description="No sale with these choices. Take another channel, market or period." action={choice.channel || choice.market ? <Button onClick={everything}>Show everything</Button> : undefined} />
        const searchBox = <Input size={narrow ? 'md' : 'sm'} className={s.search} type="search" leadingIcon={<Search size={13} aria-hidden />} placeholder="Name or SKU" aria-label="Search" value={typed} onChange={(e) => setTyped(e.target.value)} />
        return (
          <>
            <div className={s.strip}>
              {narrow
                ? <Listbox size="md" width="100%" ariaLabel="Group by" value={by} onChange={(v) => group(v as SalesGroup)} options={BY.map((b) => ({ value: b.value, label: `By ${b.label.toLowerCase()}` }))} searchable={false} />
                : <span className={s.group}><span className={f.small}>Group by</span><SegmentedControl size="sm" ariaLabel="Group by" value={by} onChange={(v) => group(v as SalesGroup)} options={BY} /></span>}
              <ViewPicker views={views} value={view} onPick={show} current={{ by, pick, q: typed, choice }} narrow={narrow} />
              {!narrow && <div className={s.facts}>{strip.map((m, i) => <span key={i} className={s.fact} title={m.title}><span className={f.small}>{m.label}</span> <b className={f.num}>{m.value}</b></span>)}</div>}
            </div>
            {narrow && <><MetricStrip size="sm" metrics={strip} /><About about={a.about} period={a.period} /></>}
            <div className={s.grid}>
              <div className={s.table}>
                {pick === 'none'
                  ? <NotSold rows={a.notSold.filter((r) => matches(typed, r.name, r.size, r.sku))} all={a.notSold.length} chips={chips} searchBox={searchBox} about={<About about={a.about} period={a.period} />} narrow={narrow} onAll={() => { setTyped(''); setPick('all') }} />
                  : narrow ? (
                    <GridCardList<TableRow> label="Sales" rows={rows} rowId={(r) => r.key} columns={columns} count={plural(rows.length, 'row')} beforeHeader={<div className={s.phoneChips}>{chips}</div>} search={searchBox}
                      photo={photo ? (r) => ({ src: r.photo }) : undefined} state={nothing ?? undefined}
                      fields={{ name: { role: 'title', draw: (r) => rowName(r, shownBy) } }} />
                  ) : (
                    <GridCard
                      toolbar={<GridToolbar count={<><b>{count(rows.length)}</b> of {count(all.length)}</>} wrap right={<><About about={a.about} period={a.period} />{searchBox}</>}>{chips}</GridToolbar>}
                      footer={<GridSheetFooter count={`${plural(rows.length, 'row')} · they add up to ${euros(total[0]?.sales ?? 0)}`} hints={HINTS} />}>
                      {nothing ?? <NexusGrid<TableRow> key={`${shownBy}${laptop}`} rows={photo ? 'media-line' : 'text'} {...tableHeight(rows.length, photo, laptop)} getRowHeight={photo ? HEIGHT : undefined} rowData={rows} columnDefs={columns} getRowId={ROW_ID} pinnedBottomRowData={total} defaultColDef={PLAIN} />}
                    </GridCard>
                  )}
              </div>
              <Box className={s.sizes} title="Sizes" sub={choice.channel || choice.market ? 'with your channel and market' : 'all channels and markets'} pad={false} id="sizes">
                <SizeMap read={map} mode={mode} onMode={setMode} touch={narrow} start={search.get('size')} />
              </Box>
              <Box className={s.hours} title="When people buy" sub={`${a.when.by === 'DAY' ? 'orders by hour' : 'orders by weekday and hour'}, ${zoneWords(a.period.timeZone)}`}><BuyHours when={a.when} period={a.period} narrow={narrow} /></Box>
              <Box className={`${s.cross} ${f.tight}`} title="Channels and markets" sub="sales in euro"><ChannelsAndMarkets rows={a.channels} narrow={narrow} /></Box>
            </div>
          </>
        )
      }}
    </InsightsPage>
  )
}
/** Few rows stand close to their sum (a table that grows with its rows keeps room for five); very many scroll inside. On a laptop the map of the sizes stands under the table: it scrolls from 14 rows on, so that the map is near. */
function tableHeight(rows: number, photo: boolean, laptop: boolean) {
  if (laptop && rows > 14) return { height: 32 + 14 * (photo ? 34 : 28) + 28 + 4 }
  if (rows > MOST_TALL) return { height: 1_200 }
  return rows <= 4 ? { height: 32 + rows * (photo ? 34 : 28) + 28 + 4 } : { domLayout: 'autoHeight' as const }
}
const ROW_ID = (p: { data: TableRow }) => p.data.key
