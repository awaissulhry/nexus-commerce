'use client'

/**
 * ISR v2 ST-17 — the page's dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it):
 *
 *   LocationDialog  S12: New location and Edit are the same dialog. Code fixed after creation; Type fixed after creation;
 *                   the address can be cleared (it is the Warehouse row's, as Settings and the carriers read it — the old
 *                   page wrote a copy nobody read, and could not clear it); Active, with the honest switch-off guard:
 *                   "IT-RICCIONE still holds 264 units — move or count them out first" + Transfers · Counts.
 *   ShopifyOffDialog S12b: "Switch off the mirror at Pop-up Milano?" — its units leave the mirror; nothing changes on Shopify.
 *   BinDialog       S12b: New bin / Edit bin (code fixed after creation, name, zone, capacity).
 *   MoveUnitsDialog S12b: one product from one bin to another in the same warehouse; stock totals do not change.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Info, X } from 'lucide-react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, SegmentedControl, Select, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { newRun } from '../_overview/bulkApi'
import { stockHref } from '../_lib/stockRoutes'
import { createBin, createLocation, moveUnits, patchBin, patchLocation, patchWarehouse, readBinUnits } from './locationsApi'
import {
  BLANK_BIN, BLANK_LOCATION, LOCATION_CODE, TYPE_WORDS, addressEditable, binBody, binFormOf, binHeld, dateWords, formOf, locationChanges,
  locationHeld, moveHeld, newLocationBody, switchOffHeld, unitsWords,
  type ApiBinUnits, type BinForm, type BinRow, type LocationForm, type LocationRow, type ShopifyRow,
} from './locationsModel'
import s from './locations.module.css'

// ── New location / Edit ──

export function LocationDialog({ row, startActive, onClose, onDone }: {
  /** null = New location. */
  row: LocationRow | null
  /** Edit opened from the row's switch: the switch's new position. */
  startActive?: boolean
  onClose: () => void
  onDone: (words: string) => void
}) {
  const narrow = useNarrow()
  const run = useRef(newRun())
  const [form, setForm] = useState<LocationForm>(() => (row ? { ...formOf(row), ...(startActive === undefined ? {} : { isActive: startActive }) } : BLANK_LOCATION))
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const set = (k: keyof LocationForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: k === 'code' ? e.target.value.toUpperCase() : e.target.value }))
  const offHeld = switchOffHeld(row, form)
  const held = busy ? 'Saving…' : locationHeld(form, row)
  const codeError = !row && form.code.trim() && !LOCATION_CODE.test(form.code.trim()) ? 'Letters, digits and dashes, up to 30.' : undefined
  const addressHere = addressEditable(row)
  const clearAddress = () => setForm((f) => ({ ...f, street: '', postcode: '', city: '' }))

  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    if (!row) {
      const a = await createLocation(run.current, newLocationBody(form))
      setBusy(false)
      if (a.ok) onDone(`${form.code.trim().toUpperCase()} made`)
      else setRefusal(a.error ?? 'The location was not made.')
      return
    }
    const change = locationChanges(form, row)
    const saved: string[] = []
    if (change.warehouse && row.warehouse) {
      const a = await patchWarehouse(run.current, row.warehouse.id, change.warehouse)
      if (!a.ok) { setBusy(false); setRefusal(`Nothing was saved: ${a.error ?? 'no answer'}`); return }
      saved.push('name and address')
    }
    if (change.location) {
      const a = await patchLocation(run.current, row.id, change.location)
      if (!a.ok) {
        setBusy(false)
        setRefusal(saved.length ? `The ${saved.join(' and ')} were saved; the rest was not: ${a.error ?? 'no answer'}` : `Nothing was saved: ${a.error ?? 'no answer'}`)
        return
      }
    }
    setBusy(false)
    onDone(change.location && 'isActive' in change.location ? `${row.code} switched ${form.isActive ? 'on' : 'off'}` : `${row.code} saved`)
  }

  const typeWord = row ? TYPE_WORDS[row.type] : null
  const created = row?.createdAt ? ` · created ${dateWords(row.createdAt, Date.now())}` : ''
  return (
    <Modal open onClose={onClose} size="lg" title={row ? `Edit ${row.code}` : 'New location'} subtitle={row ? `${typeWord}${created}` : 'A warehouse of your own, or an Amazon FBA location.'}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void go()}>{row ? 'Save' : 'Make location'}</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Code" hint="Fixed after creation. Letters, digits and dashes, up to 30." error={codeError}>
          <Input touch={narrow} value={form.code} disabled={!!row} maxLength={30} autoFocus={!row} onChange={set('code')} />
        </Field>
        <Field label="Name">
          <Input touch={narrow} value={form.name} maxLength={120} autoFocus={!!row && startActive === undefined} onChange={set('name')} />
        </Field>
        <Field label="Type" hint={row ? 'Fixed after creation.' : undefined}>
          <SegmentedControl ariaLabel="Type" size="sm" disabled={!!row} value={form.type}
            options={[{ value: 'WAREHOUSE', label: 'Warehouse' }, { value: 'AMAZON_FBA', label: 'Amazon FBA' }]}
            onChange={(v) => setForm((f) => ({ ...f, type: v as LocationForm['type'] }))} />
        </Field>
        {addressHere ? (
          <fieldset className={s.address}>
            <legend className={s.legend}>Address <span className={s.sub}>Can be cleared.</span></legend>
            <div className={s.addressRow}>
              <Input touch={narrow} aria-label="Street" placeholder="Street" value={form.street} onChange={set('street')} />
              <Button size="sm" variant="quiet" aria-label="Clear the address" title="Clear the address" onClick={clearAddress}
                heldReason={form.street || form.postcode || form.city ? null : 'The address is empty.'}><X size={13} aria-hidden /></Button>
            </div>
            <div className={s.trio}>
              <Input touch={narrow} aria-label="Postcode" placeholder="Postcode" value={form.postcode} onChange={set('postcode')} />
              <Input touch={narrow} aria-label="City" placeholder="City" value={form.city} onChange={set('city')} />
              <Input touch={narrow} aria-label="Country (two letters)" placeholder="IT" maxLength={2} value={form.country} onChange={set('country')} />
            </div>
          </fieldset>
        ) : (
          <p className={s.note}><Info size={13} aria-hidden /> This location has no warehouse address to edit.</p>
        )}
        <label className={s.switchLine}>
          <Toggle checked={form.isActive} aria-label="Active" onChange={(on) => setForm((f) => ({ ...f, isActive: on }))} />
          <span>Active</span>
        </label>
        {offHeld && row && (
          <Banner tone="warning" title="Switch off refused while units remain"
            action={<span className={s.bannerLinks}>
              <Button size="sm" variant="link" asChild><Link href={stockHref('transfers')}>Transfers</Link></Button>
              <Button size="sm" variant="link" asChild><Link href={stockHref('counts')}>Counts</Link></Button>
            </span>}>
            {offHeld}
          </Banner>
        )}
        {!row && form.type === 'AMAZON_FBA' && <p className={s.note}><Info size={13} aria-hidden /> Amazon sets the units at an FBA location: Nexus only reads them.</p>}
      </form>
    </Modal>
  )
}

