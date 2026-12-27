'use client'

/**
 * The Book a pickup form (board O31bCarrierPickups' card; O34EndOfDay's modal wraps it, `_ui/BookPickupModal.tsx`):
 *
 *   How often  Once · Every week                       Days  Mon … Sun (weekly; the daily job books each morning)
 *   Date (once) · Warehouse · From · To                Carrier (only when Sendcloud offers more than one)
 *   Province / Pickup phone of <warehouse> (only when the carrier needs it and the warehouse lacks it; saved there)
 *   Notes                                              a refusal stays in a danger Banner in the form
 *
 * `useBookPickup` holds the form and its press: the warehouse fields are saved first (PATCH /api/fulfillment/warehouses/:id),
 * then POST /api/fulfillment/carriers/SENDCLOUD/pickups goes with an Idempotency-Key (`sendKeyed`), one key per press; any 5xx is an unknown outcome, never "not booked".
 * When the answer is unknown the form is frozen, so a second press sends the same request under the same key (it runs
 * once); Cancel drops the key.
 */
import { useEffect, useRef, useState } from 'react'
import { Banner, DateField, Field } from '@/design-system/components'
import { Checkbox, Input, SegmentedControl, Select } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, IDEMPOTENCY_KEY_HEADER } from '@/lib/command-key'
import {
  DAYS, bookKeepsKey, bookOutcome, bookedNotice, carrierOptions, chosenCarrier, emptyDraft, missingWarehouseFields, pickupBlocker, pickupRequestBody,
  startWarehouse, today, warehousePatch, type BookNotice, type Day, type PickupCarrier, type PickupDraft, type PickupWarehouse,
} from './pickupForm'
import s from './carriers.module.css'

export const PICKUP_PATH = '/api/fulfillment/carriers/SENDCLOUD/pickups'
/** One carrier's pickups (GET list, POST book): the route lives here, with the keyed send (`sendKeyed`). */
export const carrierPickupsPath = (code: string) => `/api/fulfillment/carriers/${encodeURIComponent(code)}/pickups`
/** POST …/pickups/:id/cancel, sent only through `sendKeyed` (useCancelPickup). */
export const pickupCancelPath = (code: string, id: string) => `${carrierPickupsPath(code)}/${encodeURIComponent(id)}/cancel`

/**
 * A keyed POST whose key is kept or dropped by the caller's rule (`keep`), not by `sendCommand`'s: a pickup's 5xx with a
 * JSON body is an unknown outcome here, so its key must survive. Throws only when no answer arrived (the key is kept).
 */
export async function sendKeyed<T>(slot: CommandKey, url: string, init: RequestInit, keep: (status: number, body: T | null) => boolean) {
  const key = slot.take()
  const headers = new Headers(init.headers)
  headers.set(IDEMPOTENCY_KEY_HEADER, key)
  const response = await fetch(url, { ...init, headers })
  const body = (await response.json().catch(() => null)) as T | null
  if (!keep(response.status, body)) slot.settle(key, 200, null)
  return { status: response.status, ok: response.ok, body }
}
const DAYS_HINT = 'The daily job books it with Sendcloud each morning of these days, not on a national holiday'
const FROZEN = 'The last Book pickup may have booked it: the form stays as it is. Book pickup again sends the same request (Nexus answers it once); Cancel starts a new booking, so check the Sendcloud panel first.'

export interface BookPickupFormProps {
  carriers: PickupCarrier[]
  carriersError: string | null
  warehouses: PickupWarehouse[]
  draft: PickupDraft
  onDraft: (patch: Partial<PickupDraft>) => void
  formError: string | null
  fieldErrors: { provinceCode?: string; pickupPhone?: string }
  /** Why the fields cannot change now (an unknown outcome); null when they can. */
  frozen: string | null
  /** Focus the first field (How often) when the form opens: it opens from a button the open card then holds. */
  autoFocus?: boolean
}

