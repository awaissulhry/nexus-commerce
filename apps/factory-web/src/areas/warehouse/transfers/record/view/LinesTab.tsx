'use client'

import { createContext, useContext, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, PackagePlus, Trash2 } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import type { ListKey } from '../../../../../list-frame/model'
import { Qty, QualityPill } from '../../../../_shared/stock/parts'
import type { QualityStatus } from '../../../../_shared/stock/api'
import type { HalfTyped } from '../../../../../lib/typed-cell/field'
import { useTypedField } from '../../../../../lib/typed-cell/use-typed-field'
import { actionHeld, decimalText, type LineView, type TransferView } from '../../model'
import { LineStatePill, useWords } from '../../parts'
import type { CellSave, TransferRecordActions, TransferRecordModel } from '../view-model'
import { quantityInField } from '../../../../../lib/typed-quantity'

/**
 * Transfer › Lines (design warehouse.transfers/rec:Transfer/lines, tr-lines): what moves — material, colour, lot, hide,
 * quantity with its unit, what its place holds now, where it is picked — on the shared list frame. While a draft the
 * quantity cell takes the number (autosave per cell: Enter, Tab or leaving the cell saves it on the line's version; Esc
 * puts it back); a hide travels whole (no cell). Lines are added from the stock picker (Add from stock…). Read-only after
 * the ship.
 */

interface CellContext {
  editable: boolean
  held: string | null
  cells: Readonly<Record<string, CellSave>>
  onQuantity?: (lineId: string, text: string) => void
  /** What is typed and not written, by line. */
  halves?: Map<string, HalfTyped>
}
const QtyContext = createContext<CellContext>({ editable: false, held: null, cells: {} })

function QuantityCell(params: ICellRendererParams<LineView>) {
  return <QuantityField key={params.data?.id} {...params} />
}

function QuantityField({ data }: ICellRendererParams<LineView>) {
  const context = useContext(QtyContext)
  const { t, say, locale } = useWords()
  const shown = data ? quantityInField(data.quantity, locale) : ''
  const save = data ? context.cells[data.id] : undefined
  const field = useTypedField({
    what: data ? t('lines.quantityOf', { seq: data.seq, item: data.item.code }) : '',
    says: shown,
    onWrite: (text) => void (data && context.onQuantity?.(data.id, text)),
    kept: context.halves,
    id: data?.id ?? '',
    failed: save?.state === 'failed',
    plain: (text) => {
      const quantity = decimalText(text)
      return quantity === null ? text.trim() : quantityInField(quantity, locale)
    },
  })
  if (!data) return null
  if (!context.editable || data.hide) return <Qty value={data.quantity} uom={data.uom} decimals={4} />
  return (
    <span className="fw-trf-qty">
      <Input
        size="sm"
        inputMode="decimal"
        aria-label={t('lines.quantityOf', { seq: data.seq, item: data.item.code })}
        aria-invalid={field.open || undefined}
        fieldClassName={field.open ? 'fw-typed-open' : undefined}
        disabled={!!context.held}
        title={context.held ?? undefined}
        ref={field.ref}
        {...field.props}
        onFocus={(event) => {
          field.props.onFocus()
          event.currentTarget.select()
        }}
      />
      <span className={`fw-trf-qty-state ${save?.state ?? ''}`} aria-live="polite">
        {save?.state === 'saving' ? <Spinner size={12} /> : save?.state === 'saved' ? <Check size={14} aria-label={t('lines.saved')} /> : save?.state === 'failed' ? <AlertCircle size={14} aria-label={say(save.words) ?? ''} /> : null}
      </span>
    </span>
  )
}

