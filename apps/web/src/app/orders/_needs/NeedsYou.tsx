'use client'

/**
 * Orders › Needs you: only the orders that wait for a person, each with its reason in words and the button that solves it. An
 * empty list = nothing to do. Plain shipping stays in Outbound (the bar on top leads there). A row that a press solved leaves at
 * once; when the server says no, it is back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PackageOpen, RotateCw, Search } from 'lucide-react'
import { WENT_CHIP } from '@nexus/shared/order-needs'
import type { NeedsYouView, OrderRow } from '@nexus/shared/orders'
import { Banner, EmptyState, useNarrow, type MenuItemDef } from '@/design-system/components'
import { actionsColumn, GridCard, GridSearchSlot, GridSelectionActions, GridSheetFooter, gridSelection, NexusGrid, numericColumn, type ColDef, type ICellRendererParams, type RowVerb } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar, LiveNote } from '@/design-system/patterns'
import { Button, FilterChip, Input, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { usePageKeys } from '@/lib/page-keys'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { outboundHref } from '../../fulfillment/outbound/_lib/outboundRoutes'
import { usePublishOrderList, type OrderList } from '../../fulfillment/outbound/_lib/orderList'
import { clockWords } from '../../insights/_lib/words'
import { useNow } from '../../messages/_lib/useNow'
import { ChannelMark } from '../../messages/_parts/ChannelMark'
import { ordersHref } from '../_lib/ordersRoutes'
import { useListGrid } from '../_lib/usePageKeys'
import { holdAfter, moreLinesWords, pieceWords, plural, productWords, rowHas, totalWords } from '../_lib/words'
import { BuyerCell, DueLines, DueWords, MoneyLines, OrderCell, ProductCell, WhyCell } from '../_parts/cells'
import { RowLink } from '../_parts/RowLink'
import { useBulk } from '../_parts/useBulk'
import { useWide } from '../_parts/useWide'
import { useOrders } from '../_shell/OrdersShell'
import { openOrder } from '../_window/orderDoor'
import { orderAddress } from '../_window/orderTabs'
import { LabelsWindow, type LabelOrder } from '../_window/LabelsWindow'
import { useOrderActs } from '../_window/useOrderActs'
import { NotTaken } from './NotTaken'
import s from '../_parts/lists.module.css'

/** From here on the sum has a column of its own; below, it stands under the buyer. */
const WIDE = 1330
const still = { sortable: false, suppressHeaderMenuButton: true } as const
type Cell = ICellRendererParams<OrderRow>
const HINTS = [{ keyLabel: 'J K', label: 'next and previous order' }, { keyLabel: 'Enter', label: 'open the order' }, { keyLabel: 'X', label: 'tick the order' }, { keyLabel: '/', label: 'search' }]
const NOT_READ: Record<string, string> = { stock: 'The stock could not be read. No order is called ready, and none is said to miss a size, until it can.' }

/** The bar over the list: what leaves today. "Print labels" makes the parcels, says the price of all, and buys after a yes. */
export function ShipBar({ view, narrow, onPrint, held }: { view: Pick<NeedsYouView, 'top'>; narrow: boolean; onPrint: () => void; held: string | null }) {
  const { today, late, canGo } = view.top
  const size = narrow ? 'md' as const : 'sm' as const
  const rest = canGo === null ? 'The stock could not be read, so nobody knows how many can go now.' : `${canGo.count === 0 ? 'None' : canGo.count} can go now.${canGo.ask ? ` ${canGo.ask} more ${canGo.ask === 1 ? 'waits' : 'wait'} for you first.` : ''}`
  if (today === 0 && !canGo?.count) return null
  return (
    <div className={s.ship}>
      <PackageOpen size={18} aria-hidden />
      <span className={s.shipWords}><b>{today === 0 ? 'No order must leave today.' : `${plural(today, 'order')} to ship today.`}</b> {rest}</span>
      {late > 0 && <Pill tone="danger" dot size="sm">{late === 1 ? '1 is late' : `${late} are late`}</Pill>}
      <span className={s.btns}>
        <Button size={size} touch={narrow} asChild><Link href={outboundHref('shipQueue')}>{narrow ? 'Ship queue' : 'Open the ship queue'}</Link></Button>
        {!!canGo?.count && <Button size={size} touch={narrow} variant="primary" heldReason={held} onClick={onPrint}>Print {plural(canGo.count, 'label')}</Button>}
      </span>
    </div>
  )
}

