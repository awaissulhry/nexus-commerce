'use client'

import { memo, useMemo } from 'react'
import { Camera, ChevronDown, Columns3, MoreHorizontal, PackageSearch, Paperclip, PencilLine, Plus, Search, Send, X } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { Thumbnail } from '@nexus/ui/components'
import { GridSheet, NexusGrid, groupToneClasses, gridGeometry, type ColDef, type ColGroupDef, type ICellRendererParams } from '@nexus/ui/grid'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import type { Locale } from '../../i18n/locales'
import { MediaStrip, Textarea } from '../../i18n/ds-parts'
import type { GridDoor, NewWindowModel, NewWindowRow } from '../design-model'
import { WISH_WORDS, amountWords } from './ReturnsGridCells'

/**
 * s4 design (N29) — "New return or claim" in session 2's New order frame (their design shot 1 · 8, plan § The grid): the title and a
 * small save note, the top fields (the office picks the customer first; Your reference, Message to the factory, Attach), the bar
 * "Rows  N rows · M pieces" with Add from orders…, Columns and Add rows, session 2's lines grid in "returns" mode with its band header —
 * WHAT (Item, Size, Reason, You want, Note) · HOW MANY (Pieces) · PHOTOS · MONEY (Your amount, only with the price right) · ⋯ — six
 * rows to start, the foot "N rows · empty rows are never sent", then Discard / Send to the factory. An empty row's Item offers the
 * delivered lines and "Free row — use your own words" (drawn open on row 3). Draft A: kept in this browser until Send or Discard.
 * Under 640 px: one card per row, as session 2's phone.
 */

type Ctx = { readonly locale: Locale }
type Row = NewWindowRow & { readonly no: number }
type Params = ICellRendererParams<Row, unknown, Ctx> & { readonly col: string }

const photosOf = (row: NewWindowRow) => (row.photos ?? []).map((photo) => ({ id: photo.id, type: 'IMAGE' as const, preview: photo.url, alt: photo.alt }))

const Cell = memo(function Cell(params: Params) {
  const row = params.data
  const ctx = params.context
  if (!row || !ctx) return null
  const empty = row.kind === 'EMPTY'
  switch (params.col) {
    case 'item':
      if (empty) return <span className="fw-prs-ph">Choose or type…</span>
      if (row.kind === 'FREE')
        return (
          <span className="fw-rgr-pcell">
            <span className="fw-rgr-pcell-tile is-free" aria-hidden>
              <PencilLine size={15} />
            </span>
            <span className="fw-rgr-two">
              <span className="fw-prs-ell">
                <span className="fw-rgr-free">Free row</span> {row.text}
              </span>
              <span className="fw-rgr-sub">Your words</span>
            </span>
          </span>
        )
      return (
        <span className="fw-rgr-pcell">
          <Thumbnail src={row.photos?.[0]?.url ?? null} alt="" hoverPreview={false} />
          <span className="fw-rgr-two">
            <span className="fw-prs-ell">{row.product}</span>
            <span className="fw-rgr-sub">{row.order} · delivered</span>
          </span>
        </span>
      )
    case 'size':
      return empty ? null : row.size ? <Pick words={row.size} /> : <span className="fw-prs-muted">—</span>
    case 'reason':
      return empty ? null : <Pick words={row.reason ?? ''} />
    case 'wish':
      return empty ? null : <Pick words={row.wish ? WISH_WORDS[row.wish] : ''} />
    case 'note':
      return empty || !row.note ? null : <span className="fw-prs-ell">{row.note}</span>
    case 'pieces':
      if (empty) return null
      return (
        <span className="fw-prs-num">
          {row.pieces}
          {row.canReturn ? <span className="fw-prs-muted"> of {row.canReturn}</span> : null}
        </span>
      )
    case 'photos':
      if (empty) return null
      return (
        <span className="fw-rgr-photos">
          {row.photos && row.photos.length > 0 ? <MediaStrip items={photosOf(row)} label={`Row ${row.no}`} limit={2} /> : null}
          <button type="button" className="fw-rgr-addphoto" aria-label={`Add photos to row ${row.no}`} title="Add photos (drop or paste works too)">
            <Camera size={13} aria-hidden />
            <Plus size={10} aria-hidden className="fw-rgr-addphoto-plus" />
          </button>
        </span>
      )
    case 'amount':
      if (empty) return null
      return row.amount ? <span className="fw-prs-num">{amountWords(row.amount, ctx.locale)}</span> : <span className="fw-prs-muted">—</span>
    case 'acts':
      return empty ? null : (
        <Button size="sm" variant="quiet" className="icon fw-rgr-more" aria-label={`More for row ${row.no}: Copy row · Take out`}>
          <MoreHorizontal size={16} aria-hidden />
        </Button>
      )
    default:
      return null
  }
})

