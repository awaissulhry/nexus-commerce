'use client'

/**
 * ISR v2 ST-11 — the Valuation History page (board S10bValuationHistory; states S10s):
 *
 *   As of a date  units on hand at the end of a past day (Europe/Rome), product × warehouse, beside today's; the gap
 *                 check ("it all adds up", or the rows the movements cannot explain, marked "worked back"). Export CSV: these
 *                 rows. Value: pieces × the cost of one piece on that day; the line under the sheet says for how many pieces that is
 *                 today's cost, and how many have none.
 *   Cost layers   one product's layers, newest first, ALL of them (the old drawer stopped at 10): units in, left (bar),
 *                 unit cost, value left; WAC · units left · value; Recompute WAC (Adjust stock; one press, one key).
 *   Nexus says /  products whose cost layers hold another number of pieces than their shelves; a person puts them right
 *   the layers say  (LayerCheck.tsx).
 *   Year-end      the rimanenze finali of a year: a saved snapshot, this year's live numbers ("not saved yet"), or "No
 *                 snapshot for <year>" — today's layers are never shown under a past year's name. Save a snapshot now
 *                 (with a note for the accountant; it says it uses today's layers). Export CSV: the same lines and words.
 * On a phone every section is read only (S10P "Read only on a phone").
 */
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { Calculator, RefreshCw, Save, Search } from 'lucide-react'
import { Banner, DateField, EmptyState, Field, Modal, SummaryTable, useToast } from '@/design-system/components'
import { GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, downloadCsv, toCsv, type KeyHint } from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Checkbox, Input, Select, Tag, Textarea } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { centsWords, moneyWords } from '../../_lib/money'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { PastValueCell } from '../_lib/PastValueCell'
import { pastValue, pastValueNote, pastValueWords } from '../_lib/pastValue'
import { stockHref } from '../_lib/stockRoutes'
import { todayIn } from '../_movements/movementsModel'
import { newRun } from '../_overview/bulkApi'
import { readAsOf, readCostLayers, recomputeWac, saveSnapshot, yearEndUrl, type AsOfRead } from './valuationApi'
import { DEFAULT_COLDEF, LAYER_COLUMNS, ROW_ID, asOfColumns, type ValuationGridContext } from './valuationColumns'
import { LayerCheckSection } from './LayerCheck'
import {
  YEAR_END_FILE, amazonOthers, asOfFile, asOfLocationRows, asOfMatches, checkWords, dayWords, defaultAsOf, gapLines, layerRows, layerTotals,
  methodWords, savedByWords, savedLate, savedWords, unitsWords, yearChoices, yearEnd, yearEndLines, yearEndState, type ApiStockLevel,
  type AsOfLocRow, type CostLayersAnswer, type LayerRow, type ValuationParams,
} from './valuationModel'
import s from './valuation.module.css'

const YE_COLUMNS = ['Warehouse', 'Units', 'Value at cost']
const YE_ALIGN = [undefined, 'right', 'right'] as const
const NOT_INSIDE_COLUMNS = ['Not inside this value', 'Units', 'Value at cost']
const NOT_KEPT = 'Not kept for this year'

export interface HistoryProps {
  state: ValuationParams
  setState: (update: (q: ValuationParams) => ValuationParams) => void
  phone: boolean
  /** Why a write cannot run (permission); null = it can. */
  writeHeld: string | null
  productHref: (sku: string) => string
  context: { ref: RefObject<ValuationGridContext> }
  levels: readonly ApiStockLevel[] | null
  currentYear: number
  keyHints: readonly KeyHint[]
}

export function HistorySections(p: HistoryProps) {
  // Layers put right change the year-end value: it is read again.
  const [compared, setCompared] = useState(0)
  return (
    <>
      <AsOfSection {...p} />
      <LayersSection {...p} />
      <LayerCheckSection phone={p.phone} writeHeld={p.writeHeld} onChanged={() => setCompared((v) => v + 1)} />
      <YearEndSection key={compared} {...p} />
      {!p.phone && <p className={s.note}>Value now and the year-end value use different bases (the product’s unit cost; the cost layers) and are never mixed on one line.</p>}
    </>
  )
}

// ── As of a date ──

