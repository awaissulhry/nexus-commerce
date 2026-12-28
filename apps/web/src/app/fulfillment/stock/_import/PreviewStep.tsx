'use client'

/**
 * ISR v2 ST-16 — step 4 · Preview (boards S11, S11P).
 *
 *   Scope line   file · rows · Mode · Target · Location · the columns it carries · Pin as channel override · Change mapping
 *   Bar          "What the file does": Changes · Unchanged · Skipped · Errors (a part filters the sheet)
 *   Sheet        search, Status, Brand, Clear · Errors CSV · Preview CSV (the rows shown); the rows; the shared footer
 *   Apply bar    "Recalculating 1 row… Apply waits until it is done." · Back · Skip the N errors · Apply N changes
 *   409          the server's sentence + "Load the new numbers" (a new preview, a new draft)
 *   Phone        cards, errors first, the Qty field on each card; a sticky bar with Back and Apply
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Download, RefreshCw, Search } from 'lucide-react'
import { StageBar, type StageTone } from '@/design-system/charts/stage-bar'
import {
  GridCard, GridNoRowsOverlay, GridSearchSlot, NexusGrid, downloadCsv, useGridShortcuts,
  type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Checkbox, Input, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import {
  KIND_WORDS, ROW_KINDS, columnFor, errorsCsv, errorsFirst, filterPreview, kindCounts, modeWords, pageOf,
  previewBrands, previewCsv, rowError, rowTag, targetWords, type PreviewRow, type RowKind,
} from './importModel'
import { BufferView, ChannelLines, FollowView, FromTo, PREVIEW_COLUMNS, PREVIEW_DEFAULT_COLDEF, QtyField, type PreviewGridContext } from './previewColumns'
import type { ImportWizard } from './useImportWizard'
import s from './import.module.css'

const ROW_ID: NonNullable<NexusGridProps<PreviewRow>['getRowId']> = (p) => String(p.data._idx)
const KIND_BAR: Record<RowKind, StageTone> = { change: 'good', unchanged: 'neutral', skipped: 'warn', error: 'bad' }
const CARD_COLUMNS: ColDef<PreviewRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.productName ?? p.data?.raw ?? '' },
  { colId: 'row', headerName: 'Row' },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'numbers', headerName: 'Numbers' },
  { colId: 'qty', headerName: 'Qty' },
]
const CARD_ROW_ID = (r: PreviewRow) => String(r._idx)

export interface PreviewStepProps {
  w: ImportWizard
  phone: boolean
  held: string | null
  locationName: string
  productHref: (sku: string) => string
  liveNote: ReactNode
}

export function PreviewStep({ w, phone, held, locationName, productHref, liveNote }: PreviewStepProps) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<RowKind | null>(null)
  const [brands, setBrands] = useState<string[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const counts = useMemo(() => kindCounts(w.rows, w.target), [w.rows, w.target])
  const total = w.rows.length
  const errors = counts.error
  const filtered = useMemo(() => filterPreview(phone ? errorsFirst(w.rows, w.target) : w.rows, w.target, q, kind, brands), [w.rows, w.target, q, kind, brands, phone])
  const brandOptions = useMemo(() => previewBrands(w.rows), [w.rows])
  const shown = useMemo(() => pageOf(filtered, page, pageSize), [filtered, page, pageSize])
  const sendable = w.rows.filter((r) => r.productId && !rowError(r)).length
  const applyLabel = counts.change > 0 ? `Apply ${counts.change.toLocaleString('en-GB')} ${counts.change === 1 ? 'change' : 'changes'}` : `Apply ${sendable} ${sendable === 1 ? 'row' : 'rows'}`
  const applyHeld = held
    ?? (w.recalculating ? 'Recalculating: Apply waits until it is done' : null)
    ?? (w.busy ? 'Sending…' : null)
    ?? (sendable === 0 ? 'No row can be applied: fix or skip the errors' : null)

  // ── Grid ──
  const ctxRef = useRef<PreviewGridContext>(null as unknown as PreviewGridContext)
  ctxRef.current = { target: w.target, mode: w.mode, productHref, onQty: w.editQty, held }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' },
    { keyLabel: 'Enter', label: 'Take the Qty, next row' },
    { keyLabel: 'Esc', label: 'Put the Qty back' },
    { keyLabel: 'r', label: 'Refresh' },
  ]

  const clear = useCallback(() => { setQ(''); setKind(null); setBrands([]); setPage(1) }, [])
  const dimensions: FilterDimension[] = [
    {
      key: 'status', label: 'Status', kind: 'listbox',
      options: [{ value: '', label: 'Any' }, ...ROW_KINDS.map((k) => ({ value: k, label: `${KIND_WORDS[k]} · ${counts[k]}` }))],
      value: kind ?? '', onChange: (v) => { setKind((v || null) as RowKind | null); setPage(1) },
    },
    { key: 'brand', label: 'Brand', kind: 'multiselect', options: brandOptions, value: brands, onChange: (v) => { setBrands(v); setPage(1) }, heldReason: brandOptions.length > 1 || brands.length ? null : 'Every row has the same brand.' },
  ]
  const columns = [
    'SKU', 'Qty',
    ...(['follow', 'buffer', 'unitCost', 'notes', 'channel', 'marketplace'] as const)
      .filter((f) => columnFor(w.colMap, f))
      .map((f) => ({ follow: 'Follow', buffer: 'Buffer', unitCost: 'Unit cost', notes: 'Notes', channel: 'Channel', marketplace: 'Market' }[f])),
  ]

  const scope = w.parsedFile && (
    <div className={s.scope}>
      <span><b className={s.mono}>{w.parsedFile.filename}</b> · {total.toLocaleString('en-GB')} rows</span>
      <span>Mode <b>{modeWords(w.mode)}</b></span>
      <span>Target <b>{targetWords(w.target)}</b></span>
      <span>Location <b>{locationName}</b></span>
      {!phone && <span>Columns: {columns.join(' · ')}</span>}
      {w.target !== 'WAREHOUSE' && <Checkbox checked={w.pinOverride} onChange={(e) => w.setPinOverride(e.target.checked)} label="Pin as channel override" />}
      <Button size="sm" variant="link" onClick={() => w.setStep('MAP')}>Change mapping</Button>
    </div>
  )

  const bar = (
    <StageBar
      label="What the file does"
      title="What the file does"
      summary={<><b>{total.toLocaleString('en-GB')}</b> rows{errors ? <> · <span className={s.danger}>{errors} {errors === 1 ? 'error' : 'errors'}</span></> : null}</>}
      noun="rows"
      percent
      segments={ROW_KINDS.map((k) => ({ id: k, label: phone ? { change: 'Change', unchanged: 'Same', skipped: 'Skip', error: 'Error' }[k] : KIND_WORDS[k], value: counts[k], tone: KIND_BAR[k], heldReason: `No row is ${KIND_WORDS[k].toLowerCase()}` }))}
      selected={kind}
      onSelect={(id) => { setKind((id as RowKind | null) ?? null); setPage(1) }}
      phone="grid"
      size={phone ? 'sm' : undefined}
    />
  )

  const conflict = w.conflict && <ConflictBanner sentence={w.conflict} onReload={() => void w.reloadPreview()} reading={w.busy} />
  const recalcNote = w.recalculating && <span className={s.applyNote} role="status"><RefreshCw size={13} aria-hidden /> Recalculating… Apply waits until it is done.</span>
  const skipButton = errors > 0 && (
    <Button size="sm" touch={phone} active={w.skipErrors} aria-pressed={w.skipErrors} onClick={() => w.setSkipErrors(!w.skipErrors)}>
      {w.skipErrors ? `${errors} ${errors === 1 ? 'error' : 'errors'} left out · keep them` : `Skip the ${errors} ${errors === 1 ? 'error' : 'errors'}`}
    </Button>
  )
  const applyButton = (
    <Button size="sm" variant="primary" touch={phone} heldReason={applyHeld} onClick={() => void w.applyNow()}>
      <Check size={14} aria-hidden /> {phone ? `Apply ${counts.change || sendable}` : applyLabel}
    </Button>
  )
  const noRows = q || kind || brands.length
    ? { title: 'No row matches', message: 'Clear a filter to see every row.', action: { label: 'Clear filters', onClick: clear } }
    : { title: 'The file has no rows', message: 'Go back and choose another file.' }

  if (phone) {
    const fields = {
      row: { role: 'aside' as const, draw: (r: PreviewRow) => { const t = rowTag(r, w.target); return <Tag tone={t.tone}>{t.words}</Tag> } },
      sku: { role: 'subtitle' as const, draw: (r: PreviewRow) => <span className={`${s.mono} nds-cell-sub`}>{r.resolvedSku ?? r.raw}</span> },
      numbers: {
        role: 'subtitle' as const,
        draw: (r: PreviewRow) => (
          <dl className={s.facts}>
            {w.target !== 'CHANNEL' && <><dt>Warehouse</dt><dd><FromTo from={r.currentWarehouseQty} to={r._qtyEmpty ? '?' : r.wouldBeWarehouseQty} /></dd></>}
            {w.target !== 'WAREHOUSE' && <><dt>Channel</dt><dd><ChannelLines row={r} target={w.target} /></dd></>}
            {(r.follow || r.buffer !== undefined) && <><dt>Follow · Buffer</dt><dd><FollowView raw={r.follow} /> · <BufferView value={r.buffer} /></dd></>}
            {rowError(r) && w.target === 'WAREHOUSE' && <><dt>Why</dt><dd><ChannelLines row={r} target={w.target} /></dd></>}
          </dl>
        ),
      },
      qty: {
        role: 'footer' as const,
        draw: (r: PreviewRow) => (r.productId ? <QtyField row={r} onQty={w.editQty} held={held} wide /> : null),
      },
    }
    return (
      <div className={s.cardBody}>
        {bar}
        {conflict}
        <GridCardList<PreviewRow>
          touch
          className={s.phoneList}
          label="Preview rows"
          rows={shown}
          rowId={CARD_ROW_ID}
          columns={CARD_COLUMNS}
          fields={fields}
          hrefOf={(r) => (r.resolvedSku ? productHref(r.resolvedSku) : null)}
          linkAs={Link}
          count={<span className={s.phoneMeta}><span>{filtered.length.toLocaleString('en-GB')} rows · errors first</span>{liveNote}</span>}
          state={shown.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
        />
        {filtered.length > pageSize && (
          <AreaGridFooter offset={(page - 1) * pageSize} pageSize={pageSize} total={filtered.length} onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} />
        )}
        <div className={s.phoneBar}>
          {recalcNote}
          {skipButton}
          <div className={s.rowFill}>
            <Button touch onClick={() => w.setStep('RESOLVE')}>Back</Button>
            {applyButton}
          </div>
        </div>
        <p className={s.foot}>Apply runs as one job you can cancel, and revert once.</p>
      </div>
    )
  }

  const toolbar = (
    <>
      <GridToolbar
        count={<><b>Preview</b> · {filtered.length.toLocaleString('en-GB')}{filtered.length !== total ? ` of ${total.toLocaleString('en-GB')}` : ''} rows</>}
        right={(
          <span className={s.toolbarEnd}>
            <Button size="sm" variant="quiet" heldReason={errors ? null : 'No errors'} onClick={() => downloadCsv('import-errors.csv', errorsCsv(w.rows))}><Download size={13} aria-hidden /> Errors CSV</Button>
            <Button size="sm" variant="quiet" heldReason={filtered.length ? null : 'No rows to export'} onClick={() => downloadCsv(filtered.length === total ? 'import-preview.csv' : 'import-preview-filtered.csv', previewCsv(filtered, w.target))}><Download size={13} aria-hidden /> Preview CSV</Button>
          </span>
        )}
      >
        <GridSearchSlot>
          <Input ref={searchRef} type="search" size="sm" aria-label="Search SKU or product" placeholder="Search SKU or product" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
        </GridSearchSlot>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clear} activeCount={(q ? 1 : 0) + (kind ? 1 : 0) + (brands.length ? 1 : 0)} />
      </GridToolbar>
    </>
  )

  return (
    <div ref={hostRef} className={s.cardBody}>
      {scope}
      {bar}
      {conflict}
      <div className={s.gridWrap}>
        <GridCard
          toolbar={toolbar}
          footer={<AreaGridFooter offset={(page - 1) * pageSize} pageSize={pageSize} total={filtered.length} onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} hints={keyHints} />}
        >
          {shown.length === 0
            ? <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
            : (
              <NexusGrid<PreviewRow>
                domLayout="autoHeight"
                rows="two-line"
                density="compact"
                rowData={shown}
                getRowId={ROW_ID}
                columnDefs={PREVIEW_COLUMNS}
                defaultColDef={PREVIEW_DEFAULT_COLDEF}
                context={context}
                suppressCellFocus={false}
              />
            )}
        </GridCard>
      </div>
      <div className={s.applyBar}>
        {recalcNote}
        <Button size="sm" onClick={() => w.setStep('RESOLVE')}>Back</Button>
        {skipButton}
        {applyButton}
      </div>
      <p className={s.foot}>
        Follow, Buffer and Unit cost columns are applied with the stock. Apply claims this preview once: a second click or a second tab gets “already applied”.
        SET applies against the count at apply time: a product sold or received since this preview is refused as “changed since the preview”, never overwritten.
      </p>
    </div>
  )
}

