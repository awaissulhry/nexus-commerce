'use client'

/**
 * Rules › Reorder settings — "<SKU> · reorder settings" (board R17); bulk = the same form with "Leave as is" on every
 * field and "Apply to …".
 *
 *   Read only   safety stock (worked out; "safety stock days" is gone, Owner N4), the auto reorder point and qty
 *   Fields      preferred supplier · lead time · MOQ override · buy or make · reorder point · reorder qty · active ·
 *               auto-PO for this SKU. Lead time and MOQ are the preferred supplier's catalog row (one SKU only).
 *   409         the inline banner with the server's sentence + "Load the new numbers"; the changes stay in the form
 *   Footer      Clear overrides (one SKU) · Cancel · Save / Apply to N SKUs
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input, Select, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { plural } from '../_plan/planWords'
import {
  LEAVE, bulkForm, clearOverrides, reorderErrors, reorderForm, safetyWords,
  type ReorderForm, type ReorderRow, type Tri,
} from './reorderModel'
import s from './rules.module.css'

export interface CatalogRow { leadTimeDaysOverride: number | null; moq: number | null }

export interface ReorderModalProps {
  /** One SKU, or the ticked SKUs for a bulk edit. */
  rows: ReorderRow[]
  suppliers: ReadonlyArray<{ id: string; name: string }>
  heldReason: string | null
  busy: boolean
  error: string | null
  conflict?: ReactNode
  onClose: () => void
  onSave: (form: ReorderForm, catalog: CatalogRow | null) => void
}

