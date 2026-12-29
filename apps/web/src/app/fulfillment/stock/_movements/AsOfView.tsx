'use client'

/**
 * ISR v2 ST-5 — Stock › Movements › As of a date (`?asOf=YYYY-MM-DD`; board S04bAsOf): what we had on a past day, worked
 * back from the ledger (GET /api/stock/as-of, end of the day in Europe/Rome).
 *
 *   Form       Date · Location (all own warehouses, or one) · "Show Amazon FBA apart (read only)" (`?fba=1`)
 *   Gap check  the products whose number the ledger cannot explain are marked "worked back"; "Show the N" (`?gaps=1`)
 *   Sheet      Product (chevron = one line per own warehouse) · On hand <day> · Now · Since · Check; every page of the read is read, so the count, the search
 *              and the pages are exact. Value: pieces × the cost of one piece on that day, for a person who may see costs; the line under
 *              the sheet says for how many pieces it is today's cost, and how many have none. Export CSV: these products, with it.
 *
 * "Now" is the same read for today (end of today = today's number), joined by product.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Lock, Search } from 'lucide-react'
import { Banner, DateField, Field, useNarrow } from '@/design-system/components'
import { GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, downloadCsv, numericColumn, toCsv, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Checkbox, Input, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { useChildRows, type ChildRowsControl } from '../../_ui/table/useChildRows'
import { PastValueCell } from '../_lib/PastValueCell'
import { pastValue, pastValueNote, pastValueWords } from '../_lib/pastValue'
import { StockFrame } from '../_shell/StockShell'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import { asOfFile, asOfMatches, asOfRows, dayWords, todayIn, type AsOfAnswer, type AsOfItem, type AsOfRow, type MovementsParams } from './movementsModel'
import type { StockLocationLite } from './MovementsScreen'
import s from './movements.module.css'

// A stable identity: an inline literal makes AG re-run its column model every render (GDS decision 12).
const ASOF_DEFAULT_COLDEF: ColDef<AsOfRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

const ROW_ID = (r: AsOfRow) => r.id
const HAS_PLACES = (r: AsOfRow) => r.places.length > 0
const NEVER = () => false
const PLACES_OF = (r: AsOfRow) => r.places
const PLACES_WORDS = (r: AsOfRow) => `${r.places.length} ${r.places.length === 1 ? 'warehouse' : 'warehouses'}`
const NAME_OF = (r: AsOfRow) => r.title

const SUBTITLE = 'What we had on a past date, worked from the ledger'
/** The most products read (10 pages of 500). */
const READ_CAP = 5000

interface Read { items: AsOfItem[]; cut: boolean; at: number }

/** Every page of GET /api/stock/as-of for one day (up to the cap). Throws on a failed page. */
async function readAll(params: URLSearchParams, signal: AbortSignal): Promise<Read> {
  const items: AsOfItem[] = []
  let cursor: string | null = null
  do {
    const p = new URLSearchParams(params)
    p.set('limit', '500')
    if (cursor) p.set('cursor', cursor)
    const res = await fetch(`${getBackendUrl()}/api/stock/as-of?${p}`, { cache: 'no-store', signal })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
    }
    const body = (await res.json()) as AsOfAnswer
    items.push(...body.items)
    cursor = body.nextCursor
  } while (cursor && items.length < READ_CAP)
  return { items, cut: !!cursor, at: Date.now() }
}

type Cell = ICellRendererParams<AsOfRow, unknown, { href: (sku: string) => string; tree: ChildRowsControl<AsOfRow> }>

function ProductCell({ data, context }: Cell) {
  if (!data) return null
  // A warehouse line names the warehouse; only a product opens the window.
  const title = data.sku === '—' || data.id !== data.productId ? <span className={s.plainTitle} title={data.title}>{data.title}</span> : <Link href={context.href(data.sku)} className="nds-cell-title-link" scroll={false}>{data.title}</Link>
  return <RowIdentity tree={context.tree} row={data} image={data.image} title={title} sku={data.sku} />
}

