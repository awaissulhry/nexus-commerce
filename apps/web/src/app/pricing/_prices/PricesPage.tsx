'use client'

/**
 * Pricing › Prices: every price of every size on every market, why it is so and what is left of it. Chips "Needs action" on top,
 * one table under them: press a price to change it, press its reason to see why. On a phone: one card for each product.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { BadgePercent, CheckCircle2, Pencil, Search, Send } from 'lucide-react'
import {
  GridCard, GridDensityProvider, GridSelectionActions, GridSheetFooter, NexusGrid, SelectionLabel, useGridState,
  type ColDef, type ColGroupDef, type GridApi, type GridDensityName, type ICellRendererParams, type IRowNode,
} from '@/design-system/grid'
import { Banner, EmptyState } from '@/design-system/components'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, FilterChip, InfoTip, Input } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { typeName } from '@/lib/type-name'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePageKeys } from '@/lib/page-keys'
import { AreaPage } from '../../fulfillment/_area/AreaShell'
import { AreaToolbarEnd } from '../../fulfillment/_ui/AreaToolbarEnd'
import { RowIdentity } from '../../fulfillment/_ui/table/RowIdentity'
import { childRowSelection, useChildRows } from '../../fulfillment/_ui/table/useChildRows'
import { useKeys } from '../../insights/_parts/useKeys'
import { BulkEditDialog } from '../../products/[id]/edit/_studio/matrix/bulk/BulkEditDialog'
import type { BulkEditSource } from '../../products/[id]/edit/_studio/matrix/bulk/types'
import type { Need, PriceColumn, PriceLineAsk, PriceSize, Yes } from '../_lib/answers'
import { at, command, saveCosts, saveFile, saveLimits } from '../_lib/api'
import {
  busySize, cellOf, listingsOf, most, nameOfSize, openEdits, placeName, rowsOf, rowWords, sizesOf, withEdits, withLimits,
  type Edits, type FamilyRow, type GridRow, type TypedLimit,
} from '../_lib/model'
import { clock, many, money, shortTitle, signOf, today } from '../_lib/words'
import { useOffer, useProblem } from '../_shell/messages'
import { usePricingArea } from '../_shell/PricingShell'
import { useQuestion } from '../_shell/useQuestion'
import { OfferWindow } from '../_sales/OfferWindow'
import type { PickedProduct } from '../_sales/ProductPicker'
import { useAbove } from '../_shell/useAbove'
import { PricesContext, TypingStore, usePrices, type Limit, type PricesApi } from './ctx'
import { editSource } from './editSource'
import { LimitCell, limitKeys } from './LimitCell'
import { PhonePrices } from './PhonePrices'
import { PriceCell, priceKeys } from './PriceCell'
import { usePriceRows } from './usePriceRows'
import { useSavePrices } from './useSavePrices'
import { WhyPanel } from './WhyPanel'
import s from './prices.module.css'

export const NEEDS: ReadonlyArray<{ id: Need; label: string; tone: 'danger' | 'warning'; help: string }> = [
  { id: 'LOST', label: 'Lost Buy Box', tone: 'danger', help: 'Another seller has the Buy Box of these prices on Amazon' },
  { id: 'UNDER', label: 'Under the floor', tone: 'danger', help: 'These prices leave less than the smallest margin, or lose money' },
  { id: 'LOW', label: 'Low margin', tone: 'warning', help: 'These prices leave less than 20 %' },
  { id: 'WRONG', label: 'Wrong on the channel', tone: 'danger', help: 'The channel shows another price than Nexus' },
  { id: 'NO_COST', label: 'No cost', tone: 'warning', help: 'Sizes without a cost: their margin is not known' },
  { id: 'SALE_ENDED', label: 'Sale ended', tone: 'warning', help: 'The sale is over, the price of before is not back' },
  { id: 'SALE_HIGH', label: 'Sale too high', tone: 'warning', help: 'The sale price is not lower than the price without a sale: end the sale, or change the price' },
  { id: 'REFUSED', label: 'Refused', tone: 'danger', help: 'The channel did not take these prices' },
]
const KEYS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'Enter', label: 'Type a price' }, { keyLabel: 'Esc', label: 'Leave it' }, { keyLabel: 'w', label: 'Why this price' }, { keyLabel: 'n', label: 'New sale' }]
const SELECTION = childRowSelection<GridRow>({ selectAll: 'currentPage' })
/** A product needs two lines, and a size with something to do too; a size that is like its product needs one. */
const heights = (two: number, one: number) => (p: { data?: GridRow }) => (p.data && (p.data.kind === 'family' || busySize(p.data.size)) ? two : one)
const ROW_HEIGHT = { compact: heights(44, 28), cozy: heights(52, 38), spacious: heights(60, 44) }
const FLUSH = { padding: 0, overflow: 'visible' } as const
const NUMBER = { paddingLeft: 0, paddingRight: 8, overflow: 'visible' } as const
const LIMIT_FIELD = { floor: 'minPrice', ceiling: 'maxPrice', master: 'basePrice' } as const
const LIMIT_NAME: Record<Limit, string> = { cost: 'cost', floor: 'floor', ceiling: 'ceiling', master: 'master price' }

