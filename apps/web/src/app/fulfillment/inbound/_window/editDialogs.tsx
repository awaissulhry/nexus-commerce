'use client'

/**
 * ISR v2 IN-4 — the window's dialogs that change the shipment itself (pure part: `editModel.ts`).
 *
 *   EditDetailsDialog  board I41EditDetails: Reference · ASN number · Expected arrival · Carrier · Tracking number ·
 *                      Warehouse (fixed after create) · Supplier (without a PO) · Own tracking link · Notes, then per line Received · PO ·
 *                      Expected · Lot · Expiry. Saved at the version it was opened at: a change by someone else
 *                      meanwhile is refused (the window's one banner, "Load the new numbers") and nothing typed is lost.
 *   CancelDialog       board I10CancelConfirm (transition CANCELLED). With units received: Close short instead.
 *   TrashDialog        Move to trash (bulk-soft-delete with one id).
 */
import { useEffect, useMemo, useState } from 'react'
import { Ban, Lock, Trash2 } from 'lucide-react'
import { Banner, Field, Listbox, Modal, useNarrow } from '@/design-system/components'
import { DateField } from '@/design-system/components/DateField'
import { Button, Input, Select, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { ConflictBanner } from '../../_ui/AreaStates'
import { carrierOptions, ownLinkHint } from '../_create/createModel'
import {
  CANCEL_REASONS, poQty, cancelWords, editDraftOf, editPlanOf, editProblemsWords, supplierFixed,
  type EditDraft, type EditPlan,
} from './editModel'
import { Product } from './linesTab'
import type { WindowShipment } from './windowModel'
import s from './window.module.css'

export type EditOutcome =
  | { kind: 'saved' }
  | { kind: 'conflict'; version: number | null }
  | { kind: 'line'; itemId: string; words: string; version: number | null }
  | { kind: 'refused'; version: number | null }

export interface EditDetailsDialogProps {
  shipment: WindowShipment
  name: string
  /** The window's one 409 banner (shown here while the dialog is on top). */
  conflict: string | null
  reading: boolean
  /** "Load the new numbers": the window reads again; the dialog then takes the new version and keeps the typing. */
  onReload: () => void
  held: string | null
  busy: boolean
  onSave: (plan: EditPlan, baseVersion: number) => Promise<EditOutcome>
  onClose: () => void
}

export function EditDetailsDialog({ shipment, name, conflict, reading, onReload, held, busy, onSave, onClose }: EditDetailsDialogProps) {
  const narrow = useNarrow()
  const [base, setBase] = useState<WindowShipment>(shipment)
  const [draft, setDraft] = useState<EditDraft>(() => editDraftOf(shipment))
  // Take the shipment as it is once it reached this version (after Load the new numbers, or a save that got part way).
  const [rebaseAt, setRebaseAt] = useState<number | null>(null)
  const [shown, setShown] = useState(false)
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({})
  const [carriers, setCarriers] = useState(() => carrierOptions(null))
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }> | null>(null)
  const fixed = supplierFixed(base)

  useEffect(() => {
    if (rebaseAt !== null && shipment.version >= rebaseAt) { setBase(shipment); setRebaseAt(null) }
  }, [shipment, rebaseAt])
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/carriers/inbound`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setCarriers(carrierOptions(b)) }).catch(() => { /* the offline list stays */ })
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (fixed) return
    let live = true
    fetch(`${getBackendUrl()}/api/fulfillment/suppliers?activeOnly=true`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (live) setSuppliers(b?.items ?? []) }).catch(() => { if (live) setSuppliers([]) })
    return () => { live = false }
  }, [fixed])

  const { plan, changes, errors } = useMemo(() => editPlanOf(base, draft), [base, draft])
  const allErrors = { ...(shown ? errors : {}), ...lineErrors }
  const problems = editProblemsWords(allErrors)
  const setDetail = (k: keyof EditDraft['details'], v: string) => setDraft((d) => ({ ...d, details: { ...d.details, [k]: v } }))
  const setLine = (part: 'qty' | 'lot' | 'expiry', id: string, v: string) => {
    setDraft((d) => ({ ...d, [part]: { ...d[part], [id]: v } }))
    if (part === 'qty') setLineErrors((e) => { const { [`qty:${id}`]: _gone, ...rest } = e; return rest })
  }

  const save = async () => {
    setShown(true)
    if (Object.keys(errors).length || changes === 0) return
    setLineErrors({})
    const out = await onSave(plan, base.version)
    if (out.kind === 'saved') return
    if (out.kind === 'line') setLineErrors({ [`qty:${out.itemId}`]: out.words })
    if (out.version !== null) setRebaseAt(out.version)
  }
  const reload = () => { setRebaseAt(base.version + 1); onReload() }

  const carrierLabel = carriers.find((c) => c.value === draft.details.carrierCode)?.label ?? null
  // The supplier of now stays in the list, also when it is switched off or the list is not read.
  const own = base.supplier ? [{ value: base.supplier.id, label: base.supplier.name }] : []
  const supplierOptions = [{ value: '', label: suppliers === null ? 'Reading the suppliers…' : 'Not said' }, ...own, ...(suppliers ?? []).filter((x) => x.id !== base.supplier?.id).map((x) => ({ value: x.id, label: x.name }))]
  const known = carriers.some((c) => c.value === draft.details.carrierCode)
  const saveHeld = held ?? (busy ? 'Saving…' : changes === 0 && Object.keys(errors).length === 0 ? 'Nothing changed yet.' : null)

  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit details · ${name}`}
      subtitle={`Version ${base.version} · a change by someone else meanwhile is refused, and nothing you typed is lost`}
      size="xxl"
      sheet={narrow}
      closeHeld={busy ? 'Saving…' : null}
      footer={(
        <>
          {problems ? <span className={s.footBad} role="status">{problems}</span> : <span className="grow" />}
          <Button touch={narrow} onClick={onClose} heldReason={busy ? 'Saving…' : null}>Cancel</Button>
          <Button variant="primary" touch={narrow} onClick={() => void save()} heldReason={saveHeld}>Save</Button>
        </>
      )}
    >
      <div className={s.stack}>
        <ConflictBanner sentence={conflict} onReload={reload} reading={reading} />
        <div className={s.editGrid}>
          <Field label="Reference" error={allErrors.reference}>
            <Input size="sm" value={draft.details.reference} maxLength={120} onChange={(e) => setDetail('reference', e.target.value)} />
          </Field>
          <Field label="ASN number" error={allErrors.asnNumber}>
            <Input size="sm" value={draft.details.asnNumber} maxLength={120} onChange={(e) => setDetail('asnNumber', e.target.value)} />
          </Field>
          <Field label="Expected arrival">
            <DateField value={draft.details.expectedAt} onChange={(v) => setDetail('expectedAt', v)} format="dd/mm/yyyy" clearable placeholder="No date yet" />
          </Field>
          <Field label="Carrier">
            <Select size="sm" value={draft.details.carrierCode} onChange={(e) => setDetail('carrierCode', e.target.value)}>
              <option value="">None yet</option>
              {!known && draft.details.carrierCode && <option value={draft.details.carrierCode}>{draft.details.carrierCode}</option>}
              {carriers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <Field label="Tracking number" error={allErrors.trackingNumber}>
            <Input size="sm" value={draft.details.trackingNumber} maxLength={120} onChange={(e) => setDetail('trackingNumber', e.target.value)} />
          </Field>
          <Field label="Warehouse" hint="Fixed after create">
            <Input size="sm" readOnly value={base.warehouse?.code ?? 'Default warehouse'} leadingIcon={<Lock size={13} aria-hidden />} aria-description="Fixed after create" />
          </Field>
          <Field label="Supplier" hint={fixed ?? 'Problems and claims of this shipment go to it'}>
            {fixed
              ? <Input size="sm" readOnly value={base.purchaseOrder?.supplier?.name ?? base.supplier?.name ?? 'None'} leadingIcon={<Lock size={13} aria-hidden />} aria-description={fixed} />
              : <Listbox ariaLabel="Supplier" size="sm" width="100%" searchable value={draft.details.supplierId} onChange={(v) => setDetail('supplierId', v)} options={supplierOptions} />}
          </Field>
          <div className={s.editWide}>
            <Field label="Own tracking link" hint={allErrors.trackingUrl ? undefined : ownLinkHint(draft.details.carrierCode, draft.details.trackingNumber, carrierLabel)} error={allErrors.trackingUrl}>
              <Input size="sm" type="url" value={draft.details.trackingUrl} maxLength={500} onChange={(e) => setDetail('trackingUrl', e.target.value)} />
            </Field>
          </div>
        </div>
        <div className={s.editNotes}>
          <Field label="Notes" error={allErrors.notes}>
            <Textarea rows={3} honourRows value={draft.details.notes} maxLength={2000} onChange={(e) => setDetail('notes', e.target.value)} />
          </Field>
        </div>
        <h3 className={s.sectionTitle}>Expected quantities, lot and expiry</h3>
        <div className={s.scrollX}>
          <div role="table" aria-label="Expected quantities, lot and expiry" className={`${s.table} ${s.editTable}`}>
            <div role="row" className={`${s.tr} ${s.editRow} ${s.th}`}>
              <span role="columnheader">Product</span>
              <span role="columnheader" className={s.right}>Received</span>
              <span role="columnheader" className={s.right}>PO</span>
              <span role="columnheader" className={s.right}>Expected</span>
              <span role="columnheader">Lot</span>
              <span role="columnheader">Expiry</span>
            </div>
            {base.items.map((l) => {
              const err = allErrors[`qty:${l.id}`] ?? allErrors[`lot:${l.id}`]
              return (
                <div key={l.id} role="row" className={`${s.tr} ${s.editRow}`}>
                  <span role="cell"><Product line={l} /></span>
                  <span role="cell" className={s.right}>{l.quantityReceived}</span>
                  <span role="cell" className={l.poLine ? s.right : `${s.right} ${s.muted}`} title={poQty(l).title}>{poQty(l).words}</span>
                  <span role="cell" className={s.editQty}>
                    <Input size="sm" inputMode="numeric" fieldClassName={s.cellInput} className={s.right} aria-label={`Expected quantity of ${l.sku}`} value={draft.qty[l.id] ?? ''}
                      aria-invalid={allErrors[`qty:${l.id}`] ? true : undefined} aria-describedby={err ? `edit-line-${l.id}` : undefined} onChange={(e) => setLine('qty', l.id, e.target.value)} />
                  </span>
                  <span role="cell">
                    <Input size="sm" fieldClassName={s.cellInput} aria-label={`Lot of ${l.sku}`} value={draft.lot[l.id] ?? ''} maxLength={120} placeholder="No lot"
                      aria-invalid={allErrors[`lot:${l.id}`] ? true : undefined} onChange={(e) => setLine('lot', l.id, e.target.value)} />
                  </span>
                  <span role="cell">
                    <DateField value={draft.expiry[l.id] ?? ''} onChange={(v) => setLine('expiry', l.id, v)} format="dd/mm/yyyy" clearable placeholder="No expiry" ariaLabel={`Expiry of ${l.sku}`} />
                  </span>
                  {err && <span role="cell" id={`edit-line-${l.id}`} className={s.lineError}>{err}</span>}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ── Cancel (I10) ──

export interface CancelDialogProps {
  shipment: WindowShipment
  name: string
  subtitle: string
  /** Units received: the sentence that sends to Close short; null = it can be cancelled. */
  refused: string | null
  busy: boolean
  held: string | null
  onKeep: () => void
  onCancel: (reason: string) => void
  /** "Close it short instead": THE Close short dialog (IN-9). */
  onCloseShort: () => void
}

export function CancelDialog({ shipment, name, subtitle, refused, busy, held, onKeep, onCancel, onCloseShort }: CancelDialogProps) {
  const narrow = useNarrow()
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0])
  return (
    <Modal
      open
      onClose={onKeep}
      title={`Cancel ${name}?`}
      subtitle={subtitle}
      size="md"
      sheet={narrow}
      closeHeld={busy ? 'Cancelling…' : null}
      footer={(
        <>
          <span className="grow" />
          <Button touch={narrow} onClick={onKeep} heldReason={busy ? 'Cancelling…' : null}>Keep it</Button>
          <Button variant="danger" touch={narrow} onClick={() => onCancel(reason)} heldReason={held ?? refused ?? (busy ? 'Cancelling…' : null)}>
            <Ban size={14} aria-hidden /> Cancel the shipment
          </Button>
        </>
      )}
    >
      <div className={s.stack}>
        {refused ? (
          <Banner tone="warning" title={refused}
            action={<Button size="sm" touch={narrow} onClick={onCloseShort} heldReason={held}>Close short…</Button>}>
            A shipment that received units is closed short: the missing units are closed on the PO line too.
          </Banner>
        ) : (
          <p className={s.para}>{cancelWords(shipment)}</p>
        )}
        <Field label="Reason (shown in the history)">
          <Select size="sm" value={reason} onChange={(e) => setReason(e.target.value)}>
            {CANCEL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </Select>
        </Field>
      </div>
    </Modal>
  )
}

// ── Move to trash ──

export function TrashDialog({ name, busy, held, onKeep, onTrash }: { name: string; busy: boolean; held: string | null; onKeep: () => void; onTrash: () => void }) {
  const narrow = useNarrow()
  return (
    <Modal
      open
      onClose={onKeep}
      title={`Move ${name} to trash?`}
      size="sm"
      sheet={narrow}
      closeHeld={busy ? 'Moving…' : null}
      footer={(
        <>
          <span className="grow" />
          <Button touch={narrow} onClick={onKeep} heldReason={busy ? 'Moving…' : null}>Keep it</Button>
          <Button variant="danger" touch={narrow} onClick={onTrash} heldReason={held ?? (busy ? 'Moving…' : null)}><Trash2 size={14} aria-hidden /> Move to trash</Button>
        </>
      )}
    >
      <p className={s.para}>It leaves Arrivals and nothing is expected from it any more. Trash keeps it: Restore brings it back as it was. A purchase order stays as it is.</p>
    </Modal>
  )
}
