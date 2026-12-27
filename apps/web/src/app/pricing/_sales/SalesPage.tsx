'use client'

/**
 * Pricing › Sales and offers: one list of everything that makes a price lower for some days, on every channel, with its end. The
 * line on top says how each channel does it. The button of a row does the next step; the name opens the sale with all it holds.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { BadgePercent, Search } from 'lucide-react'
import {
  csvFileName, downloadCsv, GridCard, GridDensityProvider, GridSheetFooter, NexusGrid, toCsv, useGridState,
  type ColDef, type GridApi, type GridDensityName, type ICellRendererParams,
} from '@/design-system/grid'
import { Banner, EmptyState, Thumbnail } from '@/design-system/components'
import { GridToolbar, LiveNote } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { usePageKeys } from '@/lib/page-keys'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AreaToolbarEnd } from '../../fulfillment/_ui/AreaToolbarEnd'
import { useAnswer } from '../../insights/_lib/useAnswer'
import { useKeys } from '../../insights/_parts/useKeys'
import type { EndAnswer, SaleRow, SalesAnswer, SaleVerb, SaleWhen } from '../_lib/answers'
import { at, command } from '../_lib/api'
import { addDays, clock, many, pct, today } from '../_lib/words'
import { useOffer, useProblem } from '../_shell/messages'
import { usePricingArea } from '../_shell/PricingShell'
import { useQuestion } from '../_shell/useQuestion'
import { useAbove } from '../_shell/useAbove'
import { BuyMoreWindow } from './BuyMoreWindow'
import { OfferWindow, type OfferKind } from './OfferWindow'
import { PlannedWindow } from './PlannedWindow'
import { SaleDetail } from './SaleDetail'
import { dayLines, endWords, howWords, keepTogether, kindWords, mainVerb, productsWords, stateLines, TONE, verbWords, whereLines, WHENS } from './saleRows'
import { SaleWindow, type SaleStart } from './SaleWindow'
import s from './sales.module.css'

type Head = { id: string; head: (typeof WHENS)[number]; count: number }
type Row = SaleRow | Head
const isHead = (r: Row): r is Head => 'head' in r
const ROW_ID = (p: { data: Row }) => p.data.id
const IS_HEAD = (p: { rowNode: { data?: Row } }) => !!p.rowNode.data && isHead(p.rowNode.data)
export type Window = { what: 'new'; first?: OfferKind } | { what: 'sale'; start: SaleStart } | { what: 'more'; row: SaleRow } | { what: 'planned'; row: SaleRow } | null
const KEYS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'n', label: 'New sale' }, { keyLabel: 'Enter', label: 'Open the sale' }, { keyLabel: 'e', label: 'End now' }]
const Verbs = createContext<{ run: (r: SaleRow, verb: SaleVerb) => void; open: (r: SaleRow) => void; held: string | null }>({ run: () => {}, open: () => {}, held: null })

export function Shots({ row }: { row: SaleRow }) {
  return (
    <span className={s.shots}>
      {row.products.slice(0, 3).map((p) => <span key={p.key} className={s.shot} title={`${p.name}${p.colour ? `, ${p.colour}` : ''}`}><Thumbnail src={p.photo} alt="" /></span>)}
      <span className={s.shotWords}><span title={productsWords(row)}>{productsWords(row)}</span><small>{many(row.sizes, 'size')}</small></span>
    </span>
  )
}
type Cell = ICellRendererParams<Row>
const only = (draw: (r: SaleRow) => React.ReactNode) => function SaleCell({ data }: Cell) { return !data || isHead(data) ? null : <>{draw(data)}</> }
function NameCell({ data }: Cell) {
  const { open } = useContext(Verbs)
  return !data || isHead(data) ? null : <span className={s.stack}><span className={s.nameLine}><Button variant="quiet" inline tabIndex={-1} className={s.name} title={data.name} onClick={() => open(data)}>{data.name}</Button></span><small>{kindWords(data)}</small></span>
}
const ProductsCell = only((r) => <Shots row={r} />)
const HowCell = only((r) => <b className={s.off} title={howWords(r)}>{keepTogether(howWords(r))}</b>)
const WhereCell = only((r) => { const [one, two] = whereLines(r); return <span className={s.stack} title={r.whereNames.join(', ')}><span>{one}</span>{two && <span>{two}</span>}</span> })
export function Days({ row }: { row: SaleRow }) {
  const d = dayLines(row)
  return <span className={s.stack}><span>{d.days}</span><span className={s.progress}>{d.part !== null && <span className={s.track} aria-hidden><i style={{ width: `${d.part * 100}%` }} /></span>}<small>{d.at}</small></span></span>
}
const DaysCell = only((r) => <Days row={r} />)
const SoldCell = only((r) => (r.kind === 'PRICE_CHANGE' || r.sold === null ? <span className={s.none}>{r.when === 'PLANNED' ? 'Not yet' : 'Not counted'}</span> : <span className={s.stack}><b>{r.sold.pieces.toLocaleString('en-GB')}</b><small>{r.sold.before.toLocaleString('en-GB')} before</small></span>))
const LowCell = only((r) => <span className={s.stack}><b data-tone={r.lowest === null ? undefined : r.lowest.margin < 15 ? 'bad' : r.lowest.margin < 20 ? 'warn' : undefined}>{r.lowest === null ? 'Not known' : pct(r.lowest.margin)}</b><small title={r.lowest ? `${r.lowest.name}, ${r.lowest.where}` : undefined}>{r.lowest ? (r.productCount > 1 ? `${r.lowest.name}, ${r.lowest.where}` : r.lowest.where) : r.where.length ? 'a cost is missing' : 'on no market'}</small></span>)
const StateCell = only((r) => { const { pill, note } = stateLines(r); return <span className={s.stack}><span><Pill tone={TONE[r.state.code]} size="sm">{pill}</Pill></span><small title={note}>{note}</small></span> })
function VerbButton({ row, touch }: { row: SaleRow; touch?: boolean }) {
  const { run, held } = useContext(Verbs)
  const verb = mainVerb(row)
  return verb && <Button size={touch ? undefined : 'sm'} touch={touch} heldReason={verb === 'BY_HAND' ? null : held} variant={verb === 'PUT_BACK' ? 'primary' : verb === 'END' && row.when === 'RUNNING' ? 'danger-outline' : 'secondary'} onClick={() => run(row, verb)}>{verbWords(verb, row)}</Button>
}
const ActionCell = only((r) => <span className={s.action}><VerbButton row={r} /></span>)
const HeadRow = ({ data }: Cell) => (data && isHead(data) ? <div className={s.head}><b>{data.head.title}</b> <span>{data.count}</span> <small>{data.head.note}</small></div> : null)

const COLUMNS: ColDef<Row>[] = ([
  { colId: 'name', headerName: 'Name', cellRenderer: NameCell, flex: 1, minWidth: 156 },
  { colId: 'products', headerName: 'Products', cellRenderer: ProductsCell, flex: 1, minWidth: 160 },
  { colId: 'off', headerName: 'How much', cellRenderer: HowCell, width: 134, minWidth: 134 },
  { colId: 'where', headerName: 'Where', cellRenderer: WhereCell, width: 112, minWidth: 104 },
  { colId: 'days', headerName: 'From and until', cellRenderer: DaysCell, width: 134, minWidth: 130 },
  { colId: 'sold', headerName: 'Sold', headerTooltip: 'Pieces sold in the sale. “Before” = in the same number of days before it.', cellRenderer: SoldCell, width: 72, minWidth: 72 },
  { colId: 'low', headerName: 'Lowest margin', cellRenderer: LowCell, width: 118, minWidth: 118 },
  { colId: 'state', headerName: 'On the channel', cellRenderer: StateCell, flex: 1, minWidth: 174 },
  // The one button of the row stays in sight, also in a small window.
  { colId: 'action', headerName: '', cellRenderer: ActionCell, width: 128, minWidth: 128, pinned: 'right', lockPinned: true },
  // The scroll bar stands over the last 14 px: an empty column keeps the button clear of it.
  { colId: 'end', headerName: '', width: 14, minWidth: 14, maxWidth: 14, resizable: false, pinned: 'right', lockPinned: true },
] as ColDef<Row>[]).map((c) => ({ ...c, sortable: false, suppressHeaderMenuButton: true }))
const SPECS = COLUMNS.slice(0, -1).map((c, i) => ({ key: c.colId!, label: c.headerName || 'Button', locked: i === 0 }))
const ALL = SPECS.map((c) => c.key)
/** "Best Offer" and "Auto-relist" stood on the old eBay page without a function. They keep their place here. */
const LATER = ['Best Offer', 'Auto-relist']

