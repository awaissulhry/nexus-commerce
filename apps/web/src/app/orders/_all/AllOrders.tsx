'use client'

/**
 * Orders › All orders: the full list. The views are chips that show, each with its count; a row opens the one order window, J and K
 * walk the list. What is on the screen stands in the address, and Export writes exactly these rows.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, RotateCw, Search, SlidersHorizontal } from 'lucide-react'
import { shipVerb } from '@nexus/shared/order-needs'
import { ORDER_SORT_LABELS, ORDER_SORTS, ORDER_VIEW_LABELS, ORDER_VIEWS, type AllOrdersRow, type AllOrdersView, type OrderChoices, type OrderSort, type OrderView } from '@nexus/shared/orders'
import { Banner, EmptyState, useNarrow, useToast } from '@/design-system/components'
import { actionsColumn, GridCard, GridSearchSlot, GridSelectionActions, gridSelection, NexusGrid, numericColumn, type ColDef, type GridApi, type ICellRendererParams, type RowVerb } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, Input } from '@/design-system/primitives'
import { readBound, useTypedRange } from '@/lib/typed-range'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AreaGridFooter } from '../../fulfillment/_ui/AreaGridFooter'
import { usePublishOrderList, type OrderList } from '../../fulfillment/outbound/_lib/orderList'
import { orderHref } from '../../fulfillment/outbound/_lib/orderParam'
import { useAnswer } from '../../insights/_lib/useAnswer'
import { clockWords, countryWords, euros } from '../../insights/_lib/words'
import { useNow } from '../../messages/_lib/useNow'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import { amountText, askOf, COLUMNS, fileOf, filtersOn, headOrders, headSort, ORDER_VIEW_READER, readState, sameQuery, SHOWN, sortOfHeads, START, withoutFilters, writeState, type AllState, type FilterKey } from '../_lib/allQuery'
import { saveOrdersFile } from '../_lib/file'
import { useListGrid } from '../_lib/usePageKeys'
import { useOwnViews } from '../_lib/useOwnViews'
import { moreLinesWords, NOT_KNOWN, pieceWords, plural, productWords, reviewWords, totalWords } from '../_lib/words'
import { BuyerCell, DueWords, MoneyLines, OrderCell, ProductCell, Profit, ShipsCell, StateCell, StatePill, TagsCell, WaitWords } from '../_parts/cells'
import { RowLink } from '../_parts/RowLink'
import { SaveView } from '../_parts/SaveView'
import { NO_RIGHT, useBulk } from '../_parts/useBulk'
import { useWide } from '../_parts/useWide'
import { useOrders } from '../_shell/OrdersShell'
import * as act from '../_window/acts'
import { openOrder } from '../_window/orderDoor'
import { orderAddress } from '../_window/orderTabs'
import { changedOrder } from '../_window/useOrder'
import { useOrderActs } from '../_window/useOrderActs'
import s from '../_parts/lists.module.css'

type Cell = ICellRendererParams<AllOrdersRow>
/** From here on the total and the profit have a column each; below, the profit stands under the total. */
const WIDE = 1350
const still = { sortable: false, suppressHeaderMenuButton: true } as const
const HINTS = [{ keyLabel: 'J K', label: 'next and previous order' }, { keyLabel: 'Enter', label: 'open the order' }, { keyLabel: 'X', label: 'tick the order' }, { keyLabel: 'O', label: 'open it in Outbound' }, { keyLabel: `1–${ORDER_VIEWS.length}`, label: 'the views' }, { keyLabel: '/', label: 'search' }]
const SHORT_SORT: Record<OrderSort, string> = { newest: 'Newest', oldest: 'Oldest', ship_by: 'Ship by', total_high: 'Total ↓', total_low: 'Total ↑', buyer: 'Buyer' }
const yes = (label: string) => [{ value: 'true', label: `Only with ${label}` }, { value: 'false', label: `Only without ${label}` }]