function AsOfSection({ state, setState, phone, productHref, context, levels, keyHints }: HistoryProps) {
  const today = todayIn(Date.now())
  const picked = state.asOf || defaultAsOf(today)
  const day = picked > today ? today : picked
  const dayLabel = dayWords(day)
  const locIds = useMemo(() => {
    const m = new Map<string, string>()
    for (const l of levels ?? []) m.set(l.location.code, l.location.id)
    return m
  }, [levels])
  const codes = useMemo(() => [...locIds.keys()].sort(), [locIds])
  const locationId = state.awh ? locIds.get(state.awh) ?? (levels ? '__none__' : null) : null
  const ready = !state.awh || !!levels

  const [last, setRead] = useState<{ day: string; then: AsOfRead; now: AsOfRead } | null>(null)
  // The rows of another day never stand under this day, on the page or in the file.
  const read = last?.day === day ? last : null
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!ready) return
    const ctl = new AbortController()
    const opts = { locationId, fba: state.fba }
    setReading(true)
    Promise.all([readAsOf(day, { ...opts, value: true }, ctl.signal), readAsOf(today, opts, ctl.signal)])
      .then(([then, now]) => { setRead({ day, then, now }); setError(null) })
      .catch((e: unknown) => { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : 'The as-of read did not answer.') })
      .finally(() => { if (!ctl.signal.aborted) setReading(false) })
    return () => ctl.abort()
  }, [ready, day, today, locationId, state.fba, tick])
  const retry = useCallback(() => setTick((t) => t + 1), [])

  const rows = useMemo(() => (read ? asOfLocationRows(read.then.items, read.now.items) : null), [read])
  const shown = useMemo(() => rows?.filter((r) => asOfMatches(r, state.aq)) ?? null, [rows, state.aq])
  // Amazon's pieces are never valued here.
  const valued = !!shown?.some((r) => r.cost !== undefined)
  const worth = useMemo(() => pastValue((shown ?? []).filter((r) => !r.fba).map((r) => ({ units: r.then, cost: r.cost }))), [shown])
  const asked = (state.apage - 1) * state.pageSize
  const offset = shown && asked < shown.length ? asked : 0
  const pageRows = useMemo(() => (shown ?? []).slice(offset, offset + state.pageSize), [shown, offset, state.pageSize])
  const columns = useMemo(() => asOfColumns(dayLabel), [dayLabel])
  const [draft, setDraft] = useState(state.aq)
  useEffect(() => { setDraft(state.aq) }, [state.aq])
  useEffect(() => {
    if (draft.trim() === state.aq) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, aq: draft.trim(), apage: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, state.aq, setState])

  const exportDay = () => {
    if (shown?.length) downloadCsv(`stock-at-the-end-of-${day}${state.awh || state.aq ? '-filtered' : ''}${read?.then.cut ? '-first-5000-products' : ''}.csv`, toCsv(shown, asOfFile(day)))
  }

  const gaps = read ? gapLines(read.then.gaps) : []
  const ownRows = rows?.filter((r) => !r.fba).length ?? 0
  const gapBanner = read && (read.then.gapCount > 0
    ? (
      <Banner tone="warning" title={`The movements do not add up for ${read.then.gapCount} ${read.then.gapCount === 1 ? 'product' : 'products'}`}
        action={<Button size="sm" touch={phone} asChild><Link href={`${stockHref('movements')}?asOf=${day}`}>Open the movements</Link></Button>}>
        {gaps.slice(0, 3).join(' ')}{gaps.length > 3 ? ` And ${gaps.length - 3} more.` : ''} Those rows are marked “worked back”; their number may be off.
      </Banner>
    )
    : <Banner tone="info" title="Gap check: it all adds up">The movements of all {ownRows.toLocaleString('en-GB')} rows add up to today’s stock.</Banner>)

  const form = (
    <div className={s.asOfForm}>
      <Field label="End of day (Rome)" className={s.asOfField}>
        <DateField size="sm" value={day} max={today} clearable={false} ariaLabel="As of the end of" onChange={(v) => { if (v) setState((q) => ({ ...q, asOf: v, apage: 1 })) }} />
      </Field>
      <GridSearchSlot>
        <Input type="search" size="sm" touch={phone} aria-label="Search a SKU or name" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </GridSearchSlot>
      <Select size="sm" touch={phone} aria-label="Warehouse" value={state.awh} onChange={(e) => setState((q) => ({ ...q, awh: e.target.value, apage: 1 }))}>
        <option value="">All own warehouses</option>
        {codes.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
      <Checkbox checked={state.fba} onChange={(e) => setState((q) => ({ ...q, fba: e.target.checked, apage: 1 }))} label="Show Amazon FBA apart" />
    </div>
  )
  const footer = (
    <AreaGridFooter offset={offset} pageSize={state.pageSize} total={shown ? shown.length : null}
      onPage={(o) => setState((q) => ({ ...q, apage: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, apage: 1, page: 1 }))} hints={phone ? null : keyHints} />
  )
  let body
  if (error && !read) body = <div className={s.emptyCentre}><ReadError thing="the stock as of this date" error={error} shown={false} onRetry={retry} reading={reading} /></div>
  else if (!shown) body = <GridLoadingOverlay rows={5} />
  else if (shown.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...(state.aq ? { title: 'No products match', message: 'Clear the search to see every row.', action: { label: 'Clear the search', onClick: () => { setDraft(''); setState((q) => ({ ...q, aq: '', apage: 1 })) } } } : { title: `No own stock on ${dayLabel}`, message: 'No own warehouse held a product at the end of this day.' })} /></div>
  else if (phone) body = <AsOfCards rows={pageRows} dayLabel={dayLabel} productHref={productHref} />
  else body = <NexusGrid<AsOfLocRow> domLayout="autoHeight" rows="two-line" density="compact" rowData={pageRows} getRowId={ROW_ID} columnDefs={columns} defaultColDef={DEFAULT_COLDEF} context={context} suppressCellFocus={false} />

  return (
    <section id="valuation-as-of" className={s.section} aria-labelledby="valuation-as-of-h">
      <div className={s.sectionHead}>
        <h2 id="valuation-as-of-h" className={s.sectionTitle}>As of a date</h2>
        <span className={s.sub}>Units on hand at the end of a past day, rebuilt from the movements</span>
      </div>
      {error && read && <Banner tone="warning" title="Could not refresh the stock as of this date" action={<Button size="sm" onClick={retry}>Try again</Button>}>{error}</Banner>}
      {gapBanner}
      <GridCard
        toolbar={(
          <GridToolbar count={read ? <><b>{(shown?.length ?? 0).toLocaleString('en-GB')}</b> product × warehouse rows on {dayLabel}{valued && <> · <b>{pastValueWords(worth)}</b></>}{read.then.cut ? ' (first 5,000 products)' : ''}</> : undefined}
            right={phone ? undefined : <Button size="sm" heldReason={reading ? 'Reading the stock of this day…' : error ? 'The stock of this day could not be read' : shown?.length ? null : 'No rows to export'} onClick={exportDay}>Export CSV</Button>}>
            {form}
          </GridToolbar>
        )}
        footer={footer}
      >
        {body}
      </GridCard>
      {read && valued && <p className={s.note}>{pastValueNote(worth, dayLabel)}</p>}
    </section>
  )
}