function ProductCell({ data }: ICellRendererParams<GridRow>) {
  const api = usePrices()
  if (!data) return null
  if (data.kind === 'size') return <span className={s.sizeRow}><span className={s.sizeName}>{nameOfSize(data.size)}</span><span className={s.sizeSub}>{data.size.sold} sold in 30 d</span></span>
  const { row } = data
  const first = [...api.columns.keys()].find((k) => row.sizes.some((z) => z.cells[k])) ?? [...api.columns.keys()][0]
  return (
    <span className={s.nameCell} style={{ display: 'contents' }}>
      <RowIdentity tree={api.tree} row={data as GridRow} image={row.photo}
        title={<Button variant="quiet" inline tabIndex={-1} className={s.name} title={`${row.name}${row.colour ? `, ${row.colour}` : ''}`} onClick={(e) => { e.stopPropagation(); if (first) api.why(data, first) }}>{shortTitle(row.name)}</Button>}
        sub={<span className={s.nameSub}>{row.colour ? `${row.colour} · ` : ''}{many(data.sizes.length, 'size')}</span>} />
    </span>
  )
}

/** Products are sorted, their sizes stay under them in their own order. */
function sortBy(value: (row: FamilyRow['row']) => string | number | null) {
  return (_a: unknown, _b: unknown, x: IRowNode<GridRow>, y: IRowNode<GridRow>, down: boolean): number => {
    const a = x.data!, b = y.data!, turn = down ? -1 : 1
    if (a.row === b.row) {
      const rank = (r: GridRow) => (r.kind === 'family' ? -1 : a.row.sizes.findIndex((z) => z.productId === r.size.productId))
      return (rank(a) - rank(b)) * turn
    }
    const va = value(a.row), vb = value(b.row)
    if (va === null || vb === null) { if (va !== vb) return (va === null ? 1 : -1) * turn } else { const d = typeof va === 'string' ? va.localeCompare(String(vb)) : va - (vb as number); if (d) return d }
    return a.row.key < b.row.key ? -1 : 1
  }
}
const oneOf = (values: Array<number | null | undefined>) => most(values.filter((v): v is number => typeof v === 'number')) ?? null

interface PageView { columns?: string[]; density?: GridDensityName; channels?: string[]; types?: string[]; why?: string[] }