export function BookPickupForm({ carriers, carriersError, warehouses, draft, onDraft, formError, fieldErrors, frozen, autoFocus = false }: BookPickupFormProps) {
  const howOften = useRef<HTMLDivElement>(null)
  // The chosen option is the radio group's tab stop (roving tabindex): focus lands there, as Tab would.
  useEffect(() => {
    if (autoFocus) howOften.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus()
  }, [autoFocus])
  const options = carrierOptions(carriers)
  const warehouse = warehouses.find((w) => w.id === draft.warehouseId) ?? null
  const missing = missingWarehouseFields(chosenCarrier(carriers, draft.carrier), warehouse)
  const set = (patch: Partial<PickupDraft>) => { if (!frozen) onDraft(patch) }
  const toggleDay = (d: Day, on: boolean) => set({ days: DAYS.filter((x) => (x === d ? on : draft.days.includes(x))) })

  return (
    <div className={s.body}>
      {carriersError && <Banner tone="warning" title="Carriers not read">{carriersError}</Banner>}
      <div ref={howOften} className={s.fit}>
        <SegmentedControl
          size="sm"
          ariaLabel="How often"
          value={draft.recurring ? 'rec' : 'once'}
          options={[{ value: 'once', label: 'Once' }, { value: 'rec', label: 'Every week' }]}
          onChange={(v) => set({ recurring: v === 'rec' })}
        />
      </div>
      {draft.recurring && (
        <Field label="Days" hint={DAYS_HINT}>
          <div className={s.days} role="group" aria-label="Days">
            {DAYS.map((d) => (
              <Checkbox key={d} label={d} checked={draft.days.includes(d)}
                aria-disabled={frozen ? true : undefined} onChange={(e) => toggleDay(d, e.target.checked)} />
            ))}
          </div>
        </Field>
      )}
      <div className={s.g3}>
        {!draft.recurring && (
          <Field label="Date">
            <DateField value={draft.scheduledFor} min={today(Date.now())} onChange={(v) => set({ scheduledFor: v })} ariaLabel="Date" />
          </Field>
        )}
        <Field label="Warehouse">
          <Select value={draft.warehouseId} aria-disabled={frozen ? true : undefined} onChange={(e) => set({ warehouseId: e.target.value })}>
            <option value="">Sendcloud default</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code}{w.isDefault ? ' (default)' : ''}</option>)}
          </Select>
        </Field>
        <Field label="From">
          <Input type="time" value={draft.windowStart} readOnly={!!frozen} onChange={(e) => set({ windowStart: e.target.value })} />
        </Field>
        <Field label="To">
          <Input type="time" value={draft.windowEnd} readOnly={!!frozen} onChange={(e) => set({ windowEnd: e.target.value })} />
        </Field>
        {options.length > 0 && (
          <Field label="Carrier" required>
            <Select value={draft.carrier} aria-disabled={frozen ? true : undefined} onChange={(e) => set({ carrier: e.target.value })}>
              <option value="">Choose the carrier</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        )}
        {missing.provinceCode && (
          <Field label={`Province of ${warehouse?.code ?? 'the warehouse'}`} hint="The carrier needs it. Saved to the warehouse; ISO 3166-2, for example IT-RN." error={fieldErrors.provinceCode}>
            <Input value={draft.provinceCode} readOnly={!!frozen} placeholder="IT-RN" autoComplete="off" onChange={(e) => set({ provinceCode: e.target.value })} />
          </Field>
        )}
        {missing.pickupPhone && (
          <Field label={`Pickup phone of ${warehouse?.code ?? 'the warehouse'}`} hint="The carrier needs it. Saved to the warehouse; with the country code, for example +39 0541 123456." error={fieldErrors.pickupPhone}>
            <Input type="tel" value={draft.pickupPhone} readOnly={!!frozen} placeholder="+39 0541 123456" autoComplete="tel" onChange={(e) => set({ pickupPhone: e.target.value })} />
          </Field>
        )}
      </div>
      <Field label="Notes" hint="Optional">
        <Input value={draft.notes} readOnly={!!frozen} placeholder="Driver instructions, gate code" maxLength={500} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
      {frozen && <p className={s.p}>{frozen}</p>}
      {formError && <Banner tone="danger" title="Pickup not booked">{formError}</Banner>}
    </div>
  )
}

export interface BookPickup {
  form: BookPickupFormProps
  /** Why Book pickup cannot be pressed (the busy state included); null when it can. */
  held: string | null
  busy: boolean
  submit: () => Promise<void>
  /** Close the form: empties it and drops a pending key (the next form is a new command). */
  reset: () => void
}

/**
 * The form's state and its press. `onBooked` gets what to say once Nexus answered (booked, or an unknown outcome) and
 * reads the pickups again; the form stays open on a refusal.
 */