// ── Shopify: switch off the mirror ──

export function ShopifyOffDialog({ row, onClose, onConfirm }: { row: ShopifyRow; onClose: () => void; onConfirm: () => Promise<void> }) {
  const narrow = useNarrow()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (busy) return
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title={`Switch off the mirror at ${row.name}?`}
      footer={<>
        <Button data-autofocus touch={narrow} onClick={onClose}>Keep it on</Button>
        <Button touch={narrow} variant="danger" heldReason={busy ? 'Switching off…' : null} onClick={() => void go()}>Switch off</Button>
      </>}>
      <p className={s.confirmLine}>Its {unitsWords(row.units)} leave the mirror; nothing changes on Shopify. You can switch it on again here.</p>
    </Modal>
  )
}

// ── New bin / Edit bin ──

export function BinDialog({ row, location, onClose, onDone }: {
  row: BinRow | null
  location: { id: string; code: string }
  onClose: () => void
  onDone: (words: string) => void
}) {
  const narrow = useNarrow()
  const run = useRef(newRun())
  const [form, setForm] = useState<BinForm>(() => (row ? binFormOf(row) : BLANK_BIN))
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const set = (k: keyof BinForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const held = busy ? 'Saving…' : binHeld(form, row)
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a = row ? await patchBin(run.current, row.id, binBody(form, null)) : await createBin(run.current, binBody(form, location.id))
    setBusy(false)
    if (a.ok) onDone(row ? `Bin ${row.code} saved` : `Bin ${form.code.trim()} made at ${location.code}`)
    else setRefusal(a.error ?? 'The bin was not saved.')
  }
  return (
    <Modal open onClose={onClose} size="md" title={row ? `Edit bin ${row.code}` : 'New bin'} subtitle={location.code}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void go()}>{row ? 'Save' : 'Make bin'}</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <div className={s.pair}>
          <Field label="Bin" hint={row ? 'Fixed after creation.' : 'e.g. A-03-1'}><Input touch={narrow} value={form.code} disabled={!!row} autoFocus={!row} maxLength={40} onChange={set('code')} /></Field>
          <Field label="Zone"><Input touch={narrow} value={form.zone} maxLength={40} autoFocus={!!row} onChange={set('zone')} /></Field>
        </div>
        <div className={s.pair}>
          <Field label="Name"><Input touch={narrow} value={form.name} maxLength={80} placeholder="jackets" onChange={set('name')} /></Field>
          <Field label="Capacity (units)"><Input touch={narrow} inputMode="numeric" value={form.capacity} placeholder="—" onChange={set('capacity')} /></Field>
        </div>
      </form>
    </Modal>
  )
}

