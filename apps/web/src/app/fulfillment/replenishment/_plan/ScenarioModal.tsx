'use client'

/**
 * Plan › What-if — "Edit scenario" / "New scenario" (board R11, the form under the result): a form with real dates, no
 * JSON. Each kind shows its own fields (Demand change → %, Supplier delay → days + supplier, Supplier swap → the new
 * supplier); From / To, the SKUs and the brands are common. The kind of a saved scenario never changes (make a new one).
 *
 * Footer: Delete permanently… (left, edit only) · Cancel · Save · Save and run (primary). A 409 from the save is handed
 * to the page (one banner, "Load the new numbers"); the person's form stays open with their values.
 */
import { useState } from 'react'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { Field, Modal, MultiSelect } from '@/design-system/components'
import { DateField } from '@/design-system/components'
import { Button, Input, SegmentedControl, Select } from '@/design-system/primitives'
import {
  HORIZON_DAYS, KINDS, KIND_WORDS, brandOptions, brandWords, emptyForm, formErrors, formOf, skuList,
  type ScenarioForm, type ScenarioKind, type Scenario, type Supplier,
} from './whatIfModel'
import { PLAN_API } from './PlanClient'
import s from './plan.module.css'

export interface ScenarioModalProps {
  /** The scenario being edited; null = a new one. */
  scenario: Scenario | null
  suppliers: readonly Supplier[]
  heldReason: string | null
  /** A save runs: the buttons hold with this. */
  busy: boolean
  /** The server refused the form (400): its words under the form. */
  error: string | null
  onClose: () => void
  onSave: (form: ScenarioForm, run: boolean) => void
  onDelete: (scenario: Scenario) => void
}

const KIND_HELD = 'The kind of a saved scenario never changes: make a new scenario for another kind.'