function AsOfCards({ rows, dayLabel, productHref }: { rows: readonly AsOfLocRow[]; dayLabel: string; productHref: (sku: string) => string }) {
  return (
    <ul className={s.plainList} aria-label="Stock as of a date">
      {rows.map((r) => (
        <li key={r.id}>
          {r.sku === '—' ? <span>{r.title}</span> : <Link href={productHref(r.sku)} scroll={false} className="nds-cell-title-link">{r.title}</Link>}
          <span className={s.sub}>{r.sku} · {r.code}{r.fba ? ' · Amazon’s number' : ''}</span>
          <span className={s.listNums}>{dayLabel}: <b>{r.then}</b> · Today: <b>{r.now ?? '—'}</b>{!r.exact && <> <Tag tone="warning">worked back</Tag></>}</span>
          {r.cost !== undefined && <span className={s.listNums}>Value: <PastValueCell inline units={r.then} cost={r.cost} /></span>}
        </li>
      ))}
    </ul>
  )
}

// ── Cost layers ──

function LayersSection({ state, setState, phone, writeHeld, levels, keyHints }: HistoryProps) {
  const { toast } = useToast()
  const products = useMemo(() => {
    const m = new Map<string, { id: string; sku: string; name: string }>()
    for (const l of levels ?? []) m.set(l.product.sku, { id: l.product.id, sku: l.product.sku, name: l.product.name })
    return [...m.values()].sort((a, b) => a.sku.localeCompare(b.sku))
  }, [levels])
  const product = products.find((x) => x.sku === state.sku) ?? null
  const [read, setRead] = useState<CostLayersAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    setRead(null)
    setError(null)
    if (!product) return
    const ctl = new AbortController()
    setReading(true)
    readCostLayers(product.id, ctl.signal)
      .then((a) => setRead(a))
      .catch((e: unknown) => { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : 'The cost layers did not answer.') })
      .finally(() => { if (!ctl.signal.aborted) setReading(false) })
    return () => ctl.abort()
  }, [product, tick])
  const retry = useCallback(() => setTick((t) => t + 1), [])
  const rows = useMemo(() => (read ? layerRows(read.layers) : null), [read])
  const totals = rows ? layerTotals(rows) : null
  const asked = (state.lpage - 1) * state.pageSize
  const offset = rows && asked < rows.length ? asked : 0
  const pageRows = useMemo(() => (rows ?? []).slice(offset, offset + state.pageSize), [rows, offset, state.pageSize])

  const [running, setRunning] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const runRecompute = async () => {
    if (!product || running) return
    setRunning(true)
    const before = read?.product.weightedAvgCostCents ?? null
    const a = await recomputeWac(newRun(), product.id)
    setRunning(false)
    if (a.ok && a.body) { setRefusal(null); toast(`WAC of ${product.sku}: ${centsWords(before)} → ${centsWords(a.body.weightedAvgCostCents)}`, 'success') }
    else setRefusal(`The WAC of ${product.sku} was not recomputed: ${a.error ?? 'no answer'}`)
    retry()
  }

  const wac = read?.product.weightedAvgCostCents
  const head = read && totals && (
    <span className={s.layerHead}>
      <span>WAC <b>{wac ? centsWords(wac) : '—'}</b> · {unitsWords(totals.left)} left · {moneyWords(totals.value)}</span>
      {!phone && <Button size="sm" heldReason={writeHeld ?? (running ? 'Recomputing…' : null)} onClick={() => void runRecompute()}><RefreshCw size={13} aria-hidden /> Recompute WAC</Button>}
    </span>
  )
  const footer = (
    <AreaGridFooter offset={offset} pageSize={state.pageSize} total={rows ? rows.length : product ? null : 0}
      onPage={(o) => setState((q) => ({ ...q, lpage: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, lpage: 1, page: 1 }))} hints={phone ? null : keyHints} />
  )
  let body
  if (!product && state.sku && !levels) body = <GridLoadingOverlay rows={4} />
  else if (!product) body = <div className={s.emptyCentre}><GridNoRowsOverlay title={state.sku ? `${state.sku} has no own stock level` : 'Pick a product'} message="Its cost layers show here: every receipt, what is left of it and at what cost." /></div>
  else if (error) body = <div className={s.emptyCentre}><ReadError thing="the cost layers" error={error} shown={false} onRetry={retry} reading={reading} /></div>
  else if (!rows) body = <GridLoadingOverlay rows={4} />
  else if (rows.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay title="No cost layers yet" message="A layer is made when stock is received with a cost." /></div>
  else if (phone) body = <LayerCards rows={pageRows} />
  else body = <NexusGrid<LayerRow> domLayout="autoHeight" rows="two-line" density="compact" rowData={pageRows} getRowId={ROW_ID} columnDefs={LAYER_COLUMNS} defaultColDef={DEFAULT_COLDEF} suppressCellFocus={false} />

  return (
    <section id="valuation-layers" className={s.section} aria-labelledby="valuation-layers-h">
      <div className={s.sectionHead}>
        <h2 id="valuation-layers-h" className={s.sectionTitle}>Cost layers</h2>
        <span className={s.sub}>Each receipt adds a layer; sales and write-offs use them up (oldest first).</span>
      </div>
      {refusal && <ConflictBanner sentence={refusal} onReload={() => { setRefusal(null); retry() }} reading={reading} />}
      <GridCard
        toolbar={(
          <GridToolbar count={rows ? <><b>{rows.length}</b> layers · newest first · all layers, not only 10</> : undefined} right={head || undefined}>
            <Select size="sm" touch={phone} aria-label="Product" value={product?.sku ?? ''} onChange={(e) => setState((q) => ({ ...q, sku: e.target.value, lpage: 1 }))}>
              <option value="">{levels ? 'Pick a product…' : 'Reading the products…'}</option>
              {products.map((x) => <option key={x.sku} value={x.sku}>{x.name} ({x.sku})</option>)}
            </Select>
          </GridToolbar>
        )}
        footer={footer}
      >
        {body}
      </GridCard>
    </section>
  )
}