export function SalesPage() {
  const params = useSearchParams()
  const { narrow, ready, tick, refresh, live, heldEdit, setCounts } = usePricingArea()
  const offer = useOffer(), problem = useProblem(), question = useQuestion(narrow), above = useAbove()
  const [older, setOlder] = useState(false)
  const read = useAnswer<SalesAnswer>(ready ? at('/sales', older ? { older: '1' } : {}) : null, tick)
  const { data } = read
  const [view, setView] = useState<SaleWhen | 'ALL'>('ALL')
  const [search, setSearch] = useState('')
  const [window_, setWindow] = useState<Window>(() => ((['sale', 'more', 'planned'] as const).filter((first) => params?.get('new') === first).map((first): Window => ({ what: 'new', first }))[0] ?? null))
  const [open, setOpen] = useState<string | null>(() => params?.get('sale') ?? null)
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [visible, setVisible] = useState<string[]>(ALL)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const grid = useRef<GridApi<Row> | null>(null)
  useEffect(() => { if (data) { setCounts({ sales: data.counts.RUNNING }); setGone(new Set()) } }, [data, setCounts])

  const words = search.trim().toLowerCase()
  const all = useMemo(() => (data?.rows ?? []).filter((r) => !gone.has(r.id)), [data, gone])
  const found = useMemo(() => all.filter((r) => (view === 'ALL' || r.when === view) && (!words || `${r.name} ${r.products.map((p) => p.name).join(' ')} ${r.whereNames.join(' ')}`.toLowerCase().includes(words))), [all, view, words])
  const rows = useMemo<Row[]>(() => WHENS.flatMap((head) => { const mine = found.filter((r) => r.when === head.id); return mine.length ? [{ id: `head-${head.id}`, head, count: mine.length }, ...mine] : [] }), [found])
  const count = (when: SaleWhen) => all.filter((r) => r.when === when).length

  // ── verbs ──
  /** The question stays open until the answer is there: when it is a no, its words stand in the window beside the name of the sale. */
  const end = async (r: SaleRow) => {
    const got: { data?: { count: number; ids: string[] } | EndAnswer } = {}
    const yes = await question.ask({
      title: r.when === 'PLANNED' ? `Take back “${r.name}”?` : `End “${r.name}” now?`, words: endWords(r), yes: r.when === 'PLANNED' ? 'Yes, take it back' : 'Yes, end it', no: 'No, keep it', danger: true,
      run: async () => {
        const answer = r.kind === 'PRICE_CHANGE' ? await command<{ count: number; ids: string[] }>('POST', at('/planned/end'), { ids: r.changeIds }) : await command<EndAnswer>('POST', at(`/sales/${encodeURIComponent(r.id)}/end`), { listingIds: r.listingIds })
        if (answer.data === null) { refresh(); return answer.error }
        if (!('ids' in answer.data) && !answer.data.ended) { refresh(); return `It is not ended: ${answer.data.failed[0]?.words ?? 'the channel did not take it.'}` }
        got.data = answer.data
        return null
      },
    })
    if (!yes || !got.data) return
    if (r.when === 'PLANNED') setGone((was) => new Set([...was, r.id]))
    if ('ids' in got.data) { const { ids } = got.data; offer(`“${r.name}”: the new price does not come.`, async () => { const back = await command('POST', at('/planned/undo-end'), { ids }); refresh(); return back.error }) } else {
      const { undoId, failed } = got.data
      if (failed.length) problem(`“${r.name}” is ended, but ${many(failed.length, 'price')} did not come back: ${failed[0].words}`)
      else offer(`“${r.name}” ${r.when === 'PLANNED' ? 'is taken back' : `ends on ${whereLines(r).filter(Boolean).join(' · ')}`}.`, undoId ? async () => { const back = await command('POST', at(`/sales/${encodeURIComponent(undoId)}/undo-end`), {}); refresh(); return back.error } : undefined)
    }
    refresh()
  }
  const putBack = async (r: SaleRow) => {
    const answer = await command<EndAnswer>('POST', at(`/sales/${encodeURIComponent(r.id)}/put-back`), {})
    if (answer.data === null) problem(answer.error)
    else if (answer.data.failed.length) problem(`Still not back: ${answer.data.failed[0].words}`)
    else offer(`The price of before is sent again for “${r.name}”.`)
    refresh()
  }
  const run = (r: SaleRow, verb: SaleVerb) => {
    if (verb === 'END') void end(r)
    else if (verb === 'PUT_BACK') void putBack(r)
    else if (verb === 'BY_HAND') setOpen(r.id)
    else if (verb === 'AGAIN' && r.ask) { const first = addDays(today(), 1); setWindow({ what: 'sale', start: { ask: r.ask, firstDay: first, lastDay: addDays(first, Math.max(0, (r.days ?? 14) - 1)) } }) }
    else if (r.kind === 'BUY_MORE') setWindow({ what: 'more', row: r })
    else if (r.kind === 'PRICE_CHANGE') setWindow({ what: 'planned', row: r })
    else if (r.ask) setWindow({ what: 'sale', start: { ask: r.ask, saleId: r.id, seen: r.seen, running: r.when === 'RUNNING' } })
    if (verb !== 'BY_HAND') setOpen(null)
  }
  const verbs = useMemo(() => ({ run, open: (r: SaleRow) => setOpen(r.id), held: heldEdit }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the verbs only call setters and helpers that stay the same
    [heldEdit])
  const endLeft = async () => {
    if (!data?.leftovers) return
    // eBay ends them for good: no Undo, so one question.
    const { count: many_, names } = data.leftovers, one = many_ === 1
    const got: { data?: { ended: number; failed: string[] } } = {}, { ids } = data.leftovers
    if (!(await question.ask({ title: `End ${many(many_, 'discount')} on eBay now?`, words: `Buyers pay the normal price again for ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}. eBay ends ${one ? 'it' : 'them'} for good.`, yes: one ? 'Yes, end it' : 'Yes, end them', no: one ? 'No, keep it' : 'No, keep them', danger: true,
      run: async () => { const answer = await command<{ ended: number; failed: string[] }>('POST', at('/sales/leftovers/end'), { ids }); if (answer.data === null) return answer.error; got.data = answer.data; return null } })) || !got.data) return
    if (got.data.failed.length) problem(`${got.data.ended ? `${many(got.data.ended, 'discount')} ended. ` : ''}${got.data.failed[0]}`)
    else offer(`${many(got.data.ended, 'discount')} ended on eBay.`)
    refresh()
  }
  const press = () => setWindow({ what: 'new' })
  const focused = () => { const cell = grid.current?.getFocusedCell(); const row = cell ? grid.current?.getDisplayedRowAtIndex(cell.rowIndex)?.data : undefined; return row && !isHead(row) ? row : undefined }
  usePageKeys(narrow ? null : heldEdit ? KEYS.filter((key) => key.keyLabel === '/' || key.keyLabel === 'Enter') : KEYS)
  useKeys({
    '/': () => document.querySelector<HTMLInputElement>('[data-sale-search] input')?.focus(), n: () => { if (!heldEdit) press() },
    Enter: () => { const r = focused(); if (r) setOpen(r.id) }, e: () => { const r = focused(); if (r && !heldEdit && r.actions.includes('END')) void end(r) },
  })

  const sheet = useRef({ columns: visible, density })
  sheet.current = { columns: visible, density }
  const views = useGridState<{ columns?: string[]; density?: GridDensityName }>({
    surface: 'pricing-sales', baseUrl: getBackendUrl(), getPageState: () => sheet.current, persistKeys: ['columnSizing', 'columnOrder'],
    applyPageState: (v) => { if (!v || typeof v !== 'object') return; if (Array.isArray(v.columns) && v.columns.length) setVisible(v.columns.filter((c) => ALL.includes(c))); if (v.density) setDensity(v.density) },
  })
  const bind = useRef(views.bind)
  bind.current = views.bind
  const onReady = useCallback((e: { api: GridApi<Row> }) => { grid.current = e.api; bind.current(e.api) }, [])
  const rowHeight = useCallback((p: { data: Row | undefined }) => (p.data && isHead(p.data) ? 28 : density === 'compact' ? 46 : density === 'cozy' ? 52 : 60), [density])
  const columns = useMemo(() => COLUMNS.filter((c) => c.colId === 'end' || visible.includes(c.colId!)), [visible])
  const exportFile = () => {
    const head = ['Name', 'Kind', 'Products', 'Sizes', 'How much', 'Where', 'First day', 'Last day', 'Sold', 'Sold before', 'Lowest margin %', 'State', 'Words']
    downloadCsv(csvFileName('sales'), toCsv(found, head.map((header, i) => ({ header, value: (r: SaleRow) => [r.name, kindWords(r), r.products.map((p) => p.name).join(', '), r.sizes, howWords(r), r.whereNames.join(', '), r.firstDay, r.lastDay, r.sold?.pieces ?? null, r.sold?.before ?? null, r.lowest?.margin ?? null, stateLines(r).pill, stateLines(r).note][i] ?? '' }))))
    offer('The list is saved as a CSV file.')
  }

  const opened = open ? all.find((r) => r.id === open) : undefined
  const chips = (
    <span className={s.views} role="group" aria-label="Which sales">
      {([['ALL', 'All', all.length], ...WHENS.map((w) => [w.id, w.title, count(w.id)] as const)] as const).map(([id, label, n]) => <FilterChip key={id} size="md" pressed={view === id} count={data ? n : undefined} onClick={() => setView(id)}>{label}</FilterChip>)}
      {data && (view === 'ENDED' || view === 'ALL') && <Button size="sm" touch={narrow} variant="link" inline={!narrow} heldReason={read.reading ? 'Reading…' : null} title={older ? undefined : 'Sales that ended more than 180 days ago'} onClick={() => setOlder(!older)}>{older ? 'Without the old ones' : 'Show older sales'}</Button>}
    </span>
  )
  const actions = (
    <span className={s.actions}>
      {!narrow && <LiveNote updatedAt={read.at} live={live} failed={!!read.error} reading={read.reading} pollSeconds={60} onRefresh={refresh} />}
      <Button size="sm" touch={narrow} variant="primary" heldReason={heldEdit} onClick={press}><BadgePercent size={13} aria-hidden /> New sale</Button>
    </span>
  )
  const nothing = !data ? (read.noRight ? <EmptyState title="You do not have the right to see sales" description="Ask an owner of this business." /> : read.error ? <EmptyState title="The sales could not be read" description={read.error} action={<Button onClick={read.again}>Try again</Button>} /> : null)
    : data.rows.length === 0 ? <EmptyState title="No sale yet" description="A sale has a first and a last day. Then the old price comes back." action={<Button variant="primary" heldReason={heldEdit} onClick={press}>New sale</Button>} />
      : <EmptyState title="Nothing fits" description="No sale fits this search." action={<Button onClick={() => { setSearch(''); setView('ALL') }}>Show all sales</Button>} />
  const trouble = (
    <>
      {read.error && data && <Banner tone="warning" title={`The sales could not be read. Last read ${read.at ? clock(read.at) : ''}.`} action={<Button size="sm" touch={narrow} onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
      {data?.leftovers && <Banner tone="warning" title={data.leftovers.words} action={<Button size="sm" touch={narrow} heldReason={heldEdit} onClick={() => void endLeft()}>End {data.leftovers.count === 1 ? 'it' : 'them'}</Button>}>{data.leftovers.names.slice(0, 3).join(', ')}{data.leftovers.names.length > 3 ? ` and ${data.leftovers.names.length - 3} more` : ''}</Banner>}
    </>
  )
  const windows = (
    <>
      {opened && <SaleDetail row={opened} touch={narrow} held={heldEdit} onRun={(verb) => run(opened, verb)} onClose={() => setOpen(null)} />}
      {window_?.what === 'new' && <OfferWindow first={window_.first} ebay={!!data?.channels.some((c) => c.channel === 'EBAY')} onClose={() => setWindow(null)} onSent={refresh} />}
      {window_?.what === 'sale' && <SaleWindow start={window_.start} onClose={() => setWindow(null)} onSent={refresh} />}
      {window_?.what === 'more' && <BuyMoreWindow row={window_.row} onClose={() => setWindow(null)} onSent={refresh} />}
      {window_?.what === 'planned' && <PlannedWindow start={{ changeIds: window_.row.changeIds, productIds: window_.row.productIds, day: window_.row.firstDay ?? undefined, toCents: window_.row.toCents }} onClose={() => setWindow(null)} onSent={refresh} />}
      {question.window}
    </>
  )

  if (narrow) {
    return (
      <AreaPage title="Sales and offers" kind="sheet" actions={actions}>
        <Verbs.Provider value={verbs}>
          <GridDensityProvider value="compact"><div className={s.phone}>
            <div className={s.phoneChips}>{chips}</div>
            {trouble}
            {!data && !read.error && !read.noRight && [0, 1, 2].map((i) => <Skeleton key={i} height={190} />)}
            {rows.length === 0 && nothing}
            {rows.map((r) => (isHead(r) ? <h2 key={r.id} className={s.phoneHead}>{r.head.title} <span>{r.count}</span></h2> : (
              <article key={r.id} className={s.card}>
                <div className={s.cardTop}><span className={s.stack}><b>{r.name}</b><small>{kindWords(r)} · {howWords(r)}</small></span><Pill tone={TONE[r.state.code]} size="sm">{stateLines(r).pill}</Pill></div>
                <Shots row={r} />
                <p>{r.whereNames.join(', ') || whereLines(r)[0]}</p>
                <p>{dayLines(r).days} · {dayLines(r).at}</p>
                <p>{r.sold === null ? (r.when === 'PLANNED' ? 'Not started' : 'Not counted') : `${r.sold.pieces} sold`} · lowest margin {r.lowest === null ? 'not known' : pct(r.lowest.margin)}</p>
                <span className={s.cardButtons}><VerbButton row={r} touch /><Button touch onClick={() => setOpen(r.id)}>Open</Button></span>
              </article>
            )))}
          </div></GridDensityProvider>
          {windows}
        </Verbs.Provider>
      </AreaPage>
    )
  }
  return (
    <AreaPage title="Sales and offers" kind="sheet" actions={actions}>
      <Verbs.Provider value={verbs}>
        <GridDensityProvider value={density}>
          <div className={s.page}>
            <div ref={above}>
            <div className={s.how} aria-label="How each channel does a sale">
              {(data?.channels ?? []).map((c) => <span key={c.channel} title={c.held ?? c.words}><b>{channelName(c.channel)}</b> <span data-held={c.held ? '' : undefined}>{c.held ?? c.words}</span></span>)}
            </div>
            {trouble}
            </div>
            <div className={s.fit}>
              <GridCard dock
                toolbar={(
                  <GridToolbar count={null} right={<AreaToolbarEnd views={views} columns={SPECS} defaultVisible={ALL} visible={visible} onColumns={(next) => { setVisible(next); views.markDirty() }} density={density} onDensity={(d) => { setDensity(d); views.markDirty() }} onExport={exportFile} exportHeldReason={found.length ? null : 'There is nothing to export'} />}>
                    {chips}
                    <span className={s.search} data-sale-search=""><Input size="sm" type="search" fieldClassName={s.searchField} aria-label="Search a sale" placeholder="Name of the sale" leadingIcon={<Search size={13} aria-hidden />} value={search} onChange={(e) => setSearch(e.target.value)} /></span>
                  </GridToolbar>
                )}
                footer={<GridSheetFooter count={<span>{data ? `${found.length} of ${all.length} · “End now” ends it on the channel too` : read.error || read.noRight ? 'Not read' : 'Reading the sales…'}{data?.channels.some((c) => c.channel === 'EBAY') && <span className={s.later}>eBay {LATER.join(' and ')} <Pill tone="neutral" size="sm">Not in use yet</Pill></span>}</span>} hints={KEYS} />}>
                <NexusGrid<Row> fill rowData={rows} columnDefs={columns} getRowId={ROW_ID} loading={!data && !read.error && !read.noRight} emptyState={nothing}
                  getRowHeight={rowHeight}
                  isFullWidthRow={IS_HEAD} fullWidthCellRenderer={HeadRow}
                  initialState={views.initialState ?? undefined} onGridReady={onReady} />
              </GridCard>
            </div>
          </div>
        </GridDensityProvider>
        {windows}
      </Verbs.Provider>
    </AreaPage>
  )
}

const NAMES: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelName = (channel: string) => NAMES[channel] ?? channel