export function ScenarioModal({ scenario, suppliers, heldReason, busy, error, onClose, onSave, onDelete }: ScenarioModalProps) {
  const [form, setForm] = useState<ScenarioForm>(() => (scenario ? formOf(scenario) : emptyForm()))
  const [tried, setTried] = useState(false)
  const errors = formErrors(form)
  const shown = tried ? errors : {}
  const set = <K extends keyof ScenarioForm>(k: K, v: ScenarioForm[K]) => setForm(f => ({ ...f, [k]: v }))
  const held = heldReason ?? (busy ? 'Saving…' : null)
  const save = (run: boolean) => {
    setTried(true)
    if (Object.keys(errors).length) return
    onSave(form, run)
  }
  const skuCount = skuList(form.skus).length
  const brands = usePolledList<{ brands: Array<{ name: string; skus: number }> }>({ url: `${PLAN_API}/scenario-brands`, intervalMs: 0 })
  const brandList = brands.data?.brands ?? null
  const supplierOptions = suppliers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={busy}
      title={scenario ? 'Edit scenario' : 'New scenario'}
      subtitle="A scenario never changes the real suggestions. Saving keeps its old runs."
      footer={(
        <div className={s.footerSplit}>
          {scenario
            ? <Button variant="danger-outline" heldReason={held} onClick={() => onDelete(scenario)}>Delete permanently…</Button>
            : <span />}
          <span className={s.actions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button heldReason={held} onClick={() => save(false)}>Save</Button>
            <Button variant="primary" heldReason={held} onClick={() => save(true)}>Save and run</Button>
          </span>
        </div>
      )}
    >
      <div className={s.formStack}>
        <Field label="Name" error={shown.name} htmlFor="scenario-name">
          <Input id="scenario-name" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Shenzhen delay +15 days" />
        </Field>
        <Field label="What changes">
          <SegmentedControl
            ariaLabel="What changes"
            value={form.kind}
            onChange={v => set('kind', v as ScenarioKind)}
            disabled={!!scenario}
            options={KINDS.map(k => ({ value: k, label: KIND_WORDS[k] }))}
          />
          {scenario && <p className={s.muted}>{KIND_HELD}</p>}
        </Field>
        <div className={s.formGrid}>
          {form.kind === 'PROMOTIONAL_UPLIFT' && (
            <Field label="Demand change" hint="More (+) or fewer (−) sales; −100 … +10000" error={shown.upliftPct} htmlFor="scenario-uplift">
              <Input id="scenario-uplift" inputMode="decimal" value={form.upliftPct} onChange={e => set('upliftPct', e.target.value)} placeholder="+40" suffix="%" />
            </Field>
          )}
          {form.kind === 'LEAD_TIME_DISRUPTION' && (
            <Field label="Lead time change" hint="Added to the lead time; 0 … 365" error={shown.extraDays} htmlFor="scenario-days">
              <Input id="scenario-days" inputMode="numeric" value={form.extraDays} onChange={e => set('extraDays', e.target.value)} placeholder="+15" suffix="days" />
            </Field>
          )}
          {form.kind === 'SUPPLIER_SWAP' && (
            <Field label="Swap to" hint="The new supplier, at its price per SKU" error={shown.targetSupplierId} htmlFor="scenario-target">
              <Select id="scenario-target" value={form.targetSupplierId} onChange={e => set('targetSupplierId', e.target.value)}>
                <option value="">Pick a supplier</option>
                {supplierOptions}
              </Select>
            </Field>
          )}
          <Field label="From" hint="Orders placed from this day">
            <DateField value={form.fromDate} onChange={v => set('fromDate', v)} ariaLabel="From" clearable />
          </Field>
          <Field label="To" hint="The planner keeps to these dates" error={shown.toDate}>
            <DateField value={form.toDate} onChange={v => set('toDate', v)} ariaLabel="To" min={form.fromDate || undefined} clearable />
          </Field>
        </div>
        <div className={s.formTwo}>
          {form.kind === 'LEAD_TIME_DISRUPTION' && (
            <Field label="Which supplier" hint="Empty = every supplier" htmlFor="scenario-supplier">
              <Select id="scenario-supplier" value={form.supplierId} onChange={e => set('supplierId', e.target.value)}>
                <option value="">Every supplier</option>
                {supplierOptions}
              </Select>
            </Field>
          )}
          <Field
            label="Which SKUs"
            hint={skuCount ? `${skuCount} ${skuCount === 1 ? 'SKU or prefix' : 'SKUs or prefixes'}; a trailing * matches the start (GALE-*).` : 'Empty = every SKU. A trailing * matches the start (GALE-*).'}
            error={shown.skus}
            htmlFor="scenario-skus"
          >
            <Input id="scenario-skus" value={form.skus} onChange={e => set('skus', e.target.value)} placeholder="JACKET-*, GLOVE-BLK-M" />
          </Field>
          <Field label="Which brands" hint={form.brands.length && skuCount ? 'A SKU must be in both: the SKUs and the brands.' : 'Empty = every brand'} htmlFor="scenario-brands">
            <MultiSelect
              id="scenario-brands"
              className={s.fillField}
              options={brandOptions(brandList ?? [], form.brands)}
              value={form.brands}
              onChange={v => set('brands', v)}
              placeholder="Every brand"
              formatLabel={v => brandWords(v) ?? 'Every brand'}
              heldReason={brandList ? null : brands.error ? 'The brands could not be read. Close the window and open it again.' : 'Reading the brands…'}
            />
          </Field>
        </div>
        <div className={s.formTwo}>
          <Field label="Horizon" htmlFor="scenario-horizon">
            <Select id="scenario-horizon" value={String(form.horizonDays)} onChange={e => set('horizonDays', Number(e.target.value))}>
              {[...new Set([...HORIZON_DAYS, form.horizonDays])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{d} days</option>)}
            </Select>
          </Field>
          <Field label="Note" htmlFor="scenario-note">
            <Input id="scenario-note" value={form.note} onChange={e => set('note', e.target.value)} placeholder="Chinese New Year 2027" />
          </Field>
        </div>
        {error && <p className={s.bad} role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