function LayerCards({ rows }: { rows: readonly LayerRow[] }) {
  return (
    <ul className={s.plainList} aria-label="Cost layers">
      {rows.map((r) => (
        <li key={r.id}>
          <span><b>{dayWords(r.receivedAt, true)}</b> · {r.from}</span>
          <span className={s.listNums}>{r.left} left of {r.unitsIn} · {moneyWords(r.unitCost)} · <b>{moneyWords(r.valueLeft)}</b>{r.usedUp && <> <Tag tone="neutral">Used up</Tag></>}</span>
        </li>
      ))}
    </ul>
  )
}

// ── Year-end ──

function YearEndSection({ state, setState, phone, writeHeld, currentYear }: HistoryProps) {
  const { toast } = useToast()
  const year = state.year || currentYear - 1
  const read = useAreaLive<unknown>({ url: yearEndUrl(year), stream: 'none', intervalMs: 0 })
  const v = useMemo(() => yearEnd(read.data), [read.data])
  const shownYear = v && v.year === year ? v : null
  const st = yearEndState(shownYear, year, currentYear)
  const [saving, setSaving] = useState(false)

  const yearPick = (
    <Select size="sm" touch={phone} aria-label="Year" value={String(year)} onChange={(e) => setState((q) => ({ ...q, year: Number(e.target.value) }))}>
      {yearChoices(currentYear).map((y) => <option key={y} value={y}>{y}</option>)}
    </Select>
  )
  const saveButton = !phone && (
    <Button size="sm" heldReason={writeHeld} onClick={() => setSaving(true)}><Save size={13} aria-hidden /> Save a snapshot now</Button>
  )

  let body
  if (read.readFailed) body = <ReadError thing="the year-end value" error={read.error ?? 'The server did not answer.'} shown={false} onRetry={read.refresh} reading={read.loading} />
  else if (!shownYear || !st) body = <GridLoadingOverlay rows={3} />
  else if (st === 'missing') {
    body = (
      <div className={s.emptyCentre}>
        <EmptyState icon={<Calculator size={20} aria-hidden />} title={`No snapshot for ${year}`}
          description={`No year-end value was saved for ${year}. Pick another year, or save one now (it uses today’s cost layers and says so).`}
          action={<span className={s.headerEnd}><Button size="sm" touch={phone} onClick={() => setState((q) => ({ ...q, year: Math.min(year + 1, currentYear) }))}>Pick {Math.min(year + 1, currentYear)}</Button>{saveButton}</span>} />
      </div>
    )
  } else {
    body = (
      <div className={s.twoCol}>
        <div className={s.card}>
          <SummaryTable stackOnPhone label={`Year-end value ${year} by warehouse`} columns={YE_COLUMNS} align={YE_ALIGN} density="roomy" rows={[
            ...shownYear.byLocation.map((l) => ({ id: l.code, cells: [<span key="w">{l.code}{l.name ? <span className="nds-summary-sub"> · {l.name}</span> : null}</span>, l.units.toLocaleString('en-GB'), centsWords(l.valueCents)] })),
            { id: '__total', tone: 'total' as const, cells: [<b key="t">Total</b>, <b key="u">{shownYear.units.toLocaleString('en-GB')}</b>, <b key="v">{centsWords(shownYear.valueCents)}</b>] },
          ]} />
          <SummaryTable stackOnPhone label={`Not inside the year-end value ${year}`} columns={NOT_INSIDE_COLUMNS} align={YE_ALIGN} density="roomy" rows={[
            { id: 'on-top', cells: ['Transport, customs, insurance, broker', '—', shownYear.onTopCents == null ? NOT_KEPT : centsWords(shownYear.onTopCents)] },
            {
              id: 'amazon',
              cells: [
                <span key="a">Goods at Amazon{shownYear.amazon && shownYear.amazon.others.length > 0 ? <span className="nds-summary-sub"> · Amazon also says: {amazonOthers(shownYear.amazon.others)}</span> : null}</span>,
                shownYear.amazon == null ? '—' : shownYear.amazon.units.toLocaleString('en-GB'),
                shownYear.amazon == null ? NOT_KEPT : <span key="v">{centsWords(shownYear.amazon.valueCents)}{shownYear.amazon.unitsWithoutCost > 0 ? <span className="nds-summary-sub"> · {unitsWords(shownYear.amazon.unitsWithoutCost)} without a cost</span> : null}</span>,
              ],
            },
          ]} />
          <p className={s.note}>Whether these two belong inside is for the accountant to say.</p>
        </div>
        <div className={s.card}>
          {savedLate(shownYear) && <Banner tone="warning" title={`Saved on ${savedLate(shownYear)}, after the year was over`}>It holds the stock of that day, not of 31 December {year}.</Banner>}
          {checkWords(shownYear.check) && (
            <Banner tone="warning" title="This value is not sure">
              {checkWords(shownYear.check)} {st === 'live' ? <a className={s.link} href="#valuation-check">Compare and put right</a> : 'It was so on the day the value was saved.'}
            </Banner>
          )}
          {st === 'snapshot' && !shownYear.check && <Banner tone="info" title="Not compared">When this value was saved, nobody compared the cost layers with the shelves.</Banner>}
          <dl className={s.factsGrid}>
            <div><dt>Costing method</dt><dd>{shownYear.methods.length ? shownYear.methods.map(methodWords).join(' · ') : '—'}</dd></div>
            <div><dt>VAT</dt><dd>{shownYear.vat}</dd></div>
            <div><dt>Currency</dt><dd>{shownYear.currencies.join(' · ') || '—'}</dd></div>
            <div><dt>Snapshot</dt><dd>{savedWords(shownYear, st)}{st === 'live' && <> <Tag tone="info">live</Tag></>}</dd></div>
            <div><dt>Saved by</dt><dd>{savedByWords(shownYear)}</dd></div>
            <div><dt>Note for the accountant</dt><dd>{shownYear.notes ? `“${shownYear.notes}”` : '—'}</dd></div>
          </dl>
          {!phone && (
            <div className={s.cardActions}>
              {saveButton}
              <Button size="sm" onClick={() => downloadCsv(`year-end-value-${year}${st === 'live' ? '-not-saved-yet' : ''}.csv`, toCsv(yearEndLines(shownYear, st), YEAR_END_FILE))}>Export CSV</Button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <section id="valuation-year-end" className={s.section} aria-labelledby="valuation-year-end-h">
      <div className={s.sectionHead}>
        <h2 id="valuation-year-end-h" className={s.sectionTitle}>Year-end value (rimanenze finali)</h2>
        {yearPick}
      </div>
      {read.refreshFailed && <Banner tone="warning" title="Could not refresh the year-end value" action={<Button size="sm" onClick={read.refresh}>Try again</Button>}>{read.error}</Banner>}
      {body}
      {saving && (
        <SaveSnapshotDialog year={year} currentYear={currentYear} note={shownYear?.notes ?? ''} onClose={() => setSaving(false)}
          onDone={() => { setSaving(false); toast(`Year-end ${year} saved`, 'success'); read.refresh() }} />
      )}
    </section>
  )
}

function SaveSnapshotDialog({ year, currentYear, note, onClose, onDone }: { year: number; currentYear: number; note: string; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState(note)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [run] = useState(newRun)
  const go = async () => {
    if (busy) return
    setBusy(true)
    const a = await saveSnapshot(run, year, text.trim() || null)
    setBusy(false)
    if (a.ok) onDone()
    else setRefusal(`The ${year} snapshot was not saved: ${a.error ?? 'no answer'}`)
  }
  return (
    <Modal open onClose={onClose} size="md" title={`Save the year-end ${year} snapshot`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" heldReason={busy ? 'Saving…' : null} onClick={() => void go()}>Save snapshot</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <p className={s.confirmLine}>
          It saves the value of today’s cost layers under {year}{year < currentYear ? ' — the server does not rebuild a past year, so the note should say when it was taken' : ''}. A snapshot already saved for {year} is replaced; its numbers stay in the audit log.
        </p>
        <Field label="Note for the accountant">
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Goods held by Amazon FBA are listed apart." />
        </Field>
      </form>
    </Modal>
  )
}