export function useBookPickup({ carriers, carriersError, warehouses, onWarehouse, heldReason, onBooked }: {
  carriers: PickupCarrier[]
  carriersError: string | null
  warehouses: PickupWarehouse[]
  /** A warehouse saved with its new province / phone. */
  onWarehouse: (w: PickupWarehouse) => void
  heldReason: string | null
  onBooked: (notice: BookNotice, done: boolean) => Promise<unknown> | void
}): BookPickup {
  const [draft, setDraft] = useState<PickupDraft>(() => emptyDraft(Date.now(), startWarehouse(warehouses)))
  const [seeded, setSeeded] = useState(warehouses.length > 0)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ provinceCode?: string; pickupPhone?: string }>({})
  const [key] = useState(() => new CommandKey())
  // A second press before React re-renders the held button still sends one request.
  const inFlight = useRef(false)

  // The warehouses come after the first render: start on the default one once they are read.
  if (!seeded && warehouses.length) {
    setSeeded(true)
    setDraft((d) => (d.warehouseId ? d : { ...d, warehouseId: startWarehouse(warehouses) }))
  }

  const carrier = chosenCarrier(carriers, draft.carrier)
  const warehouse = warehouses.find((w) => w.id === draft.warehouseId) ?? null
  const blocker = pickupBlocker(carriers, draft)
  const held = heldReason ?? (busy ? 'Booking…' : pending ? null : blocker)

  const reset = () => {
    const k = key.pending
    if (k) key.settle(k, 200, null)
    setPending(false)
    setFormError(null)
    setFieldErrors({})
    setDraft(emptyDraft(Date.now(), startWarehouse(warehouses)))
  }

  const submit = async () => {
    if (held || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setFormError(null)
    setFieldErrors({})
    const then = 'Look at the pickups after the reload, and at the Sendcloud panel. Book pickup again sends the same request and never books twice; to book anew, press Cancel first.'
    try {
      // The province / phone typed here belong to the warehouse: saved there first, so every later pickup has them.
      const patch = pending ? null : warehousePatch(draft, missingWarehouseFields(carrier, warehouse))
      if (warehouse && patch) {
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/warehouses/${encodeURIComponent(warehouse.id)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
        })
        const body = (await res.json().catch(() => null)) as { error?: string; field?: string; warehouse?: Partial<PickupWarehouse> } | null
        if (!res.ok) {
          if (body?.field === 'provinceCode' || body?.field === 'pickupPhone') setFieldErrors({ [body.field]: body.error })
          else setFormError(body?.error ?? `The warehouse was not saved: Nexus answered ${res.status}. Nothing was booked.`)
          return
        }
        onWarehouse({ ...warehouse, ...patch, ...(body?.warehouse ?? {}) })
      }
      type Answer = { error?: string; pickup?: { externalRef?: string | null } | null; externalRef?: string | null; warnings?: string[] }
      const sent = await sendKeyed<Answer>(
        key, `${getBackendUrl()}${PICKUP_PATH}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pickupRequestBody(draft, carrier)) },
        (status, body) => bookKeepsKey(bookOutcome(status, body)),
      )
      const outcome = bookOutcome(sent.status, sent.body)
      if (outcome === 'unknown') {
        setPending(true)
        await onBooked({ tone: 'danger', title: 'Outcome unknown', description: `${sent.body?.error ?? `Nexus answered ${sent.status}.`} ${then}` }, false)
        return
      }
      setPending(false)
      if (outcome === 'reused') {
        setFormError('An earlier Book pickup with the same key already reached Nexus. Look at the pickups before you book again.')
        await onBooked({ tone: 'warning', title: 'Book pickup: this press was not sent again', description: 'Look at the pickups before you book again.' }, false)
        return
      }
      if (outcome === 'refused') {
        setFormError(sent.body?.error ?? `Nexus answered ${sent.status}. Nothing was booked.`)
        return
      }
      const recurring = draft.recurring
      reset()
      await onBooked(bookedNotice(recurring, sent.body), true)
    } catch (e) {
      // No answer: the key stays, the form is frozen, a second press is the same request.
      setPending(!!key.pending)
      await onBooked({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} ${then}` }, false)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return {
    form: {
      carriers, carriersError, warehouses, draft, formError, fieldErrors,
      onDraft: (patch) => setDraft((d) => ({ ...d, ...patch })),
      frozen: pending ? FROZEN : busy ? 'Booking…' : null,
    },
    held, busy, submit, reset,
  }
}