export function PricesPage() {
  const params = useSearchParams(), router = useRouter()
  const { narrow, ready, tick, refresh, live, heldEdit, heldCosts, setCounts } = usePricingArea()
  const offer = useOffer(), problem = useProblem()
  const question = useQuestion(narrow), above = useAbove()
  const savePrice = useSavePrices(question.ask)
  const read = usePriceRows(tick, ready)
  const { data } = read

  // ── what is shown ──
  const [need, setNeed] = useState<Need | null>(() => NEEDS.find((n) => n.id === params?.get('need')?.toUpperCase())?.id ?? null)
  const [search, setSearch] = useState(() => params?.get('search') ?? '')
  const [channels, setChannels] = useState<string[]>(() => params?.get('channel')?.split(',').filter(Boolean) ?? [])
  const [types, setTypes] = useState<string[]>(() => params?.get('type')?.split(',').filter(Boolean) ?? [])
  const [why, setWhy] = useState<string[]>(() => params?.get('why')?.split(',').filter(Boolean) ?? [])
  const [visible, setVisible] = useState<string[] | null>(null)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null)
  const [ticked, setTicked] = useState<GridRow[]>([])
  const query = useMemo(() => Object.fromEntries(Object.entries({ search: search.trim(), need: need ?? '', channel: channels.join(','), type: types.join(','), why: why.join(',') }).filter(([, v]) => v)), [search, need, channels, types, why])
  // The address says what is shown: it can be kept or sent to somebody.
  useEffect(() => {
    const q = new URLSearchParams(query).toString(), next = `${window.location.pathname}${q ? `?${q}` : ''}`
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, '', next)
  }, [query])

  // ── what was just typed ──
  const [edits, setEdits] = useState<Edits>({})
  const [limits, setLimits] = useState<Readonly<Record<string, TypedLimit>>>({})
  useEffect(() => {
    if (!data) return
    setCounts({ prices: data.counts.needs.UNDER })
    setEdits((was) => openEdits(was, data.rows, Date.now()))
    const sizes = new Map(data.rows.flatMap((r) => r.sizes.map((z) => [z.productId, z] as const)))
    setLimits((was) => {
      const same = (id: string, t: TypedLimit) => { const z = sizes.get(id); return !z || ((t.cost === undefined || z.costCents === t.cost) && (t.floor === undefined || z.floorCents === t.floor) && (t.ceiling === undefined || z.ceilingCents === t.ceiling) && (t.master === undefined || z.masterCents === t.master)) }
      const left = Object.entries(was).filter(([id, t]) => !same(id, t) && Date.now() - t.at < 60_000)
      return left.length === Object.keys(was).length ? was : Object.fromEntries(left)
    })
  }, [data, setCounts])
  const found = useMemo(() => (data ? rowsOf(data, { search, channels, types, why, need }) : []), [data, search, channels, types, why, need])
  const rows = useMemo(() => withLimits(withEdits(found, edits, data?.parts ?? []), limits, data?.columns), [found, edits, limits, data])
  const first = rows[0]
  // The best seller opens by itself when one of its sizes needs a person.
  const opened = useMemo(() => open ?? new Set(first && first.sizes.some(busySize) ? [first.id] : []), [open, first])
  const pressNeed = (next: Need | null) => { setNeed(next); setOpen(next && data ? new Set(rowsOf(data, { search, channels, types, why, need: next }).map((r) => r.id)) : new Set()) }

  // ── the table ──
  const grid = useRef<GridApi<GridRow> | null>(null)
  const typing = useRef<TypingStore>(null as unknown as TypingStore)
  typing.current ??= new TypingStore()
  const tree = useChildRows<GridRow>({
    rows, rowId: (r) => r.id, hasChildren: (r) => r.kind === 'family', childrenOf: (r) => (r.kind === 'family' ? r.under : null), open: opened,
    onToggle: (r, next) => setOpen(() => { const n = new Set(opened); if (next) n.add(r.id); else n.delete(r.id); return n }),
    linesWords: (r) => many(sizesOf(r).length, 'size'), nameOf: rowWords,
  })
  const columnsOf = useMemo(() => new Map((data?.columns ?? []).map((c) => [c.key, c])), [data?.columns])

  // ── verbs ──
  const [panel, setPanel] = useState<{ rowKey: string; column: string; size: string | null } | null>(null)
  const [sale, setSale] = useState<PickedProduct[] | null>(null)
  const [bulk, setBulk] = useState<BulkEditSource | null>(null)
  const [phoneAt, setPhoneAt] = useState<{ rowKey: string; column: string; size: string | null } | null>(null)
  const drop = useCallback((ids: readonly string[]) => setEdits((was) => Object.fromEntries(Object.entries(was).filter(([id]) => !ids.includes(id)))), [])

  const save = useCallback(async (sizes: PriceSize[], column: PriceColumn, cents: number | null, yes: readonly Yes[] = []) => {
    const list = sizes.flatMap((z) => (z.cells[column.key] ? [z.cells[column.key]] : []))
    const ids = list.map((c) => c.listingId)
    const lines: PriceLineAsk[] = list.map((c) => ({ listingId: c.listingId, priceCents: cents, seenCents: c.normalCents, currency: column.currency }))
    if (cents !== null) { const now = Date.now(); setEdits((was) => ({ ...was, ...Object.fromEntries(ids.map((id) => [id, { priceCents: cents, at: now }])) })) }
    const saved = await savePrice(lines, (a) => `${cents === null ? 'The master price' : money(cents, column.currency)} on ${placeName(column)}, ${many(a.saved, 'size')}. It leaves in 30 seconds.`, yes)
    if (!saved) drop(ids)
    else if (saved.refused.length || saved.low.length) drop([...saved.refused, ...saved.low].map((r) => r.listingId))
  }, [savePrice, drop])

  const saveLimit = useCallback(async (row: GridRow, what: Limit, cents: number | null) => {
    const sizes = sizesOf(row), now = Date.now()
    const old = sizes.map((z) => ({ id: z.productId, cents: what === 'cost' ? z.costCents : what === 'floor' ? z.floorCents : what === 'ceiling' ? z.ceilingCents : z.masterCents }))
    const show = (values: Array<{ id: string; cents: number | null }>) => setLimits((was) => ({ ...was, ...Object.fromEntries(values.map((v) => [v.id, { ...was[v.id], [what]: v.cents, at: now }])) }))
    // What was not saved shows its old number again, with the words of the server.
    const before = new Map(old.map((o) => [o.id, o.cents]))
    const write = async (values: Array<{ id: string; cents: number | null }>, else_: (id: string) => number | null): Promise<{ wrong: string | null; saved: string[] }> => {
      show(values)
      const euros = (v: number | null) => (v === null ? null : v / 100)
      const answer = what === 'cost' ? await saveCosts(values.map((v) => ({ productId: v.id, costPrice: euros(v.cents) }))) : await saveLimits(values.map((v) => ({ id: v.id, field: LIMIT_FIELD[what], value: euros(v.cents) })))
      refresh()
      const refused = answer.data === null ? values.map((v) => ({ id: v.id, words: answer.error })) : 'refused' in answer.data ? answer.data.refused : []
      if (!refused.length) return { wrong: null, saved: values.map((v) => v.id) }
      const no = new Set(refused.map((x) => x.id)), first = sizes.find((z) => z.productId === refused[0].id)
      show(values.filter((v) => no.has(v.id)).map((v) => ({ id: v.id, cents: else_(v.id) })))
      return { wrong: `${answer.data === null || values.length === 1 ? '' : `${many(no.size, 'size')} not changed. ${first ? `Size ${nameOfSize(first)}: ` : ''}`}${refused[0].words}`, saved: values.filter((v) => !no.has(v.id)).map((v) => v.id) }
    }
    const go = sizes.filter((z) => before.get(z.productId) !== cents)
    const { wrong, saved } = await write(go.map((z) => ({ id: z.productId, cents })), (id) => before.get(id) ?? null)
    if (wrong) problem(wrong)
    if (!saved.length) return
    offer(`${cents === null ? `No own ${LIMIT_NAME[what]} any more` : `The ${LIMIT_NAME[what]} is ${money(cents, data?.master ?? 'EUR')}`} for ${wrong ? many(saved.length, 'size') : rowWords(row)}.`, async () => (await write(old.filter((o) => saved.includes(o.id)), () => cents)).wrong)
  }, [data?.master, offer, problem, refresh])

  const sendAgain = useCallback(async (listingIds: string[], where: string) => {
    const answer = await command<{ sent: number; refused: Array<{ words: string }> }>('POST', at('/prices/send-again'), { listingIds })
    if (answer.data === null) problem(answer.error)
    else if (answer.data.refused.length) problem(`${answer.data.sent ? `${many(answer.data.sent, 'price')} sent again. ` : ''}${answer.data.refused[0].words}`)
    else offer(`${many(answer.data.sent, 'price')} sent again to ${where}.`)
    refresh()
  }, [offer, problem, refresh])

  const focus = useCallback((rowId: string, key: string) => window.setTimeout(() => {
    const api = grid.current, node = api?.getRowNode(rowId)
    if (api && !api.isDestroyed() && node?.rowIndex !== null && node?.rowIndex !== undefined) api.setFocusedCell(node.rowIndex, key)
  }, 0), [])
  const show = useCallback((row: GridRow) => { setOpen((was) => new Set([...(was ?? opened), row.row.key])) }, [opened])
  const api = useMemo<PricesApi>(() => ({
    tree: tree.control, columns: columnsOf, parts: data?.parts ?? [], master: data?.master ?? 'EUR', money: data?.money ?? true, heldEdit, heldCosts: heldCosts, typing: typing.current,
    save: (row, key, cents, yes) => { const column = columnsOf.get(key); if (column) void save(sizesOf(row), column, cents, yes) },
    saveLimit: (row, what, cents) => { void saveLimit(row, what, cents) },
    why: (row, key) => setPanel({ rowKey: row.row.key, column: key, size: row.kind === 'size' ? row.size.productId : null }),
    show, focus: (rowId, key) => { focus(rowId, key) },
    sendAgain: (row, key) => { const column = columnsOf.get(key); if (column && !heldEdit) void sendAgain(listingsOf(row, key).map((l) => l.cell.listingId), placeName(column)) },
  }), [tree.control, columnsOf, data?.parts, data?.master, data?.money, heldEdit, heldCosts, save, saveLimit, show, focus, sendAgain])
  const apiRef = useRef(api)
  apiRef.current = api

  // ── columns ──
  const specs = useMemo(() => [
    { key: 'product', label: 'Product', locked: true }, { key: 'cost', label: 'Cost' }, { key: 'floor', label: 'Floor' }, { key: 'ceiling', label: 'Ceiling' }, { key: 'master', label: 'Master price' },
    ...(data?.columns ?? []).map((c) => ({ key: c.key, label: placeName(c) })),
  ], [data?.columns])
  const standard = useMemo(() => specs.map((c) => c.key).filter((k) => k !== 'master'), [specs])
  // A market that is new since the view was kept shows too.
  const shown = useMemo(() => (visible ? visible.filter((k) => specs.some((c) => c.key === k)) : standard), [visible, specs, standard])
  // "€1,259.90" fits 74 px; a longer number makes the columns wider: it is never cut.
  const limitWidth = useMemo(() => {
    const highest = (data?.rows ?? []).reduce((m, row) => row.sizes.reduce((k, z) => Math.max(k, z.costCents ?? 0, z.floorCents ?? 0, z.ceilingCents ?? 0, z.masterCents ?? 0), m), 0)
    return 74 + Math.max(0, money(highest, data?.master ?? 'EUR').length - 9) * 10
  }, [data?.rows, data?.master])
  const gridColumns = useMemo<(ColDef<GridRow> | ColGroupDef<GridRow>)[]>(() => {
    const on = (c: PriceColumn) => shown.includes(c.key) && (!channels.length || channels.includes(c.channel))
    const markets = (data?.columns ?? []).filter(on), firstMarket = data?.columns[0]
    const box = data?.counts.buyBox
    const base = { suppressHeaderMenuButton: true, sortable: true } as const
    // 136 px: "Master +5 %" and "Sending…" stand beside each other whole. Ten markets fit a window of 1920 px.
    const market = (c: PriceColumn): ColDef<GridRow> => ({
      ...base, colId: c.key, headerName: `${c.account ?? (c.market === 'GLOBAL' ? 'All countries' : c.name)} · ${signOf(c.currency)}`, headerTooltip: placeName(c), cellRenderer: PriceCell, cellStyle: FLUSH, flex: 1, minWidth: 136,
      valueGetter: (p) => (p.data ? cellOf(sizesOf(p.data), c.key, p.data.kind === 'family', true).priceCents : null), comparator: sortBy((r) => oneOf(r.sizes.map((z) => z.cells[c.key]?.priceCents))),
      suppressKeyboardEvent: (p) => priceKeys(apiRef.current, p.data, c.key, p.event),
    })
    const limit = (what: Limit, headerName: string, width: number, headerTooltip: string, value: (z: PriceSize) => number | null): ColDef<GridRow> => ({
      ...base, colId: what, headerName, headerTooltip, cellRenderer: LimitCell, cellStyle: NUMBER, width, minWidth: width, type: 'rightAligned', valueGetter: (p) => (p.data ? oneOf(sizesOf(p.data).map(value)) : null), comparator: sortBy((r) => oneOf(r.sizes.map(value))),
      suppressKeyboardEvent: (p) => limitKeys(apiRef.current, p.data, what, p.event),
    })
    const groups = new Map<string, PriceColumn[]>()
    for (const c of markets) groups.set(c.channel, [...(groups.get(c.channel) ?? []), c])
    const numbers = [
      limit('cost', 'Cost', limitWidth, 'What one piece costs you, without VAT', (z) => z.costCents),
      limit('floor', `Floor${firstMarket && firstMarket.market !== 'GLOBAL' ? ` ${firstMarket.market}` : ''}`, limitWidth, firstMarket ? `The lowest price on ${placeName(firstMarket)}. Each market has its own floor: press the reason in a cell to see it.` : '', (z) => (firstMarket ? z.cells[firstMarket.key]?.floorCents ?? z.floorCents : z.floorCents)),
      limit('ceiling', 'Ceiling', limitWidth, 'No price goes over it, on any market', (z) => z.ceilingCents),
      limit('master', 'Master', limitWidth, 'The price the markets follow', (z) => z.masterCents),
    ].filter((c) => shown.includes(c.colId!))
    return [
      { headerName: '', children: [{ ...base, colId: 'product', headerName: 'Product', cellRenderer: ProductCell, width: 216, minWidth: 190, pinned: 'left', valueGetter: (p) => p.data?.row.name, comparator: sortBy((r) => shortTitle(r.name)) }] },
      ...(numbers.length ? [{ headerName: 'Limits', children: numbers }] : []),
      ...[...groups].map(([channel, list]) => ({ headerName: `${list[0].channelName}${channel === 'AMAZON' && box?.seen ? ` · Buy Box won ${Math.round((box.won / box.seen) * 100)} %` : ''}`, children: list.map(market) })),
      // The scroll bar stands over the last 14 px: an empty column keeps the last price clear of it.
      { headerName: '', children: [{ colId: 'end', headerName: '', width: 14, minWidth: 14, maxWidth: 14, resizable: false, sortable: false, suppressHeaderMenuButton: true }] },
    ]
  }, [data?.columns, data?.counts.buyBox, shown, channels, limitWidth])
  useEffect(() => { grid.current?.resetRowHeights() }, [rows])

  const sheet = useRef<PageView>({})
  sheet.current = { columns: visible ?? undefined, density, channels, types, why }
  const views = useGridState<PageView>({
    surface: 'pricing-prices', baseUrl: getBackendUrl(), getPageState: () => sheet.current, persistKeys: ['columnSizing', 'columnOrder', 'sort'], autoRestore: true,
    applyPageState: (v) => {
      if (!v || typeof v !== 'object') return
      setVisible(Array.isArray(v.columns) && v.columns.length ? v.columns : null)
      if (v.density) setDensity(v.density)
      // An address that says what to show is stronger than what was looked at last time.
      if (!window.location.search) { setChannels(v.channels ?? []); setTypes(v.types ?? []); setWhy(v.why ?? []) }
    },
  })
  const bind = useRef(views.bind)
  bind.current = views.bind
  const onReady = useCallback((e: { api: GridApi<GridRow> }) => { grid.current = e.api; bind.current(e.api) }, [])
  const onTicked = useCallback((e: { api: GridApi<GridRow> }) => setTicked(e.api.getSelectedNodes().flatMap((x) => (x.data ? [x.data] : []))), [])
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); views.markDirty() }

  // ── what is ticked, or what is on the screen ──
  const picked = (list: readonly GridRow[]): PickedProduct[] => {
    const families = new Set(list.filter((r) => r.kind === 'family').map((r) => r.row.key))
    return list.filter((r) => r.kind === 'family' || !families.has(r.row.key)).map((r) => ({ id: r.kind === 'family' ? r.row.key : r.size.productId, name: shortTitle(r.row.name), colour: r.row.colour, size: r.kind === 'size' ? nameOfSize(r.size) : null, photo: r.row.photo, sizes: sizesOf(r).length }))
  }
  const openSale = () => setSale(picked(ticked))
  const openEdit = () => {
    if (!data) return
    const list = ticked.length ? ticked : rows
    if (list.length) setBulk(editSource({ rows: list, columns: data.columns, parts: data.parts, master: data.master, today: today(), refresh }))
  }
  useKeys({ '/': () => document.querySelector<HTMLInputElement>('[data-price-search] input')?.focus(), n: () => { if (!heldEdit) openSale() } })
  usePageKeys(narrow ? null : heldEdit ? KEYS.filter((key) => key.keyLabel === '/' || key.keyLabel === 'w') : KEYS)
  const startSale = params?.get('new') === 'sale'
  useEffect(() => { if (startSale) router.replace('/pricing/sales?new=sale') }, [startSale, router])

  const exportFile = async () => { const wrong = await saveFile(at('/prices/export', query), 'prices.csv'); if (wrong) problem(wrong); else offer('The prices are saved as a CSV file.') }

  // ── the parts of the page ──
  const chips = data ? NEEDS.filter((n) => data.counts.needs[n.id] > 0 || need === n.id).map((n) => (
    <FilterChip key={n.id} size="md" pressed={need === n.id} count={data.counts.needs[n.id].toLocaleString('en-GB')} title={n.help} onClick={() => pressNeed(need === n.id ? null : n.id)}>
      <span className={s.dot} data-tone={n.tone} aria-hidden />{n.label}
    </FilterChip>
  )) : []
  const actions = (
    <span className={s.headActions}>
      {!narrow && <LiveNote updatedAt={read.at} live={live} failed={!!read.error} reading={read.reading} pollSeconds={60} onRefresh={refresh} />}
      {!narrow && <Button size="sm" heldReason={heldEdit ?? (!rows.length ? 'There is no price here' : ticked.length ? null : read.wait)} onClick={openEdit}><Pencil size={13} aria-hidden /> Edit…</Button>}
      <Button size="sm" touch={narrow} variant="primary" heldReason={heldEdit} onClick={openSale}><BadgePercent size={13} aria-hidden /> New sale</Button>
    </span>
  )
  const trouble = read.error && data ? <Banner tone="warning" title={`Prices could not be read. Last read ${read.at ? clock(read.at) : ''}.`} action={<Button size="sm" touch={narrow} onClick={read.again}>Try again</Button>}>{read.error}</Banner> : null
  const nothing = !data ? (
    read.noRight ? <EmptyState title="You do not have the right to see prices" description="Ask an owner of this business." />
      : read.error ? <EmptyState title="Prices could not be read" description={read.error} action={<Button onClick={read.again}>Try again</Button>} /> : null
  ) : data.found === 0 ? <EmptyState title="No price yet" description="List a product on a channel: its price then stands here." action={<Button asChild variant="primary"><Link href="/products">Open products</Link></Button>} />
    : <EmptyState title="Nothing fits" description="No price fits this search and these filters." action={<Button onClick={() => { setSearch(''); setChannels([]); setTypes([]); setWhy([]); setNeed(null) }}>Show all prices</Button>} />

  // ── the panel "Why this price?" ──
  const at_ = panel ? rows.findIndex((r) => r.row.key === panel.rowKey) : -1
  const panelRow = panel ? rows[at_] : undefined
  const whole = panelRow ? { ...panelRow.row, sizes: panelRow.row.sizes.map((z) => panelRow.sizes.find((x) => x.productId === z.productId) ?? z) } : panel ? data?.rows.find((r) => r.key === panel.rowKey) : undefined
  const startTyping = (rowKey: string, size: PriceSize, column: string) => {
    if (narrow) { setPhoneAt({ rowKey, column, size: size.productId }); return }
    setOpen(new Set([...opened, rowKey]))
    window.setTimeout(() => { const node = grid.current?.getRowNode(size.productId); if (node) { grid.current!.ensureNodeVisible(node, 'middle'); grid.current!.ensureColumnVisible(column); typing.current.start(size.productId, column) } }, 60)
  }
  const windows = (
    <>
      {panel && whole && data && (
        <WhyPanel row={whole} sizeId={panel.size} columnKey={panel.column} columns={data.columns} parts={data.parts} master={data.master} money={data.money} tick={tick} touch={narrow} heldEdit={heldEdit}
          onSize={(size) => setPanel({ ...panel, size })} onColumn={(column) => setPanel({ ...panel, column })}
          onStep={(by) => { const next = rows[(Math.max(0, at_) + by + rows.length) % rows.length]; if (next) setPanel({ rowKey: next.row.key, column: panel.column, size: null }) }}
          onUse={(sizes, cents) => { const c = columnsOf.get(panel.column); if (c) void save(sizes, c, cents) }}
          onMaster={(size) => { const c = columnsOf.get(panel.column); if (c) void save([size], c, null) }}
          onChange={(size) => { setPanel(null); startTyping(whole.key, size, panel.column) }}
          onSendAgain={(ids) => { const c = columnsOf.get(panel.column); if (c) void sendAgain(ids, placeName(c)) }}
          onClose={() => setPanel(null)} />
      )}
      {sale && <OfferWindow products={sale} ebay={!!data?.columns.some((c) => c.channel === 'EBAY')} onClose={() => setSale(null)} onSent={refresh} />}
      <BulkEditDialog open={!!bulk} source={bulk} onClose={() => setBulk(null)} />
      {question.window}
    </>
  )

  if (narrow) {
    return (
      <AreaPage title="Prices" kind="sheet" actions={actions}>
        <PricesContext.Provider value={api}>
          <PhonePrices rows={rows} total={data?.found ?? 0} chips={chips} search={search} onSearch={setSearch} loading={!data && !read.error} trouble={trouble} nothing={rows.length ? null : nothing} at={phoneAt} onAt={setPhoneAt} />
          {windows}
        </PricesContext.Provider>
      </AreaPage>
    )
  }

  const dimensions: FilterDimension[] = [
    { key: 'channel', label: 'Channel', kind: 'multiselect', allLabel: 'All channels', options: [...new Map((data?.columns ?? []).map((c) => [c.channel, c.channelName]))].map(([value, label]) => ({ value, label })), value: channels, onChange: change(setChannels) },
    { key: 'type', label: 'Type', kind: 'multiselect', allLabel: 'All types', options: (data?.types ?? []).map((t) => ({ value: t, label: typeName(t) })), value: types, onChange: change(setTypes) },
    { key: 'why', label: 'Why', kind: 'multiselect', allLabel: 'Every reason', options: [{ value: 'MASTER', label: 'Master price' }, { value: 'OWN', label: 'Own price' }, { value: 'SALE', label: 'On sale' }, { value: 'AUTO', label: 'Auto-pricing' }], value: why, onChange: change(setWhy) },
  ]
  const active = channels.length + types.length + why.length, filtered = active > 0 || !!need || !!search.trim()
  // Nothing is "being read" any more when the answer was a no.
  const unread = read.error || read.noRight ? 'Not read' : 'Reading the prices…'
  const n = (v: number) => <b>{v.toLocaleString('en-GB')}</b>
  const tickedSizes = new Set(ticked.flatMap((r) => sizesOf(r).map((z) => z.productId))).size
  const sizesShown = rows.reduce((k, r) => k + r.sizes.length, 0)
  return (
    <AreaPage title="Prices" kind="sheet" actions={actions}>
      <PricesContext.Provider value={api}>
        <GridDensityProvider value={density}>
          <div className={s.page}>
            <div className={s.above} ref={above}>
              <div className={s.needs} role="group" aria-label="Needs action">
                <span className={s.needsTitle}>Needs action</span>
                {chips}
                {data && !chips.length && <span className={s.facts} style={{ marginLeft: 0 }}><CheckCircle2 size={15} aria-hidden /> Nothing. Every price is as you want it.</span>}
                {data && <span className={s.facts}>
                  <span>{n(data.counts.onSale)} {data.counts.onSale === 1 ? 'price' : 'prices'} on sale</span>
                  {data.money && <span>Cost known for <b>{data.counts.costKnown.toLocaleString('en-GB')} of {data.counts.sizes.toLocaleString('en-GB')}</b> sizes</span>}
                  <InfoTip tip={`You keep = price − VAT − channel fee − shipping − returns − cost. Ads are not in it.${data.returnsKnown ? '' : ' Few pieces came back yet: returns count as 3 %.'}`} />
                </span>}
              </div>
              {trouble}
            </div>
            <div className={s.fit}><GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={!data ? unread : ticked.length ? <>{n(tickedSizes)} {tickedSizes === 1 ? 'size' : 'sizes'} ticked</> : <>{n(rows.length)} {rows.length === 1 ? 'product' : 'products'} · {n(sizesShown)} {sizesShown === 1 ? 'size' : 'sizes'}{filtered ? '' : <> · {n(data.counts.prices)} prices</>}</>}
                  right={<AreaToolbarEnd views={views} columns={specs} defaultVisible={standard} visible={shown} onColumns={(next) => { setVisible(next); views.markDirty() }} density={density} onDensity={change(setDensity)} onExport={() => void exportFile()} exportHeldReason={rows.length ? null : 'There is nothing to export'} />}
                >
                  {ticked.length ? (
                    <GridSelectionActions>
                      <Button size="sm" variant="primary" heldReason={heldEdit} onClick={openEdit}><Pencil size={13} aria-hidden /> <SelectionLabel>Edit…</SelectionLabel></Button>
                      <Button size="sm" heldReason={heldEdit} onClick={openSale}><BadgePercent size={13} aria-hidden /> <SelectionLabel>New sale…</SelectionLabel></Button>
                      <Button size="sm" heldReason={heldEdit} onClick={() => void sendAgain([...new Set(ticked.flatMap((r) => sizesOf(r).flatMap((z) => Object.values(z.cells).filter((c) => !c.off).map((c) => c.listingId))))], 'the channels')}><Send size={13} aria-hidden /> <SelectionLabel>Send again</SelectionLabel></Button>
                      <Button size="sm" variant="link" onClick={() => grid.current?.deselectAll()}>Clear</Button>
                    </GridSelectionActions>
                  ) : (
                    <>
                      <span className={s.search} data-price-search=""><Input size="sm" type="search" fieldClassName={s.searchField} aria-label="Search a product or SKU" placeholder="Product or SKU" leadingIcon={<Search size={13} aria-hidden />} value={search} onChange={(e) => setSearch(e.target.value)} /></span>
                      <FilterBar layout="chips" dimensions={dimensions} activeCount={active} onClear={active ? () => { setChannels([]); setTypes([]); setWhy([]); views.markDirty() } : undefined} />
                    </>
                  )}
                </GridToolbar>
              )}
              footer={<GridSheetFooter count={data ? `${rows.length ? `1–${rows.length.toLocaleString('en-GB')}` : '0'} of ${data.found.toLocaleString('en-GB')} products${read.whole ? '' : ', reading the rest'} · press a price to change it, press its reason to see why` : unread} hints={KEYS} />}
            >
              <NexusGrid<GridRow>
                fill
                {...tree.gridProps}
                loading={!data && !read.error && !read.noRight}
                emptyState={nothing}
                getRowHeight={ROW_HEIGHT[density]}
                columnDefs={gridColumns}
                rowSelection={SELECTION}
                initialState={views.initialState ?? undefined}
                onGridReady={onReady}
                onSelectionChanged={onTicked}
              />
            </GridCard></div>
          </div>
        </GridDensityProvider>
        {windows}
      </PricesContext.Provider>
    </AreaPage>
  )
}
