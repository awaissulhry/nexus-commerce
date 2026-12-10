'use client'

/**
 * Edit ship-to address (PR B) — the drawer's "Ship to" section: the address the labels use, "Copy address",
 * "Edit address" (a form; before a label is bought; held on Amazon orders), and, when the address was edited in Nexus,
 * an "Edited in Nexus" tag with "Use the channel address". Nothing is written to the channel. When "Edit address" is held
 * (Amazon, a closed order, a label bought) the reason is also shown as text under the heading: phone and keyboard
 * users see it without hovering the button.
 * PUT / DELETE /api/orders/:id/ship-to (apps/api services/orders/ship-to-edit.service.ts).
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { Copy, MapPin } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useTranslations } from '@/lib/i18n/use-translations'
import {
  formFromShipTo, missingRequired, shipToEditHeldReason, shipToLines,
  type ShipTo, type ShipToForm, type ShipToShipment,
} from './shipToModel'
import styles from './shipTo.module.css'

export interface ShipToActivity { action: string; userId: string | null; createdAt: string }

export function ShipToSection({ order, shipTo, activity, onChanged, notify }: {
  order: { id: string; channel: string; status: string; shipments: ShipToShipment[] }
  shipTo: ShipTo | null
  activity: ShipToActivity[]
  onChanged: () => void
  notify: { success: (message: string) => void; error: (message: string) => void }
}) {
  const { t } = useTranslations()
  const [editing, setEditing] = useState(false)
  const [reverting, setReverting] = useState(false)
  const lines = shipToLines(shipTo)
  const editHeld = shipToEditHeldReason(order)
  const revertHeld = shipToEditHeldReason(order, true)
  const lastEdit = activity.find((a) => a.action === 'ship-to-edit')

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      notify.success(t('outbound.drawer.copyAddress.toast'))
    } catch {
      notify.error('Could not copy the address')
    }
  }

  async function revert() {
    if (reverting) return
    setReverting(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/orders/${encodeURIComponent(order.id)}/ship-to`, { method: 'DELETE' })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) { notify.error(out.error ?? 'Could not restore the channel address'); return }
      notify.success('Labels use the channel address again')
      onChanged()
    } catch {
      notify.error('Could not restore the channel address')
    } finally {
      setReverting(false)
    }
  }

  return (
    <section className={styles.section} aria-label={t('outbound.drawer.shipTo')}>
      <div className={styles.head}>
        <span className={styles.title}><MapPin size={12} aria-hidden /> {t('outbound.drawer.shipTo')}</span>
        {shipTo?.edited && <Tag tone="info" title={lastEdit ? `Edited ${new Date(lastEdit.createdAt).toLocaleString()}` : undefined}>Edited in Nexus</Tag>}
        <span className={styles.actions}>
          <Button size="xs" variant="ghost" onClick={copy} disabled={lines.length === 0} aria-label={t('outbound.drawer.copyAddress.title')} title={t('outbound.drawer.copyAddress.title')}>
            <Copy size={11} aria-hidden />
          </Button>
          <Button size="xs" onClick={() => setEditing(true)} heldReason={editHeld ?? undefined}>Edit address</Button>
        </span>
      </div>
      {editHeld && <p className={styles.muted}>{editHeld}</p>}
      {lines.length > 0
        ? <div className={styles.lines}>{lines.map((line, i) => <div key={i}>{line}</div>)}</div>
        : <p className={styles.muted}>No address on this order.</p>}
      {shipTo?.edited && (
        <p className={styles.muted}>
          Labels use this address, not the channel&apos;s.{' '}
          {lastEdit && <>Edited {new Date(lastEdit.createdAt).toLocaleString()}. </>}
          <Button variant="link" inline onClick={revert} heldReason={revertHeld ?? undefined} disabled={reverting}>
            {reverting ? 'Restoring…' : 'Use the channel address'}
          </Button>
        </p>
      )}
      {editing && (
        <ShipToModal
          orderId={order.id}
          initial={formFromShipTo(shipTo)}
          onClose={() => setEditing(false)}
          onSaved={(warnings) => {
            setEditing(false)
            notify.success(warnings.length > 0 ? `Address saved. Check: ${warnings[0]}` : 'Address saved. Labels use it from now on.')
            onChanged()
          }}
        />
      )}
    </section>
  )
}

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

function ShipToModal({ orderId, initial, onClose, onSaved }: {
  orderId: string
  initial: ShipToForm
  onClose: () => void
  onSaved: (warnings: string[]) => void
}) {
  const formId = useId()
  const [form, setForm] = useState<ShipToForm>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ShipToForm, string>>>({})
  const inFlight = useRef(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current) return
    const missing = missingRequired(form)
    if (missing) { setError(missing); return }
    inFlight.current = true; setBusy(true); setError(null); setFieldErrors({})
    try {
      const res = await fetch(`${getBackendUrl()}/api/orders/${encodeURIComponent(orderId)}/ship-to`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) {
        const issues: Array<{ field: string; severity: string; message: string }> = out.issues ?? []
        const byField: Partial<Record<keyof ShipToForm, string>> = {}
        const map: Record<string, keyof ShipToForm> = { name: 'name', address: 'addressLine1', city: 'city', postalCode: 'postalCode', country: 'countryCode', phone: 'phone' }
        for (const issue of issues) if (issue.severity === 'error' && map[issue.field]) byField[map[issue.field]] = issue.message
        setFieldErrors(byField)
        setError(out.error ?? 'The address could not be saved.')
        return
      }
      onSaved((out.warnings ?? []).map((w: { message: string }) => w.message))
    } catch {
      setError('The address could not be saved.')
    } finally {
      setBusy(false); inFlight.current = false
    }
  }

  return (
    <Modal open onClose={() => { if (!busy) onClose() }} size="md" title="Edit ship-to address"
      subtitle="Labels, rates and the packing slip use this address. The channel's order and the invoice keep the original."
      busy={busy}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form={formId} disabled={busy}>{busy ? 'Saving…' : 'Save address'}</Button></>}>
      <form id={formId} className={styles.form} onSubmit={submit} aria-busy={busy}>
        {error && <Banner tone="danger">{error}</Banner>}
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