/** The one thing a row needs now; a row that is done has none. The server holds its own ones; the three of this page ask their right here. */
function verbOf(row: AllOrdersRow, has: (right: string) => boolean): { id: string; label: string; held?: string } | null {
  const need = row.need?.verbs[0]
  if (need) return need
  const held = (...rights: string[]) => (rights.some(has) ? undefined : NO_RIGHT)
  // The order waits for somebody else (a packer reads "The buyer wants size M, not S"): one press must not make its parcel. The window still can.
  const waits = row.need && `${row.need.title}. ${row.need.short}. To ship it all the same, open the order.`
  if (row.ships === 'US' && row.state === 'TO_SHIP') { const verb = shipVerb(row.byHand); return { ...verb, held: verb.id === 'open_parcels' ? undefined : held('outbound.manage') ?? waits ?? undefined } }
  if (row.ships === 'US' && row.state === 'LABEL_READY') return { id: 'open_parcels', label: 'Open the label' }
  if (row.state === 'RETURNED') return { id: 'refund', label: 'Refund', held: held('orders.refund') }
  if (row.state === 'DELIVERED') return { id: 'review', label: 'Ask for review', held: held('reviews.manage', 'orders.edit') }
  return null
}

export function AllOrders() {
  const { authed, live, tick, refresh, has } = useOrders()
  const narrow = useNarrow()
  const now = useNow(30_000)
  const { toast } = useToast()
  const params = useSearchParams()
  const router = useRouter()
  const at = useMemo(() => readState(params ?? new URLSearchParams()), [params])
  const here = useRef(at)
  useEffect(() => { here.current = at }, [at])

  // ── The address is the state; it changes without asking the server for the page again ──
  const go = useCallback((change: Partial<Omit<AllState, 'filters'>> & { filters?: Partial<AllState['filters']> }) => {
    const was = here.current
    const next: AllState = { ...was, page: 1, ...change, filters: { ...was.filters, ...change.filters } }
    here.current = next
    const url = new URL(window.location.href)
    const query = new URLSearchParams(writeState(next))
    for (const key of ['order', 'section', 'parcel']) { const value = url.searchParams.get(key); if (value) query.set(key, value) }
    const words = query.toString()
    window.history.replaceState(null, '', `${url.pathname}${words ? `?${words}` : ''}`)
  }, [])

  const own = useOwnViews('/orders/views', authed, ORDER_VIEW_READER)
  const [picked, setPicked] = useState<string[] | null>(null)
  const seesMoney = has('financials.view')
  const columnsNow = useMemo(() => (picked ?? own.columns ?? SHOWN).filter((id) => seesMoney || !COLUMNS.find((one) => one.id === id)?.money), [picked, own.columns, seesMoney])
  const [phoneSize, setPhoneSize] = useState(50)
  const ask = askOf(narrow ? { ...at, page: 1, pageSize: 50 } : at, columnsNow)
  const read = useAnswer<AllOrdersView>(authed ? `/orders/all?${ask}${narrow && phoneSize > 50 ? `&pageSize=${phoneSize}` : ''}` : null, tick)
  const choices = useAnswer<OrderChoices>(authed ? '/orders/all/choices' : null, 0)
  const view = read.data
  const rows = useMemo(() => view?.rows ?? [], [view])
  const inTrash = at.view === 'trash'

  // ── The search follows a moment after the last key ──
  const [typed, setTyped] = useState(at.search)
  const box = useRef<HTMLInputElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const wide = useWide(sheet, WIDE)
  useEffect(() => { setTyped(at.search) }, [at.search])
  useEffect(() => {
    if (typed.trim() === at.search) return
    const timer = window.setTimeout(() => go({ search: typed.trim() }), 250)
    return () => window.clearTimeout(timer)
  }, [typed, at.search, go])

  // The total follows too, and is read as people write it: "12,5" is 12.50, "1.200" is 1200.
  const totalRange = useTypedRange({ min: readBound(at.filters.totalFrom), max: readBound(at.filters.totalTo) }, ({ min, max }) => go({ filters: { totalFrom: amountText(min), totalTo: amountText(max) } }))

  // ── The grid ──
  const list = useListGrid<AllOrdersRow>(box, useCallback((row: AllOrdersRow) => openOrder(row.id), []), (key, row) => {
    const view = /^\d$/.test(key) ? ORDER_VIEWS[Number(key) - 1] : undefined
    if (view) go({ view })
    else if (key === 'o' && row) router.push(orderHref('/fulfillment/outbound', row.id))
    else return false
    return true
  })
  const { ticked, setTicked, clear } = list
  useEffect(() => { clear(); setPhoneSize(50) }, [ask, clear])
  const acts = useOrderActs((order, tab, hint) => openOrder(order.id, tab, hint))
  const current = own.views.find((one) => sameQuery(one.query, writeState(at))) ?? null
  const offset = (at.page - 1) * at.pageSize
  usePublishOrderList(useMemo<OrderList | null>(() => (view ? { name: current?.name ?? (at.view === 'all' ? 'All orders' : ORDER_VIEW_LABELS[at.view]), page: 'All orders', rows: view.rows.map((row) => ({ id: row.id, ref: row.number, who: row.buyer ?? row.channelName })), offset: (view.page - 1) * view.pageSize, total: view.total } : null), [view, current, at.view]))

  const { run } = acts
  const press = useCallback(async (row: AllOrdersRow, verb: string, about?: string) => {
    if (verb !== 'review') { run(verb as never, row, about); return }
    const answer = await act.askReviews([row.id])
    if (answer.error !== null) toast(answer.error, 'danger', { duration: 8_000 })
    else { const { good, bad } = reviewWords(answer.data); if (good) toast(good, 'success'); if (bad) toast(bad, 'warning', { duration: 8_000 }) }
    changedOrder(row.id)
  }, [run, toast])
  const back = useCallback(async (row: AllOrdersRow) => {
    const answer = await act.fromTrash([row.id])
    if (answer.error !== null) toast(answer.error, 'danger', { duration: 8_000 })
    else toast(`${row.number} is back in All orders.`, 'success')
    changedOrder(row.id)
  }, [toast])
  const nowRef = useRef(now)
  nowRef.current = now
  const defs = useMemo<ColDef<AllOrdersRow>[]>(() => {
    const cell = (draw: (row: AllOrdersRow) => React.ReactNode) => ({ data }: Cell) => (data ? <>{draw(data)}</> : null)
    const words = (id: string, headerName: string, width: number, of: (row: AllOrdersRow) => string | null | undefined): ColDef<AllOrdersRow> => ({ ...still, colId: id, headerName, width, cellRenderer: cell((row) => of(row) ?? <span className="nds-cell-muted">—</span>) })
    const money = (id: string, headerName: string, of: (row: AllOrdersRow) => number | null | undefined): ColDef<AllOrdersRow> => ({ ...still, ...numericColumn, colId: id, headerName, width: 104, cellRenderer: cell((row) => { const value = of(row); return value == null ? <span className="nds-cell-muted">{NOT_KNOWN}</span> : euros(value) }) })
    const together = !wide && columnsNow.includes('total') && columnsNow.includes('profit')
    const all: Record<string, ColDef<AllOrdersRow>> = {
      order: { ...still, colId: 'order', headerName: 'Order', width: columnsNow.includes('state') ? 176 : 270, cellRenderer: cell((row) => <OrderCell row={row} now={nowRef.current} marks={!columnsNow.includes('state')} />) },
      items: { ...still, colId: 'items', headerName: 'Products', flex: 1.5, minWidth: wide ? 190 : 172, cellRenderer: cell((row) => <ProductCell row={row} />) },
      buyer: { ...still, colId: 'buyer', headerName: 'Buyer', flex: 1, minWidth: wide ? 120 : 112, cellRenderer: cell((row) => <BuyerCell row={row} />) },
      state: { ...still, colId: 'state', headerName: 'State', width: 144, cellRenderer: cell((row) => <StateCell row={row} />) },
      shipBy: { ...still, colId: 'shipBy', headerName: 'Ship by', width: 140, cellRenderer: cell((row) => <DueWords row={row} now={nowRef.current} />) },
      ships: { ...still, colId: 'ships', headerName: 'Who ships', width: wide ? 98 : 88, cellRenderer: cell((row) => <ShipsCell row={row} />) },
      total: together
        ? { ...still, ...numericColumn, colId: 'total', headerName: 'Total', width: 110, cellRenderer: cell((row) => <MoneyLines row={row} />) }
        : { ...still, ...numericColumn, colId: 'total', headerName: 'Total', width: 96, cellRenderer: cell((row) => totalWords(row)) },
      profit: { ...still, ...numericColumn, colId: 'profit', headerName: 'Profit', width: 94, cellRenderer: cell((row) => <Profit row={row} />) },
      tags: { ...still, colId: 'tags', headerName: 'Tags', ...(wide ? { flex: 0.5, minWidth: 104 } : { width: 84 }), cellRenderer: cell((row) => <TagsCell tags={row.tags} />) },
      vat: money('vat', 'VAT', (row) => row.money?.vat), fees: money('fees', 'Channel fees', (row) => row.money?.fees),
      tracking: words('tracking', 'Tracking number', 168, (row) => row.tracking?.number), invoice: words('invoice', 'Invoice', 116, (row) => row.invoice), country: words('country', 'Country', 116, (row) => row.country && countryWords(row.country)), account: words('account', 'Account', 150, (row) => row.account), warehouse: words('warehouse', 'Warehouse', 110, (row) => row.warehouse),
    }
    // The server sorts, over all pages: the grid only shows the arrow and hears the press.
    const sorted = (id: string): ColDef<AllOrdersRow> => (headOrders(id).length ? { ...all[id], sortable: true, comparator: () => 0, sortingOrder: [...headOrders(id), null], sort: headSort(id, at.sort) } : all[id])
    return [
      ...columnsNow.filter((id) => !(inTrash && id === 'shipBy') && !(together && id === 'profit')).map(sorted),
      actionsColumn<AllOrdersRow>({ primary: (row): never => {
        if (!row) return [] as never
        if (inTrash) return [{ id: 'back', label: 'Put back', ariaLabel: () => `Put back ${row.number}`, onClick: () => void back(row) }] as never
        const verb = verbOf(row, has)
        const about = row.need?.verbs[0]?.about
        return (verb ? [{ id: verb.id, label: verb.label, disabled: () => verb.held ?? null, ariaLabel: () => `${verb.label}: ${row.number}`, onClick: () => void press(row, verb.id, about) } satisfies RowVerb<AllOrdersRow>] : []) as never
      } }),
    ]
  }, [columnsNow, wide, inTrash, press, back, at.sort, has])
  const onSortChanged = useCallback((event: { api: GridApi<AllOrdersRow>; source?: string }) => {
    if (event.source === 'uiColumnSorted') go({ sort: sortOfHeads(event.api.getColumnState()) })
  }, [go])

  // ── Filters ──
  const listOf = (key: FilterKey) => at.filters[key].split(',').filter(Boolean)
  const many = (key: FilterKey, label: string, options: Array<{ id: string; label: string; count: number }> | undefined, wide = false): FilterDimension => ({ key, label, kind: 'multiselect', wide, options: (options ?? []).map((one) => ({ value: one.id, label: one.label, count: one.count })), value: listOf(key), onChange: (next) => go({ filters: { [key]: next.join(',') } }), heldReason: options ? null : 'The list is read…' })
  const pick = (key: FilterKey, label: string, options: Array<{ value: string; label: string }>): FilterDimension => ({ key, label, kind: 'select', options, value: at.filters[key], placeholder: 'Any', onChange: (next) => go({ filters: { [key]: next } }) })
  const f = at.filters
  const dims: FilterDimension[] = [
    many('channel', 'Channel', choices.data?.channels), many('country', 'Country', choices.data?.countries.map((one) => ({ ...one, label: countryWords(one.id) }))),
    pick('ships', 'Who ships', [{ value: 'US', label: 'We ship' }, { value: 'AMAZON', label: 'Amazon ships' }]), many('tags', 'Tag', choices.data?.tags),
  ]
  const more: FilterDimension[] = [
    { key: 'day', label: 'Ordered', kind: 'dateRange', from: f.dateFrom, to: f.dateTo, onChange: (dateFrom, dateTo) => go({ filters: { dateFrom, dateTo } }) }, { key: 'total', label: 'Total', kind: 'range', unit: '€', ...totalRange },
    pick('orderType', 'Kind', [{ value: 'PRIME', label: 'Prime' }, { value: 'BUSINESS', label: 'Business buyer' }]), pick('hasReturn', 'Return', yes('an open return')), pick('hasRefund', 'Refund', yes('a refund')),
    { key: 'awaitingPrice', label: 'Waiting for the price', kind: 'toggle', value: f.awaitingPrice === 'true', onChange: (on) => go({ filters: { awaitingPrice: on ? 'true' : '' } }) },
    { key: 'reviewEligible', label: 'Can be asked for a review', kind: 'toggle', value: f.reviewEligible === 'true', onChange: (on) => go({ filters: { reviewEligible: on ? 'true' : '' } }) },
  ]
  const active = filtersOn(at)
  const [custom, setCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const save = async (ids: readonly string[] = []) => {
    setSaving(true)
    const file = await saveOrdersFile(`/orders/all/export.csv?${fileOf(at, columnsNow, ids)}`, 'orders.csv')
    setSaving(false)
    if (file.problem) toast(`The file was not made. ${file.problem}`, 'danger', { duration: 8_000 })
    else toast(file.cut ? 'Saved, but only the first 10,000 orders fit in one file. Take a shorter time for the rest.' : `${file.rows === null ? 'The orders are' : `${plural(file.rows, 'order')} ${file.rows === 1 ? 'is' : 'are'}`} in the file.`, file.cut ? 'warning' : 'success', { duration: file.cut ? 10_000 : 5_000 })
  }
  const bulk = useBulk({ ids: ticked, rows, kind: inTrash ? 'trash' : 'all', narrow, clear, onExport: () => void save(ticked) })
  const exportHeld = !has('orders.export') ? 'You do not have the right to export. Ask the owner.' : saving ? 'Making the file…' : view && view.total === 0 ? 'There is no row to export' : null

  const counts = new Map(view?.views.map((one) => [one.id, one.count]))
  const chips = (
    <div className={s.views} role="group" aria-label="Views">
      {ORDER_VIEWS.map((id: OrderView) => <FilterChip key={id} pressed={!current && at.view === id} count={counts.has(id) ? counts.get(id)!.toLocaleString('en-GB') : '…'} onClick={() => go({ view: id })}>{ORDER_VIEW_LABELS[id]}</FilterChip>)}
      {own.views.map((one) => <FilterChip key={one.id} pressed={current?.id === one.id} onClick={() => { const next = readState(new URLSearchParams(one.query)); if (one.columns) setPicked(one.columns); go(current?.id === one.id ? START : next) }}>{one.name}</FilterChip>)}
      {inTrash ? <span className={`${s.push} ${s.live}`}>An order stays here until you put it back. “Delete for good” takes only orders older than 7 years, with an invoice 11.</span>
        : !narrow && <SaveView own={own} query={writeState(at)} columns={columnsNow} current={current} onGone={() => go(START)} held={active || at.search || at.sort !== 'newest' ? null : 'Choose a filter, a search or a sort first'} />}
    </div>
  )
  const search = <Input ref={box} size={narrow ? 'md' : 'sm'} type="search" leadingIcon={<Search size={14} aria-hidden />} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={narrow ? 'Order, buyer or SKU' : 'Order, buyer, SKU or tracking'} aria-label="Search all orders" />
  const bar = (
    <FilterBar
      layout="chips" dimensions={dims} more={{ dimensions: more }} activeCount={active} onClear={active ? () => go(withoutFilters(at)) : undefined}
      sort={{ options: ORDER_SORTS.map((id) => ({ value: id, label: ORDER_SORT_LABELS[id], short: SHORT_SORT[id] })), value: at.sort, onChange: (next) => go({ sort: next as OrderSort }) }}
    />
  )
  // A filter of an old link that no control draws stays in sight, and one press takes it off.
  const odd = (['customerEmail', 'marketplace', 'reviewStatus'] as const).filter((key) => f[key]).map((key) => <FilterChip key={key} pressed aria-label={`Take the filter ${f[key]} off`} onClick={() => go({ filters: { [key]: '' } })}>{`${{ customerEmail: 'Buyer', marketplace: 'Market', reviewStatus: 'Review request' }[key]}: ${key === 'reviewStatus' ? f[key].toLowerCase().replace(/,/g, ', ') : f[key]}`} ×</FilterChip>)

  let nothing: React.ReactNode = null
  if (!view) nothing = read.error ? <EmptyState title={read.noRight ? 'You cannot see orders' : 'The orders could not be read'} description={read.noRight ? 'Ask an owner for the right to see orders.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} /> : null
  else if (view.total === 0) nothing = active || at.search
    ? <EmptyState title="No order matches" description={at.search ? `No order has “${at.search}”${active ? ' with these filters' : ''}.` : 'Take a filter off.'} action={<Button onClick={() => { setTyped(''); go(withoutFilters(at)) }}>Clear</Button>} />
    : <EmptyState title={at.view === 'trash' ? 'The trash is empty' : at.view === 'no_invoice' ? 'No invoice is missing' : at.view === 'all' ? 'No order yet' : 'Nothing here'} description={at.view === 'all' ? 'The first order of a channel comes by itself.' : 'No order stands in this view now.'} action={at.view === 'all' ? undefined : <Button onClick={() => go({ view: 'all' })}>See all orders</Button>} />

  return (
    <AreaPage title="All orders" actions={<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} />}>
      <div ref={sheet} className={s.page} data-orders-fill="">
        <div className={s.above}>
          {chips}
          {read.error && view && <Banner tone="warning" title={`Not read since ${read.at ? clockWords(read.at) : 'the start'}`} action={<Button size="sm" onClick={read.again}>Read again</Button>}>{read.error}</Banner>}
          {odd.length > 0 && <div className={s.chips}>{odd}</div>}
          {narrow && bar}
        </div>
        {narrow ? (
          <div className={`${s.cards} ${s.numbers}`}>
            <GridCardList<AllOrdersRow>
              label="All orders" rows={view ? rows : read.error ? [] : null} rowId={(row) => row.id} hrefOf={(row) => orderAddress(row.id)} linkAs={RowLink} photo={(row) => ({ src: row.lines[0]?.image ?? null })} state={nothing ?? undefined}
              columns={['order', 'state', 'items', 'waits', 'buyer', 'due', 'total', 'act'].map((colId) => ({ colId, headerName: { order: 'Order', state: 'State', items: 'Product', waits: 'Waits', buyer: 'Buyer', due: 'Ship by', total: 'Total', act: 'Action' }[colId], valueGetter: colId === 'order' ? (p) => p.data?.number ?? '' : undefined }))}
              fields={{
                order: { role: 'title', draw: (row) => row.number },
                state: { role: 'aside', draw: (row) => <StatePill row={row} /> },
                items: { role: 'subtitle', draw: (row) => <span className={s.wrap}>{productWords(row.lines[0])}{row.lines[0] && <> · <b>{pieceWords(row.lines[0])}</b></>} {moreLinesWords(row)}</span> },
                waits: { role: 'field', draw: (row) => (row.state === 'TO_SHIP' && row.need ? <WaitWords row={row} whole /> : null) },
                buyer: { role: 'field', draw: (row) => <span className={s.tags}><ChannelMark channel={row.channel} market={row.market} /> {row.buyer ?? NOT_KNOWN}</span> },
                due: { role: 'field', draw: (row) => <DueWords row={row} now={now} /> },
                total: { role: 'field', draw: (row) => <span>{totalWords(row)}{row.money !== undefined && <> · profit <Profit row={row} /></>}</span> },
                act: { role: 'footer', draw: (row) => { const verb = inTrash ? null : verbOf(row, has); return <span className={s.cardBtns}>{inTrash ? <Button touch onClick={() => void back(row)}>Put back</Button> : verb && <Button touch heldReason={verb.held ?? null} onClick={() => void press(row, verb.id, row.need?.verbs[0]?.about)}>{verb.label}</Button>}<Button touch onClick={() => openOrder(row.id)}>Open</Button></span> } },
              }}
              count={view ? <><b>{view.total.toLocaleString('en-GB')}</b> orders</> : undefined} meta={<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error} reading={read.reading} />} search={search} touch
              selection={{ selected: ticked, onChange: (ids) => setTicked([...ids]), actions: bulk.buttons }}
              more={view && rows.length < view.total && phoneSize < 200 ? { label: 'Show 50 more', onMore: () => setPhoneSize((n) => n + 50), held: read.reading ? 'Reading…' : null } : null}
            />
          </div>
        ) : (
          <GridCard
            dock className={s.card}
            toolbar={ticked.length ? <GridToolbar count={`${ticked.length} ticked`}><GridSelectionActions>{bulk.buttons}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions></GridToolbar> : (
              <GridToolbar right={<><Button size="sm" onClick={() => setCustom(true)}><SlidersHorizontal size={13} aria-hidden /> Customise</Button><Button size="sm" heldReason={exportHeld} onClick={() => void save()}><Download size={13} aria-hidden /> Export</Button></>}>
                <GridSearchSlot compact>{search}</GridSearchSlot>{bar}
              </GridToolbar>
            )}
            footer={<AreaGridFooter offset={offset} pageSize={at.pageSize} total={view?.total ?? null} onPage={(first) => go({ page: Math.floor(first / at.pageSize) + 1 })} onPageSize={(size) => go({ pageSize: size })} hints={HINTS} />}
          >
            {nothing ? <div className={s.state}>{nothing}</div> : (
              <NexusGrid<AllOrdersRow>
                key={`${wide}${columnsNow.join()}`} fill rows="media" rowData={view ? rows : undefined} loading={!view || read.old} getRowId={ROW_ID} columnDefs={defs} rowSelection={SELECTION} suppressCellFocus={false} onSortChanged={onSortChanged}
                {...list.on}
              />
            )}
          </GridCard>
        )}
      </div>
      {custom && (
        <PreferencesModal
          open onClose={() => setCustom(false)} title="Customise this list" allColumns={COLUMNS.filter((one) => seesMoney || !one.money).map((one) => ({ key: one.id, label: one.label, ...(one.id === 'order' ? { alwaysShown: true } : {}) }))} defaultVisible={SHOWN}
          value={{ ...PREFERENCES_DEFAULTS, visibleColumns: columnsNow, pageSize: at.pageSize }} pageSizeChoices={[25, 50, 100, 200]} sortFieldOptions={[]} showSticky={false}
          onConfirm={(next) => { setCustom(false); setPicked(null); if (next.pageSize !== at.pageSize) go({ pageSize: next.pageSize }); void own.saveColumns(next.visibleColumns).then((wrong) => { if (wrong) toast(`Your columns were not kept. ${wrong}`, 'danger') }) }}
        />
      )}
      {acts.windows}
      {bulk.windows}
    </AreaPage>
  )
}
const ROW_ID = (p: { data: AllOrdersRow }) => p.data.id
const SELECTION = gridSelection<AllOrdersRow>({ selectAll: 'currentPage' })