export function NeedsYou() {
  const { needs, live, refresh, authed, has } = useOrders()
  const [labels, setLabels] = useState<LabelOrder[] | null>(null)
  const narrow = useNarrow()
  const now = useNow(30_000)
  const search = useSearchParams()
  const [chip, setChip] = useState<string | null>(() => search?.get('chip') ?? null)
  const [typed, setTyped] = useState(() => search?.get('search') ?? '')
  const box = useRef<HTMLInputElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const wide = useWide(sheet, WIDE)
  const list = useListGrid<OrderRow>(box, useCallback((row: OrderRow) => openOrder(row.id), []))
  usePageKeys(narrow ? null : HINTS)
  const { ticked, setTicked, clear } = list
  const view = needs.data
  const acts = useOrderActs((order, tab, hint) => openOrder(order.id, tab, hint))

  const all = useMemo(() => view?.rows ?? [], [view])
  // The old ones that went out after a cancel here stand as one line; a press on it, or a search, shows them one by one.
  const rows = useMemo(() => all.filter((row) => (chip ? row.need?.chip === chip : !!typed.trim() || row.need?.chip !== WENT_CHIP) && rowHas(row, typed)), [all, chip, typed])
  const chipName = view?.chips.find((one) => one.id === chip)?.label
  usePublishOrderList(useMemo<OrderList | null>(() => (view ? { name: chipName ?? 'Needs you', page: 'Orders', rows: rows.map((row) => ({ id: row.id, ref: row.number, who: row.buyer ?? row.channelName })) } : null), [view, rows, chipName]))

  const { press } = acts
  const verbsOf = useCallback((row: OrderRow): RowVerb<OrderRow>[] => (row.need?.verbs ?? []).slice(0, 2).map((verb, i) => ({
    id: verb.id, label: verb.label, tone: i === 0 ? 'primary' : undefined, ariaLabel: () => `${verb.label}: ${row.number}`, disabled: () => verb.held ?? null, onClick: () => press(verb, row),
  })), [press])
  // Two buttons fit into a row; "Hold" (or "Release") as a third one stands behind the ⋯ of its row.
  const moreOf = useCallback((row: OrderRow): MenuItemDef[] => holdAfter(row).map((verb) => ({ id: verb.id, label: verb.label, disabled: !!verb.held, description: verb.held, onSelect: () => press(verb, row) })), [press])
  const nowRef = useRef(now)
  nowRef.current = now
  const columns = useMemo<ColDef<OrderRow>[]>(() => {
    const cell = (draw: (row: OrderRow) => React.ReactNode) => ({ data }: Cell) => (data ? <>{draw(data)}</> : null)
    return [
      { ...still, colId: 'why', headerName: 'Why it waits', flex: 1.9, minWidth: 284, cellRenderer: cell((row) => <WhyCell row={row} />) },
      { ...still, colId: 'items', headerName: 'Products', flex: 1.4, minWidth: 196, cellRenderer: cell((row) => <ProductCell row={row} />) },
      { ...still, colId: 'order', headerName: 'Order', width: 178, cellRenderer: cell((row) => <OrderCell row={row} now={nowRef.current} />) },
      { ...still, colId: 'buyer', headerName: 'Buyer', flex: 1, minWidth: 130, cellRenderer: cell((row) => <BuyerCell row={row} total={!wide} />) },
      { ...still, colId: 'due', headerName: 'Ship by', width: 146, cellRenderer: cell((row) => <DueLines row={row} now={nowRef.current} />) },
      ...(wide ? [{ ...still, ...numericColumn, colId: 'money', headerName: 'Total', width: 116, cellRenderer: cell((row) => <MoneyLines row={row} />) }] : []),
      actionsColumn<OrderRow>({ primary: (row) => (row ? verbsOf(row) as never : []), items: (row) => (row ? moreOf(row) : []), menuLabel: (row) => `More for ${row.number}` }),
    ]
  }, [verbsOf, moreOf, wide])

  const bulk = useBulk({ ids: ticked, rows: all, clear, narrow })
  const searchBox = <Input ref={box} size={narrow ? 'md' : 'sm'} type="search" leadingIcon={<Search size={14} aria-hidden />} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Order, buyer or SKU" aria-label="Search the orders that wait" />
  const wentCount = view?.went ?? 0
  // Orders that are not in Nexus at all: no row of the list, each one a card above it.
  const notTaken = view?.notTaken ?? []
  const plain = view ? view.count - notTaken.length - (wentCount ? 1 : 0) : 0
  const total = view ? plain + view.others : 0
  // The last one of that group is answered: the whole list again, not an empty one.
  useEffect(() => { if (view && !view.went) setChip((now) => (now === WENT_CHIP ? null : now)) }, [view])
  const chips = view && (total > 0 || !!chip) && (
    <div className={s.chips} role="group" aria-label="Show one reason">
      <FilterChip pressed={!chip} count={total} onClick={() => setChip(null)}>All</FilterChip>
      {view.chips.filter((one) => one.id !== WENT_CHIP || chip === WENT_CHIP).map((one) => <FilterChip key={one.id} pressed={chip === one.id} count={one.count} onClick={() => setChip(chip === one.id ? null : one.id)}>{one.label}</FilterChip>)}
    </div>
  )
  const others = view?.others ? `${plural(view.others, 'order')} at the end ${view.others === 1 ? 'waits' : 'wait'} for the buyer, the channel or a time` : ''
  const words = !view ? 'Reading…' : !chip && !typed.trim() ? [plural(plain, 'order'), others].filter(Boolean).join(' · ') : `${rows.length} of ${plural(all.length, 'order')}`

  let nothing: React.ReactNode = null
  if (!view) nothing = needs.error ? <EmptyState title={needs.noRight ? 'You cannot see orders' : 'The orders could not be read'} description={needs.noRight ? 'Ask an owner for the right to see orders.' : needs.error} action={needs.noRight ? undefined : <Button variant="primary" onClick={needs.again}><RotateCw size={14} aria-hidden />Try again</Button>} /> : null
  else if (total === 0 && !chip && !typed.trim()) nothing = <EmptyState title={wentCount || notTaken.length ? 'No other order waits for you' : 'No order waits for you'} description={view.top.today ? `${plural(view.top.today, 'order')} to ship today ${view.top.today === 1 ? 'stands' : 'stand'} in Outbound.` : 'Nothing to do here. A new order that gets stuck comes by itself.'} action={<Button asChild><Link href={view.top.today ? outboundHref('shipQueue') : ordersHref('all')}>{view.top.today ? 'Open the ship queue' : 'See all orders'}</Link></Button>} />
  else if (rows.length === 0) nothing = <EmptyState title="No order matches" description={typed ? `Nothing with “${typed}” waits. All orders can have it.` : 'Nothing waits for this reason now.'} action={<Button onClick={() => { setTyped(''); setChip(null) }}>Show all that wait</Button>} />

  return (
    <AreaPage title="Needs you" actions={<LiveNote updatedAt={needs.at} live={live} pollSeconds={60} failed={!!needs.error && !!view} reading={needs.reading} onRefresh={refresh} />}>
      <div ref={sheet} className={s.page} data-orders-fill="">
        <div className={s.above}>
          {view ? <ShipBar view={view} narrow={narrow} onPrint={() => setLabels(view.top.canGo!.orders.map((one) => ({ id: one.id, number: one.number, who: one.buyer })))} held={has('outbound.manage') ? null : 'You do not have the right to print labels. Ask the owner.'} /> : authed && !needs.error ? <Skeleton height={46} radius={12} /> : null}
          {needs.error && view && <Banner tone="warning" title={`Not read since ${needs.at ? clockWords(needs.at) : 'the start'}`} action={<Button size="sm" onClick={needs.again}>Read again</Button>}>{needs.error}</Banner>}
          {view?.notRead.map((part) => <Banner key={part} tone="warning" title="A part could not be read">{NOT_READ[part] ?? `${part} could not be read.`}</Banner>)}
          {!chip && !typed.trim() && <NotTaken rows={notTaken} now={now} narrow={narrow} held={has('orders.edit') ? null : 'You do not have the right for this. Ask the owner.'} onChanged={refresh} />}
          {wentCount > 0 && chip !== WENT_CHIP && (
            <Banner tone="warning" title={`Cancelled here, shipped on the channel: ${wentCount}`} action={<Button size={narrow ? 'md' : 'sm'} touch={narrow} onClick={() => setChip(WENT_CHIP)}>Show {wentCount === 1 ? 'it' : 'them'}</Button>}>
              Look at each order on its channel, then say what you saw. The newest stands first.
            </Banner>
          )}
          {narrow && chips}
        </div>
        {narrow ? (
          <div className={s.cards}>
            <GridCardList<OrderRow>
              label="Orders that need you" rows={view ? rows : needs.error ? [] : null} rowId={(row) => row.id} hrefOf={(row) => orderAddress(row.id)} linkAs={RowLink} photo={(row) => ({ src: row.lines[0]?.image ?? null })} state={nothing ?? undefined}
              columns={[{ colId: 'why', headerName: 'Why', valueGetter: (p) => p.data?.need?.title ?? p.data?.number ?? '' }, { colId: 'due', headerName: 'Ship by' }, { colId: 'short', headerName: 'More' }, { colId: 'items', headerName: 'Product' }, { colId: 'buyer', headerName: 'Buyer' }, { colId: 'act', headerName: 'Action' }]}
              fields={{
                why: { role: 'title', draw: (row) => row.need?.title ?? row.number },
                due: { role: 'aside', draw: (row) => <DueWords row={row} now={now} /> },
                short: { role: 'subtitle', draw: (row) => <span className={s.wrap}>{row.need?.short}</span> },
                items: { role: 'field', draw: (row) => <span>{productWords(row.lines[0])}{row.lines[0] && <> · <b>{pieceWords(row.lines[0])}</b></>} {moreLinesWords(row)}</span> },
                buyer: { role: 'field', draw: (row) => <span className={s.tags}><ChannelMark channel={row.channel} market={row.market} /> {[row.buyer, totalWords(row)].filter(Boolean).join(' · ')}</span> },
                act: { role: 'footer', draw: (row) => { const verbs = [...(row.need?.verbs ?? []).slice(0, 2), ...holdAfter(row)]; return verbs.length ? <span className={s.cardBtns}>{verbs.map((verb, i) => <Button key={verb.id} touch variant={i === 0 ? 'primary' : 'secondary'} heldReason={verb.held ?? (acts.busy ? 'One moment…' : null)} aria-label={`${verb.label}: ${row.number}`} onClick={() => press(verb, row)}>{verb.label}</Button>)}</span> : <Button touch onClick={() => openOrder(row.id)}>Open</Button> } },
              }}
              count={view ? <><b>{rows.length}</b> {rows.length === 1 ? 'order waits' : 'orders wait'} for you</> : undefined}
              meta={<LiveNote updatedAt={needs.at} live={live} pollSeconds={60} failed={!!needs.error} reading={needs.reading} />} search={searchBox} touch
              selection={{ selected: ticked, onChange: (ids) => setTicked([...ids]), actions: bulk.buttons }}
            />
          </div>
        ) : (
          <GridCard
            dock className={s.card}
            toolbar={ticked.length ? (
              <GridToolbar count={`${ticked.length} ticked`}><GridSelectionActions>{bulk.buttons}<Button size="sm" variant="link" onClick={clear}>Clear</Button></GridSelectionActions></GridToolbar>
            ) : <GridToolbar right={<GridSearchSlot compact>{searchBox}</GridSearchSlot>}>{chips}</GridToolbar>}
            footer={<GridSheetFooter count={words} hints={HINTS} />}
          >
            {nothing ? <div className={s.state}>{nothing}</div> : (
              <NexusGrid<OrderRow>
                fill rows="media" rowData={view ? rows : undefined} loading={!view} getRowId={ROW_ID} columnDefs={columns} rowSelection={SELECTION} suppressCellFocus={false}
                {...list.on}
              />
            )}
          </GridCard>
        )}
      </div>
      {acts.windows}
      {bulk.windows}
      {labels && <LabelsWindow orders={labels} onClose={() => setLabels(null)} />}
    </AreaPage>
  )
}
const ROW_ID = (p: { data: OrderRow }) => p.data.id
const SELECTION = gridSelection<OrderRow>({ selectAll: 'currentPage' })