export function LinesTab({ transfer, model, actions }: { transfer: TransferView; model: TransferRecordModel; actions?: TransferRecordActions }) {
  const { t, say } = useWords()
  const offline = model.live === 'offline'
  const draft = transfer.status === 'DRAFT' && !transfer.prepared
  const linesHeld = say(actionHeld(transfer.actions.lines, offline))
  const editable = draft && transfer.actions.lines.allowed
  const [selected, setSelected] = useState<readonly string[]>([])
  const latest = useRef(actions)
  latest.current = actions
  // Typed and not written: a line scrolled away and back has it still.
  const [halves] = useState(() => new Map<string, HalfTyped>())
  const context = useMemo<CellContext>(() => ({ editable, held: offline ? t('held.offline') : model.busy ? t('common.working') : null, cells: model.cells, halves, onQuantity: (lineId, text) => latest.current?.onQuantity?.(lineId, text) }), [editable, offline, model.busy, model.cells, halves, t])

  const columns = useMemo<ColDef<LineView>[]>(() => {
    const Material = ({ data }: ICellRendererParams<LineView>) =>
      data ? (
        <span className="fw-trf-cell">
          <span className="fw-trf-code">{data.item.code}</span>
          <span className="fw-trf-hint">{data.item.name}</span>
        </span>
      ) : null
    const Lot = ({ data }: ICellRendererParams<LineView>) =>
      data ? (
        data.lot ? (
          <span className="fw-trf-row">
            <span className="fw-trf-code">{data.lot.code}</span>
            {data.lot.qualityStatus !== 'RELEASED' && <QualityPill status={data.lot.qualityStatus as QualityStatus} />}
          </span>
        ) : (
          <span className="fw-trf-hint">—</span>
        )
      ) : null
    const Available = ({ data }: ICellRendererParams<LineView>) =>
      data ? data.available === null ? <span className="fw-trf-hint">{draftHint(data)}</span> : <Qty value={data.available} uom={data.uom} decimals={4} strong={Number(data.available) < Number(data.quantity)} /> : null
    const draftHint = (line: LineView) => (line.shippedQuantity === null ? t('lines.noPlace') : '—')
    const State = ({ data }: ICellRendererParams<LineView>) => (data ? <LineStatePill state={data.state} /> : null)
    return [
      { colId: 'seq', headerName: t('col.seq'), minWidth: 64, maxWidth: 80, type: 'rightAligned', valueGetter: (params) => params.data?.seq ?? null },
      { colId: 'material', headerName: t('col.material'), minWidth: 180, flex: 1, valueGetter: (params) => (params.data ? `${params.data.item.code} · ${params.data.item.name}` : ''), cellRenderer: Material },
      // owr-gh-s2-s4v-warehouse (V12-P30): the header "Available at…" was cut while Colour and Hide held a "—". Available at source takes
      // 170 (its header is ~118 px with the menu beside it; the Italian "Disponibile all’origine" wraps rather than cut), the lot code
      // 160 ("SEED-LOT-W36-01" is ~125 px in its weight: "SEED-LOT-W36-" no more), Colour gives 10 (a colour's name): the columns fit
      // the card at 1440 (1,258 of 1,267 px).
      { colId: 'colour', headerName: t('col.colour'), minWidth: 100, flex: 0.5, valueGetter: (params) => params.data?.colour?.name ?? '—' },
      { colId: 'lot', headerName: t('col.lot'), minWidth: 160, flex: 0.6, valueGetter: (params) => params.data?.lot?.code ?? '', cellRenderer: Lot },
      { colId: 'hide', headerName: t('col.hide'), minWidth: 120, flex: 0.5, valueGetter: (params) => params.data?.hide?.code ?? '—' },
      { colId: 'quantity', headerName: t('col.quantity'), minWidth: 150, flex: 0.6, valueGetter: (params) => params.data?.quantity ?? '', cellRenderer: QuantityCell },
      { colId: 'available', headerName: t('col.available'), minWidth: 170, flex: 0.5, wrapHeaderText: true, autoHeaderHeight: true, valueGetter: (params) => params.data?.available ?? '', cellRenderer: Available },
      { colId: 'picked', headerName: t('col.picked'), minWidth: 130, flex: 0.5, valueGetter: (params) => params.data?.fromLocation?.code ?? transfer.fromLocation?.code ?? '—' },
      { colId: 'state', headerName: t('col.state'), minWidth: 120, flex: 0.5, valueGetter: (params) => (params.data ? t(`state.${params.data.state}`) : ''), cellRenderer: State },
      actionsColumn<LineView>({
        items: (data) => (editable ? [{ id: 'remove', label: t('lines.remove'), tone: 'danger', disabled: offline, description: offline ? t('held.offline') : undefined, onSelect: () => latest.current?.onRemoveLine?.(data.id) }] : []),
        menuLabel: (data) => t('lines.menu', { seq: data.seq }),
      }),
    ]
  }, [t, editable, offline, transfer.fromLocation])

  const keys: ListKey[] = [{ keys: ['a'], does: t('keys.add') }]
  const addButton = (
    <Button size="sm" variant="secondary" heldReason={linesHeld} onClick={() => actions?.onDialog?.({ kind: 'pick', picker: { q: '', locationId: transfer.fromLocation?.id ?? null, stock: null, problem: null, picked: {}, busy: false, notice: null } })} aria-keyshortcuts="a">
      <PackagePlus size={14} aria-hidden /> {t('lines.add')}
    </Button>
  )
  const state = transfer.lines.length === 0 ? <EmptyState title={t('lines.empty')} description={draft ? t('lines.emptyBody') : t('lines.emptyClosed')} action={draft && editable ? addButton : undefined} /> : undefined

  return (
    <section className="fw-trf-section" aria-label={t('tab.lines')}>
      {/* owr-b-22b (B3; brief owr-b-22): the companies left the band — the two sites, each with its company, head the first tab. */}
      <Card padded>
        <KeyValue
          dense
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('new.from'), value: `${transfer.from.code} · ${transfer.from.name}`, hint: transfer.from.companyName },
            { label: t('new.to'), value: `${transfer.to.code} · ${transfer.to.name}`, hint: transfer.to.companyName },
          ]}
        />
      </Card>
      {!draft && !transfer.prepared && <Banner tone="info" title={t('lines.readOnly')} />}
      <QtyContext.Provider value={context}>
        <ListFrame<LineView>
          label={t('lines.label')}
          rows={state ? [] : transfer.lines}
          rowId={(row) => row.id}
          columns={columns}
          count={t('lines.count', { count: transfer.lines.length })}
          tools={draft ? addButton : undefined}
          selection={{
            selected,
            onChange: setSelected,
            actions: editable ? (
              <Button size="sm" variant="secondary" heldReason={offline ? t('held.offline') : model.busy ? t('common.working') : null} aria-label={t('lines.removeMany', { count: selected.length })} onClick={() => actions?.onRemoveLines?.(selected)}>
                <Trash2 size={13} aria-hidden /> <SelectionLabel>{t('lines.removeMany', { count: selected.length })}</SelectionLabel>
              </Button>
            ) : (
              <span className="fw-trf-hint">{t('lines.selected', { count: selected.length })}</span>
            ),
          }}
          keys={keys}
          state={state}
          title={t('lines.label')}
        />
      </QtyContext.Provider>
      {draft && <p className="fw-trf-hint">{t('lines.foot')}</p>}
    </section>
  )
}