function Pick({ words }: { words: string }) {
  return (
    <span className="fw-rgr-win-pick">
      <span className="fw-prs-ell">{words}</span>
      <ChevronDown size={13} aria-hidden className="fw-rgr-win-caret" />
    </span>
  )
}

type Col = { readonly id: string; readonly head: string; readonly width: number; readonly flex?: number; readonly num?: boolean }
type WinBand = { readonly id: string; readonly label: string; readonly tone: string; readonly columns: readonly Col[]; readonly pinned?: 'right' }

const bandsOf = (seesPrices: boolean): WinBand[] => [
  {
    id: 'what',
    label: 'What',
    tone: 'blue',
    columns: [
      { id: 'item', head: 'Item', width: 260, flex: 1 },
      { id: 'size', head: 'Size', width: 84 },
      { id: 'reason', head: 'Reason', width: 132 },
      { id: 'wish', head: 'You want', width: 132 },
      { id: 'note', head: 'Note', width: 208 },
    ],
  },
  { id: 'howmany', label: 'How many', tone: 'emerald', columns: [{ id: 'pieces', head: 'Pieces', width: 100, num: true }] },
  { id: 'photos', label: 'Photos', tone: 'violet', columns: [{ id: 'photos', head: 'Photos', width: 140 }] },
  ...(seesPrices ? [{ id: 'money', label: 'Money', tone: 'orange', columns: [{ id: 'amount', head: 'Your amount', width: 116, num: true }] }] : []),
  { id: 'acts', label: '', tone: 'slate', columns: [{ id: 'acts', head: '', width: 48 }], pinned: 'right' },
]