function SinceCell({ data }: Cell) {
  if (!data || data.since == null) return <span className={s.muted}>—</span>
  const v = data.since
  return <b className={v > 0 ? s.in : v < 0 ? s.out : s.muted}>{v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0'}</b>
}

function CheckCell({ data }: Cell) {
  if (!data || data.exact) return null
  return <span className={s.workedBack} title="The ledger cannot explain this product's number: it is worked back from today and may be off."><Tag tone="warning">worked back</Tag></span>
}

function ValueCell({ data }: Cell) {
  return data ? <PastValueCell units={data.then} cost={data.cost} /> : null
}

function FbaCell({ data }: Cell) {
  if (!data || data.fbaThen == null) return <span className={s.muted}>—</span>
  return <span className={s.lockLabel} title="Amazon’s number, read only; never added to own stock"><Lock size={11} aria-hidden />{data.fbaThen}</span>
}

export function AsOfView({ state, setState, locations, connected, productHref }: {
  state: MovementsParams
  setState: (update: (q: MovementsParams) => MovementsParams) => void
  locations: readonly StockLocationLite[]
  connected: boolean
  productHref: (sku: string) => string
}) {
  const phone = useNarrow()
  const warehouses = useMemo(() => locations.filter((l) => l.type === 'WAREHOUSE'), [locations])
  const locationId = state.location ? warehouses.find((l) => l.code === state.location)?.id ?? null : null
  const today = todayIn(Date.now())
  const day = state.asOf > today ? today : state.asOf

  // ── Reads: the day, and today (for "Now"); every page ──
  const [last, setThen] = useState<(Read & { day: string }) | null>(null)
  // The rows of another day never stand under this day, on the page or in the file.
  const then = last?.day === day ? last : null
  const [now, setNow] = useState<Read | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [tick, setTick] = useState(0)
  const ready = !state.location || warehouses.length > 0
  useEffect(() => {
    if (!ready) return
    const ctl = new AbortController()
    const base = new URLSearchParams()
    if (locationId) base.set('locationId', locationId)
    else if (state.location) base.set('locationId', '__none__')
    if (state.fba) base.set('includeFba', '1')
    const dayParams = new URLSearchParams(base)
    dayParams.set('date', day)
    dayParams.set('value', '1')
    const todayParams = new URLSearchParams(base)
    todayParams.set('date', today)
    setReading(true)
    Promise.all([readAll(dayParams, ctl.signal), readAll(todayParams, ctl.signal)])
      .then(([a, b]) => { setThen({ ...a, day }); setNow(b); setError(null) })
      .catch((e: unknown) => { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : 'The as-of read did not answer.') })
      .finally(() => { if (!ctl.signal.aborted) setReading(false) })
    return () => ctl.abort()
  }, [ready, day, today, locationId, state.location, state.fba, tick])
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  const all = useMemo(() => (then ? asOfRows(then.items, now?.items ?? null) : []), [then, now])
  const [draft, setDraft] = useState('')
  const shown = useMemo(() => all.filter((r) => (!state.gaps || !r.exact) && asOfMatches(r, draft)), [all, state.gaps, draft])
  const gaps = all.filter((r) => !r.exact).length
  const units = all.reduce((t, r) => t + r.then, 0)
  // The server gives costs only to a person who may see them.
  const valued = all.some((r) => r.cost !== undefined)
  const worth = useMemo(() => pastValue(all.map((r) => ({ units: r.then, cost: r.cost }))), [all])
  const asked = (state.page - 1) * state.pageSize
  const offset = asked < shown.length ? asked : 0
  const pageRows = useMemo(() => shown.slice(offset, offset + state.pageSize), [shown, offset, state.pageSize])
  usePublishProductList('As of a date', useMemo(() => pageRows.filter((r) => r.sku !== '—').map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [pageRows]))

  const dayLabel = dayWords(day)
  const columns = useMemo<ColDef<AsOfRow>[]>(() => [
    { colId: 'product', headerName: 'Product', cellRenderer: ProductCell, minWidth: 280, flex: 1 },
    { colId: 'then', headerName: `On hand ${dayLabel}`, valueGetter: (p) => p.data?.then, width: 132, ...numericColumn },
    { colId: 'now', headerName: 'Now', valueGetter: (p) => p.data?.now ?? null, width: 96, ...numericColumn },
    { colId: 'since', headerName: 'Since', cellRenderer: SinceCell, width: 96, ...numericColumn },
    ...(state.fba ? [{ colId: 'fba', headerName: `Amazon FBA ${dayLabel}`, cellRenderer: FbaCell, width: 150, ...numericColumn } as ColDef<AsOfRow>] : []),
    ...(valued ? [{ colId: 'value', headerName: `Value ${dayLabel}`, headerTooltip: 'Pieces on that day × the cost of one piece on that day, without VAT', cellRenderer: ValueCell, width: 140, ...numericColumn } as ColDef<AsOfRow>] : []),
    { colId: 'check', headerName: 'Check', cellRenderer: CheckCell, width: 140 },
  ], [dayLabel, state.fba, valued])
  // One warehouse picked: its number is the row already.
  const tree = useChildRows<AsOfRow>({ rows: pageRows, rowId: ROW_ID, hasChildren: state.location ? NEVER : HAS_PLACES, childrenOf: PLACES_OF, linesWords: PLACES_WORDS, nameOf: NAME_OF })
  const context = useMemo(() => ({ href: productHref, tree: tree.control }), [productHref, tree.control])

  const back = <Button size="sm" onClick={() => setState((q) => ({ ...q, asOf: '', fba: false, gaps: false, page: 1 }))}><ArrowLeft size={13} aria-hidden /> Back to the ledger</Button>
  const live = phone
    ? <RefreshButton phone reading={reading} onRefresh={refresh} />
    : <LiveNote updatedAt={then?.at ?? null} live={connected} failed={!!error && !!then} reading={reading} onRefresh={refresh} />
  const form = (
    <section className={s.asOfForm} aria-label="Stock as of a date">
      <Field label="Date" className={s.asOfField}>
        <DateField size="sm" value={day} max={today} clearable={false} ariaLabel="As of the end of" onChange={(v) => { if (v) setState((q) => ({ ...q, asOf: v, page: 1 })) }} />
      </Field>
      <Field label="Location" className={s.asOfField}>
        <Select size="sm" touch={phone} value={state.location} onChange={(e) => setState((q) => ({ ...q, location: e.target.value, page: 1 }))}>
          <option value="">All own warehouses</option>
          {warehouses.map((w) => <option key={w.id} value={w.code}>{w.code}</option>)}
        </Select>
      </Field>
      <Checkbox checked={state.fba} onChange={(e) => setState((q) => ({ ...q, fba: e.target.checked, page: 1 }))} label="Show Amazon FBA apart (read only)" />
      <span className={s.grow} />
      {back}
    </section>
  )
  const gapBanner = then && gaps > 0 && (
    <Banner
      tone="warning"
      title={`Gap check: ${gaps} ${gaps === 1 ? 'product has' : 'products have'} history the ledger cannot explain`}
      action={<Button size="sm" touch={phone} onClick={() => setState((q) => ({ ...q, gaps: !q.gaps, page: 1 }))}>{state.gaps ? 'Show all' : `Show the ${gaps}`}</Button>}
    >
      {`Their number on ${dayLabel} is worked back from today and may be off. They are marked "worked back".`}
    </Banner>
  )
  const countWords = then ? <><b>{all.length.toLocaleString('en-GB')}</b> SKUs on {dayLabel} · {units.toLocaleString('en-GB')} units own stock{valued && <> · <b>{pastValueWords(worth)}</b></>}{then.cut ? ` (first ${READ_CAP.toLocaleString('en-GB')} products)` : ''}</> : undefined
  const footer = (
    <AreaGridFooter
      offset={offset}
      pageSize={state.pageSize}
      total={then ? shown.length : null}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={phone ? null : [{ keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Open the product' }]}
    />
  )
  const valueNote = then && valued && <p className={s.later}>{pastValueNote(worth, dayLabel)}</p>
  const searchBox = (
    <GridSearchSlot>
      <Input type="search" size="sm" touch={phone} aria-label="Search SKU or name" placeholder="Search SKU or name" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => { setDraft(e.target.value); setState((q) => ({ ...q, page: 1 })) }} />
    </GridSearchSlot>
  )
  const noRows = draft || state.gaps
    ? { title: 'No products match', message: 'Clear the search to see every product.', action: { label: 'Clear the search', onClick: () => { setDraft(''); setState((q) => ({ ...q, gaps: false, page: 1 })) } } }
    : { title: `No stock on ${dayLabel}`, message: 'No own warehouse held a product at the end of this day.' }
  let body
  if (error && !then) body = <div className={s.emptyCentre}><ReadError thing="the stock as of this date" error={error} shown={false} onRetry={refresh} reading={reading} /></div>
  else if (!then) body = <GridLoadingOverlay rows={6} />
  else if (shown.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else body = <NexusGrid<AsOfRow> fill density="compact" rows="two-line" {...tree.gridProps} columnDefs={columns} defaultColDef={ASOF_DEFAULT_COLDEF} context={context} suppressCellFocus={false} />

  const exportDay = () => downloadCsv(`stock-at-the-end-of-${day}${state.location || draft || state.gaps ? '-filtered' : ''}${then?.cut ? '-first-5000-products' : ''}.csv`, toCsv(shown, asOfFile(day, state.fba, valued)))
  const exportHeld = reading ? 'Reading the stock of this day…' : error ? 'The stock of this day could not be read' : shown.length ? null : 'No rows to export'
  return (
    <StockFrame kind="sheet" title="Movements" subtitle={phone ? undefined : SUBTITLE} actions={live} crumb={`As of ${dayLabel}`}>
      <div className={s.page}>
        <div className={s.above}>
          {form}
          {error && then && <Banner tone="warning" title="Could not refresh the stock as of this date" action={<Button size="sm" onClick={refresh}>Try again</Button>}>{error}</Banner>}
          {gapBanner}
          {phone && (
            <GridCardList<AsOfRow>
              touch
              label="Stock as of a date"
              rows={error && !then ? [] : then ? tree.list : null}
              rowId={ROW_ID}
              tree={tree.cardTree}
              photo={(r) => ({ src: r.image })}
              columns={[
                { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' },
                { colId: 'numbers', headerName: 'Numbers' },
              ]}
              fields={{
                numbers: {
                  role: 'subtitle',
                  draw: (r: AsOfRow) => (
                    <span className={s.cardLine}>
                      <span>{r.sku}</span>
                      <span>{dayLabel}: <b>{r.then}</b></span>
                      <span>Now: <b>{r.now ?? '—'}</b></span>
                      {r.cost !== undefined && <span>Value: <PastValueCell inline units={r.then} cost={r.cost} /></span>}
                      {!r.exact && <Tag tone="warning">worked back</Tag>}
                    </span>
                  ),
                },
              }}
              hrefOf={(r) => (r.sku === '—' || r.id !== r.productId ? null : productHref(r.sku))}
              linkAs={Link}
              count={countWords}
              search={<Input type="search" touch aria-label="Search SKU or name" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
              state={error && !then ? body : then && shown.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
            />
          )}
          {phone && then && footer}
          {phone && valueNote}
        </div>
        {!phone && (
          <div className={s.sheet}>
            <GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={countWords}
                  right={<Button size="sm" heldReason={exportHeld} onClick={exportDay}>Export CSV</Button>}
                >
                  {searchBox}
                </GridToolbar>
              )}
              footer={footer}
            >
              {body}
            </GridCard>
            {valueNote}
          </div>
        )}
      </div>
    </StockFrame>
  )
}
