'use client'

/**
 * Edit ship-to address — the form of the order popup's "Edit address" (Outbound v2 Overview, board O07; before a label is
 * bought; held on Amazon orders). Nothing is written to the channel. PUT /api/orders/:id/ship-to
 * (apps/api services/orders/ship-to-edit.service.ts).
 *
 * What went wrong stands in the foot, beside the buttons: it is seen wherever the form was scrolled to, and nothing moves. When
 * the answer does not say whether the address was saved, the window stays open with what was typed: the save writes the whole
 * address, so pressing it again does the same thing, never a second one. It also says which address it was opened with (`seen`):
 * when somebody changed it since, the server saves nothing and says so. With nothing changed the button is held: a save would keep
 * the address of the channel as our own copy, and a later correction of the buyer would reach no label.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { unknownOutcome } from '../_order/refusals'
import { missingRequired, sameForm, type ShipToForm } from './shipToModel'
import styles from './shipTo.module.css'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'

const FIELDS: Array<{ key: keyof ShipToForm; label: string; required?: boolean; hint?: string; autoComplete: string }> = [
  { key: 'name', label: 'Recipient name', required: true, autoComplete: 'name' },
  { key: 'company', label: 'Company', autoComplete: 'organization' },
  { key: 'addressLine1', label: 'Street address', required: true, autoComplete: 'address-line1' },
  { key: 'addressLine2', label: 'Address line 2', autoComplete: 'address-line2' },
  { key: 'postalCode', label: 'Postal code', required: true, autoComplete: 'postal-code' },
  { key: 'city', label: 'City', required: true, autoComplete: 'address-level2' },
  { key: 'stateOrProvince', label: 'Province or state', autoComplete: 'address-level1' },
  { key: 'countryCode', label: 'Country code', required: true, hint: 'Two letters, for example IT or DE.', autoComplete: 'country' },
  { key: 'phone', label: 'Phone', hint: 'Couriers often need it for delivery.', autoComplete: 'tel' },
]

export function ShipToModal({ orderId, initial, onClose, onSaved, onUnsure }: {
  orderId: string
  initial: ShipToForm
  onClose: () => void
  onSaved: (warnings: string[]) => void
  /** The answer did not say whether the address was saved (no answer, 502-504, a 500 without a code): read the order again. The window stays open. */
  onUnsure: () => void
}) {
  const formId = useId()
  const [opened] = useState<ShipToForm>(initial)
  const [form, setForm] = useState<ShipToForm>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ShipToForm, string>>>({})
  const inFlight = useRef(false)
  const same = sameForm(form, opened)
  const notSure = () => { setError('Nexus is not sure it was saved. Press “Save address” again.'); onUnsure() }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current || same) return
    const missing = missingRequired(form)
    if (missing) { setError(missing); return }
    inFlight.current = true; setBusy(true); setError(null); setFieldErrors({})
    try {
      const res = await fetch(`${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/ship-to`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, seen: opened }),
      })
      const out = await res.json().catch(() => null)
      if (!res.ok && unknownOutcome(res.status, out)) { notSure(); return }
      if (!res.ok) {
        const issues: Array<{ field: string; severity: string; message: string }> = out?.issues ?? []
        const byField: Partial<Record<keyof ShipToForm, string>> = {}
        const map: Record<string, keyof ShipToForm> = { name: 'name', address: 'addressLine1', city: 'city', postalCode: 'postalCode', country: 'countryCode', phone: 'phone' }
        for (const issue of issues) if (issue.severity === 'error' && map[issue.field]) byField[map[issue.field]] = issue.message
        setFieldErrors(byField)
        setError(out?.error ?? 'The address was not saved.')
        return
      }
      onSaved((out?.warnings ?? []).map((w: { message: string }) => w.message))
    } catch {
      notSure()
    } finally {
      setBusy(false); inFlight.current = false
    }
  }

  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" title="Edit ship-to address"
      subtitle="Labels, rates and the packing slip use this address. The channel's order and the invoice keep the original."
      busy={busy}
      footer={<><p className={styles.wrong} role="alert">{error}</p><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form={formId} disabled={busy} heldReason={same ? 'Nothing is changed yet' : null}><SteadyWords now={busy ? 'Saving…' : 'Save address'} all={['Save address', 'Saving…']} /></Button></>}>
      <form id={formId} className={styles.form} onSubmit={submit} aria-busy={busy}>
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} required={f.required} hint={f.hint} error={fieldErrors[f.key]}>
            <Input
              value={form[f.key]}
              autoComplete={f.autoComplete}
              maxLength={f.key === 'countryCode' ? 2 : 200}
              disabled={busy}
              onChange={(e) => setForm((current) => ({ ...current, [f.key]: e.target.value }))}
            />
          </Field>
        ))}
      </form>
    </Modal>
  )
}