export function NewReturnWindow({ model, door, seesPrices, narrow, locale }: { model: NewWindowModel; door: GridDoor; seesPrices: boolean; narrow: boolean; locale: Locale }) {
  const rows = useMemo<Row[]>(() => model.rows.map((row, index) => ({ ...row, no: index + 1 })), [model.rows])
  const filled = rows.filter((row) => row.kind !== 'EMPTY')
  const pieces = filled.reduce((total, row) => total + Number(row.pieces ?? 0), 0)
  const columns = useMemo<Array<ColGroupDef<Row>>>(
    () =>
      bandsOf(seesPrices).map((band) => ({
        groupId: `band-${band.id}`,
        headerName: band.label,
        headerClass: [...groupToneClasses(band.tone, false), 'fw-prs-band', `fw-prs-band-${band.tone}`, `fw-rgr-band-${band.tone}`],
        children: band.columns.map(
          (column): ColDef<Row> => ({
            colId: column.id,
            headerName: column.head,
            width: column.width,
            ...(column.flex ? { flex: column.flex, minWidth: column.width } : {}),
            ...(band.pinned ? { pinned: band.pinned, lockPinned: true } : {}),
            headerClass: column.num ? 'nds-ag-head-num' : undefined,
            cellRenderer: Cell,
            cellRendererParams: { col: column.id },
            cellClass: ['fw-prs-cell', ...(column.num ? ['fw-prs-cell-num'] : []), ...(column.id === 'acts' ? ['fw-rgr-cell-acts'] : [])],
            resizable: true,
            sortable: false,
            suppressMovable: true,
            suppressHeaderMenuButton: true,
          }),
        ),
      })),
    [seesPrices],
  )
  const context = useMemo<Ctx>(() => ({ locale }), [locale])
  const rowSelection = useMemo(() => ({ mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false }) as const, [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, pinned: 'left' as const }), [])
  const send = `Send to the factory (${filled.length} ${filled.length === 1 ? 'row' : 'rows'})`

  const head = (
    <header className="fw-rgr-new-head">
      <h2 className="fw-rgr-new-title">New return or claim</h2>
      <span className="fw-rgr-new-saved">{narrow ? 'Kept here' : 'Kept on this device until you send'}</span>
      <span className="fw-prs-grow" />
      {!narrow && (
        <Button size="sm" variant="quiet">
          Make it small
        </Button>
      )}
      <Button size="sm" variant="quiet" className="icon" aria-label="Close (the rows stay on this device)">
        <X size={16} aria-hidden />
      </Button>
    </header>
  )

  const fields = (
    <div className="fw-rgr-new-fields">
      {door === 'office' && (
        <label className="fw-rgr-field fw-rgr-field-customer">
          <span className="fw-rgr-field-k">Customer</span>
          <Input value={model.customer ?? ''} readOnly />
        </label>
      )}
      <label className="fw-rgr-field fw-rgr-field-ref">
        <span className="fw-rgr-field-k">{door === 'portal' ? 'Your reference' : 'Their reference'}</span>
        <Input value={model.yourRef} readOnly />
      </label>
      <label className="fw-rgr-field fw-rgr-field-note">
        <span className="fw-rgr-field-k">Message to the factory</span>
        <Textarea value={model.note} readOnly rows={narrow ? 3 : 2} honourRows />
      </label>
      <span className="fw-rgr-new-attach">
        {model.attachments.map((name) => (
          <span key={name} className="fw-rgr-new-chip">
            <Paperclip size={13} aria-hidden /> {name}
          </span>
        ))}
        <Button size="sm" variant="quiet">
          <Paperclip size={14} aria-hidden /> Attach
        </Button>
      </span>
    </div>
  )

  const bar = (
    <div className="fw-rgr-new-bar">
      <b className="fw-rgr-new-bar-k">Rows</b>
      <span className="fw-prs-muted">
        {filled.length} {filled.length === 1 ? 'row' : 'rows'} · {pieces} {pieces === 1 ? 'piece' : 'pieces'}
      </span>
      <span className="fw-prs-grow" />
      <Button size="sm">
        <PackageSearch size={14} aria-hidden /> Add from orders…
      </Button>
      {narrow ? (
        <Button size="sm" variant="quiet" className="icon" aria-label="Columns">
          <Columns3 size={15} aria-hidden />
        </Button>
      ) : (
        <>
          <Button size="sm">
            <Columns3 size={14} aria-hidden /> Columns
          </Button>
          <Button size="sm">
            <Plus size={14} aria-hidden /> Add rows
          </Button>
        </>
      )}
    </div>
  )

  const grid = (
    <div className="fw-rgr-win-gridwrap has-pick">
      <GridSheet density="compact" gutter={0} height={30 + 40 + rows.length * 40 + 2} className="fw-rgr-win-grid">
        <NexusGrid<Row>
          rowData={rows}
          columnDefs={columns}
          context={context}
          rowHeight={40}
          headerHeight={40}
          groupHeaderHeight={30}
          rowSelection={rowSelection}
          selectionColumnDef={selectionColumnDef}
          getRowId={(params) => params.data.id}
          emptyCells="blank"
          suppressNoRowsOverlay
        />
      </GridSheet>
      {/* An empty row's Item, opened (design only: drawn open on row 3) — session 2's in-cell list: search, groups, the free row last. */}
      <div className="fw-rgr-pick" role="listbox" aria-label="Item of row 3" style={{ top: 30 + 40 + 3 * 40 + 2 }}>
        <span className="fw-rgr-pick-search">
          <Search size={14} aria-hidden /> <span>jacket</span>
          <span className="fw-prs-grow" />
          <span className="fw-prs-muted">↑↓ Enter</span>
        </span>
        <span className="fw-rgr-pick-k">Delivered to you</span>
        <span className="fw-rgr-pick-o" role="option" aria-selected="true">
          <b>Touring jacket · 50</b>
          <span className="fw-prs-grow" />
          <span className="fw-prs-muted">Your order 13 · 1 can come back</span>
        </span>
        <span className="fw-rgr-pick-o" role="option" aria-selected="false">
          <b>Rain jacket · L</b>
          <span className="fw-prs-grow" />
          <span className="fw-prs-muted">Your order 14 · 3 can come back</span>
        </span>
        <span className="fw-rgr-pick-o is-held" role="option" aria-selected="false" aria-disabled="true">
          <b>Touring jacket · 52</b>
          <span className="fw-prs-grow" />
          <span>already asked in Case #7</span>
        </span>
        <span className="fw-rgr-pick-o is-free" role="option" aria-selected="false">
          <PencilLine size={14} aria-hidden /> <b>Free row</b>
          <span className="fw-prs-grow" />
          <span className="fw-prs-muted">use your own words: “jacket”</span>
        </span>
      </div>
    </div>
  )

  const foot = (
    <div className="fw-rgr-new-foot">
      <span>
        {rows.length} rows · one row per item and size · <b>empty rows are never sent</b>
      </span>
      <span className="fw-prs-grow" />
      <ListKeysInfo
        keys={[
          { keys: ['↑', '↓', '←', '→'], does: 'Move between cells' },
          { keys: ['↵'], does: 'Type in the cell, or open its list' },
          { keys: ['⌘', 'V'], does: 'Paste rows from Excel' },
          { keys: ['⌘', 'D'], does: 'Copy the row' },
          { keys: ['F2'], does: 'Open the row’s photos' },
        ]}
      />
    </div>
  )

  const acts = (
    <div className="fw-rgr-new-acts">
      {!narrow && <span className="fw-prs-muted">Photos upload when you send. You can add photos and change the rows until the factory approves.</span>}
      <span className="fw-prs-grow" />
      {narrow ? (
        <Button size="lg" block>
          <Plus size={16} aria-hidden /> Add rows
        </Button>
      ) : (
        <Button>Discard</Button>
      )}
      <Button variant="primary" size={narrow ? 'lg' : 'md'} block={narrow}>
        <Send size={14} aria-hidden /> {narrow ? `Send (${filled.length})` : send}
      </Button>
    </div>
  )

  const cards = (
    <div className="fw-rgr-win-cards">
      {rows.map((row) =>
        row.kind === 'EMPTY' ? (
          row.no === filled.length + 1 ? (
            <div key={row.id} className="fw-rgr-card fw-rgr-win-empty">
              <span className="fw-prs-ph">Row {row.no}: Choose or type…</span>
            </div>
          ) : null
        ) : (
          <article key={row.id} className="fw-rgr-card" aria-label={`Row ${row.no}`}>
            <div className="fw-rgr-card-head">
              {row.kind === 'FREE' ? (
                <span className="fw-rgr-pcell-tile is-free" aria-hidden>
                  <PencilLine size={15} />
                </span>
              ) : (
                <Thumbnail src={row.photos?.[0]?.url ?? null} alt="" hoverPreview={false} />
              )}
              <span className="fw-rgr-card-words">
                <span className="fw-rgr-card-row-title">
                  {row.kind === 'FREE' ? <span className="fw-rgr-free">Free row</span> : null}
                  {row.kind === 'FREE' ? row.text : row.product}
                </span>
                <span className="fw-rgr-card-sub">{row.kind === 'FREE' ? 'Your words' : `${row.order} · delivered`}</span>
              </span>
              <Button size="sm" variant="quiet" className="icon" aria-label={`More for row ${row.no}`}>
                <MoreHorizontal size={18} aria-hidden />
              </Button>
            </div>
            <dl className="fw-rgr-card-fields">
              <div>
                <dt>Size</dt>
                <dd>{row.size ?? '—'}</dd>
              </div>
              <div>
                <dt>Pieces</dt>
                <dd>
                  {row.pieces}
                  {row.canReturn ? <span className="fw-prs-muted"> of {row.canReturn}</span> : null}
                </dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{row.reason}</dd>
              </div>
              <div>
                <dt>You want</dt>
                <dd>{row.wish ? WISH_WORDS[row.wish] : '—'}</dd>
              </div>
              {seesPrices && (
                <div>
                  <dt>Your amount</dt>
                  <dd>{row.amount ? amountWords(row.amount, locale) : '—'}</dd>
                </div>
              )}
              {row.note && (
                <div>
                  <dt>Note</dt>
                  <dd>{row.note}</dd>
                </div>
              )}
            </dl>
            <div className="fw-rgr-card-photos">
              {row.photos && row.photos.length > 0 ? <MediaStrip items={photosOf(row)} label={`Row ${row.no}`} limit={4} /> : null}
              <Button size="sm" className="fw-rgr-card-add" aria-label={`Add photos to row ${row.no}`}>
                <Camera size={14} aria-hidden />
                <Plus size={12} aria-hidden />
              </Button>
            </div>
          </article>
        ),
      )}
    </div>
  )

  return (
    <section className={narrow ? 'fw-rgr-new is-narrow' : 'fw-rgr-new'} aria-label="New return or claim">
      {head}
      {fields}
      {bar}
      {narrow ? cards : grid}
      {!narrow && foot}
      {acts}
    </section>
  )
}