// ── Move units between bins ──

export function MoveUnitsDialog({ from, bins, location, onClose, onDone }: {
  from: BinRow
  /** Every bin of the warehouse (the To list is the active ones but `from`). */
  bins: readonly BinRow[]
  location: { id: string; code: string }
  onClose: () => void
  onDone: (words: string) => void
}) {
  const narrow = useNarrow()
  const run = useRef(newRun())
  const [productId, setProductId] = useState(from.products[0]?.productId ?? '')
  const [fromBinId, setFromBinId] = useState(from.id)
  const [toBinId, setToBinId] = useState('')
  const [units, setUnits] = useState('')
  const [holding, setHolding] = useState<ApiBinUnits[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  useEffect(() => {
    setHolding(null)
    if (!productId) return
    const ctl = new AbortController()
    readBinUnits(productId, location.id, ctl.signal)
      .then((list) => { setHolding(list); setFromBinId((id) => (list.some((b) => b.binId === id) ? id : list[0]?.binId ?? '')) })
      .catch(() => { if (!ctl.signal.aborted) setRefusal('The bins of this product could not be read. Try again.') })
    return () => ctl.abort()
  }, [productId, location.id])
  const product = from.products.find((p) => p.productId === productId) ?? null
  const max = holding?.find((b) => b.binId === fromBinId)?.units ?? null
  const targets = useMemo(() => bins.filter((b) => b.isActive && b.id !== fromBinId), [bins, fromBinId])
  const held = busy ? 'Moving…' : !holding && productId ? 'Reading the bins…' : moveHeld({ productId, fromBinId, toBinId, units }, max)
  const go = async () => {
    if (held) return
    setBusy(true)
    setRefusal(null)
    const a = await moveUnits(run.current, { productId, fromBinId, toBinId, quantity: Number(units) })
    setBusy(false)
    const fromCode = holding?.find((b) => b.binId === fromBinId)?.code ?? from.code
    const toCode = bins.find((b) => b.id === toBinId)?.code ?? ''
    if (a.ok) onDone(`${unitsWords(Number(units))} of ${product?.sku ?? 'the product'} moved ${fromCode} → ${toCode}`)
    else setRefusal(a.error ?? 'Nothing was moved.')
  }
  const productWords = (p: { sku: string | null; name: string | null; units: number }) => `${p.sku ?? '—'}${p.name ? ` · ${p.name}` : ''} (${p.units} in ${from.code})`
  return (
    <Modal open onClose={onClose} size="md" title="Move units between bins" subtitle={`${location.code} · same warehouse, stock does not change`}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button touch={narrow} variant="primary" heldReason={held} onClick={() => void go()}>{units && Number(units) > 0 ? `Move ${unitsWords(Number(units))}` : 'Move'}</Button>
      </>}>
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); void go() }}>
        {refusal && <Banner tone="danger" title={refusal} onDismiss={() => setRefusal(null)} />}
        <Field label="Product" hint={from.skus > from.products.length ? `The ${from.products.length} with the most units in ${from.code} (of ${from.skus}).` : undefined}>
          <Select touch={narrow} value={productId} aria-label="Product" onChange={(e) => setProductId(e.target.value)} disabled={!from.products.length}>
            {!from.products.length && <option value="">This bin is empty</option>}
            {from.products.map((p) => <option key={p.productId} value={p.productId}>{productWords(p)}</option>)}
          </Select>
        </Field>
        <div className={s.moveRow}>
          <Field label="From bin">
            <Select touch={narrow} value={fromBinId} aria-label="From bin" onChange={(e) => setFromBinId(e.target.value)} disabled={!holding?.length}>
              {!holding && <option value={fromBinId}>{from.code}</option>}
              {holding?.map((b) => <option key={b.binId} value={b.binId}>{b.code} · {b.units}</option>)}
            </Select>
          </Field>
          <Field label="To bin">
            <Select touch={narrow} value={toBinId} aria-label="To bin" onChange={(e) => setToBinId(e.target.value)}>
              <option value="">Pick a bin</option>
              {targets.map((b) => <option key={b.id} value={b.id}>{b.code}{b.zone ? ` · ${b.zone}` : ''}</option>)}
            </Select>
          </Field>
          <Field label="Units" hint={max != null ? `Up to ${max}` : undefined}>
            <Input touch={narrow} inputMode="numeric" value={units} autoFocus onChange={(e) => setUnits(e.target.value)} />
          </Field>
        </div>
        <p className={s.note}><Info size={13} aria-hidden /> A ledger reason of its own (&ldquo;bin move&rdquo;) waits for the Owner; stock totals do not change.</p>
      </form>
    </Modal>
  )
}