const TRI: ReadonlyArray<{ value: Tri; label: string }> = [{ value: 'leave', label: 'Leave as is' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]

export function ReorderModal({ rows, suppliers, heldReason, busy, error, conflict, onClose, onSave }: ReorderModalProps) {
  const one = rows.length === 1 ? rows[0]! : null
  const [catalog, setCatalog] = useState<CatalogRow | null | 'reading' | 'none'>(one?.supplierId ? 'reading' : 'none')
  const [form, setForm] = useState<ReorderForm>(() => (one ? reorderForm(one) : bulkForm()))
  const [tried, setTried] = useState(false)

  // One SKU: read the preferred supplier's catalog row (its lead time override and MOQ) once.
  useEffect(() => {
    if (!one?.supplierId) return
    let live = true
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(one.supplierId!)}/catalog?q=${encodeURIComponent(one.sku)}&take=20`, { cache: 'no-store' })
        const body = (await res.json().catch(() => null)) as { items?: Array<CatalogRow & { product?: { id?: string } | null }> } | null
        const hit = body?.items?.find(i => i.product?.id === one.productId) ?? null
        if (!live) return
        setCatalog(hit ? { leadTimeDaysOverride: hit.leadTimeDaysOverride, moq: hit.moq } : 'none')
        if (hit) setForm(f => (f.leadTime || f.moq ? f : reorderForm(one, hit)))
      } catch {
        if (live) setCatalog('none')
      }
    })()
    return () => { live = false }
  }, [one?.supplierId, one?.sku, one?.productId]) // eslint-disable-line react-hooks/exhaustive-deps

  const errors = reorderErrors(form)
  const shown = tried ? errors : {}
  const set = <K extends keyof ReorderForm>(k: K, v: ReorderForm[K]) => setForm(f => ({ ...f, [k]: v }))
  const held = heldReason ?? (busy ? 'Saving…' : null)
  const cat = catalog === 'reading' || catalog === 'none' ? null : catalog
  // Lead time and MOQ live on the supplier's catalog row: one SKU, its saved supplier, a row that exists.
  const catalogHeld = !one
    ? 'Lead time and MOQ are set one SKU at a time (they live on the supplier\'s catalog row).'
    : !one.supplierId
      ? 'Pick and save a preferred supplier first.'
      : form.supplierId !== (one.supplierId ?? '')
        ? 'Save the new supplier first, then set its lead time and MOQ.'
        : catalog === 'reading'
          ? 'Reading the supplier\'s catalog…'
          : catalog === 'none'
            ? 'This SKU is not in the supplier\'s catalog: add it on Suppliers first.'
            : null
  const save = () => {
    setTried(true)
    if (Object.keys(errors).length) return
    onSave(form, cat)
  }

  const title = one ? `${one.sku} · reorder settings` : `${plural(rows.length, 'SKU', 'SKUs')} · reorder settings`
  const subtitle = one ? `${one.name} · only the fields you change are saved` : 'Every field says "Leave as is" until you change it; only what you change is saved, on each SKU.'

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      busy={busy}
      title={title}
      subtitle={subtitle}
      footer={(
        <div className={s.footerSplit}>
          {one ? <Button variant="quiet" heldReason={held} onClick={() => setForm(clearOverrides)}>Clear overrides</Button> : <span />}
          <span className={s.actions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" heldReason={held} onClick={save}>{one ? 'Save' : `Apply to ${plural(rows.length, 'SKU', 'SKUs')}`}</Button>
          </span>
        </div>
      )}
    >
      <div className={s.formStack}>
        {one && (
          <dl className={s.facts}>
            <div><dt>Safety stock</dt><dd>{safetyWords(one)} · worked out from sales spread and the lead-time spread, not typed</dd></div>
            <div><dt>Auto reorder point</dt><dd>{one.pointByHand ? 'set by hand now' : `${one.reorderPoint.toLocaleString('en-GB')} = sales over the lead time + safety`}</dd></div>
            <div><dt>Auto reorder qty</dt><dd>{one.qtyByHand ? 'set by hand now' : `${one.reorderQuantity.toLocaleString('en-GB')} = topped up to the reorder point, then MOQ and case pack`}</dd></div>
          </dl>
        )}
        <div className={s.formFour}>
          <Field label="Preferred supplier" hint={one ? 'Also set by "Make preferred" on a suggestion' : undefined} htmlFor="reorder-supplier">
            <Select id="reorder-supplier" value={form.supplierId} onChange={e => set('supplierId', e.target.value)}>
              {!one && <option value={LEAVE}>Leave as is</option>}
              <option value="">No supplier</option>
              {suppliers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              {one?.supplierId && !suppliers.some(x => x.id === one.supplierId) && <option value={one.supplierId}>{one.supplierName ?? one.supplierId}</option>}
            </Select>
          </Field>
          <Field label="Lead time" hint={catalogHeld ?? 'Empty = the supplier\'s seen lead time'} error={shown.leadTime} htmlFor="reorder-lead">
            <Input id="reorder-lead" inputMode="numeric" value={form.leadTime} disabled={!!catalogHeld} placeholder={one ? `${one.leadTimeDays} (seen)` : 'Leave as is'} suffix="days" onChange={e => set('leadTime', e.target.value)} />
          </Field>
          <Field label="MOQ override" hint={catalogHeld ? undefined : 'Empty = the supplier product MOQ'} error={shown.moq} htmlFor="reorder-moq">
            <Input id="reorder-moq" inputMode="numeric" value={form.moq} disabled={!!catalogHeld} placeholder={cat?.moq != null && cat.moq > 1 ? String(cat.moq) : one ? 'none' : 'Leave as is'} suffix="u" onChange={e => set('moq', e.target.value)} />
          </Field>
          <Field label="Buy or make" htmlFor="reorder-buy">
            <Select id="reorder-buy" value={form.buyMake} onChange={e => set('buyMake', e.target.value as ReorderForm['buyMake'])}>
              {!one && <option value="leave">Leave as is</option>}
              <option value="buy">Buy (purchase order)</option>
              <option value="make">Make (work order)</option>
            </Select>
          </Field>
          <Field label="Reorder point" hint="Empty = auto" error={shown.reorderPoint} htmlFor="reorder-point">
            <Input id="reorder-point" inputMode="numeric" value={form.reorderPoint} placeholder={one ? (one.pointByHand ? 'auto' : `${one.reorderPoint} auto`) : 'Leave as is'} suffix="u" onChange={e => set('reorderPoint', e.target.value)} />
          </Field>
          <Field label="Reorder qty" hint={one ? 'Set by hand · empty = back to auto' : 'Empty = leave as is'} error={shown.reorderQuantity} htmlFor="reorder-qty">
            <Input id="reorder-qty" inputMode="numeric" value={form.reorderQuantity} placeholder={one ? (one.qtyByHand ? 'auto' : `${one.reorderQuantity} auto`) : 'Leave as is'} suffix="u" onChange={e => set('reorderQuantity', e.target.value)} />
          </Field>
          <Field label="Active" hint="Off = never suggested (not replenished)">
            {one
              ? <Toggle checked={form.active === 'on'} aria-label="Active" onChange={v => set('active', v ? 'on' : 'off')} />
              : <Select aria-label="Active" value={form.active} onChange={e => set('active', e.target.value as Tri)}>{TRI.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>}
          </Field>
          <Field label="Auto-PO for this SKU" hint="Needs the supplier's opt-in too">
            {one
              ? <Toggle checked={form.autoPo === 'on'} aria-label="Auto-PO for this SKU" onChange={v => set('autoPo', v ? 'on' : 'off')} />
              : <Select aria-label="Auto-PO for this SKU" value={form.autoPo} onChange={e => set('autoPo', e.target.value as Tri)}>{TRI.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>}
          </Field>
        </div>
        {conflict}
        {error && <p className={s.bad} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
