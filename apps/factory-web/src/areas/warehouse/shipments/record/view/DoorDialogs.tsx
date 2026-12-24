'use client'

import { useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Checkbox, RadioCard, Select } from '@nexus/ui/primitives'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { DepthDialog } from '../../queue/shared/DepthDialog'
import { useDoorWords } from '../../queue/shared/door-words'
import { REASON_LIMITS } from '../../queue/move/model'
import type { Shipment } from '../../api'
import type { CarrierReturn } from '../doors-api'
import { ddtRequiredHeld, defaultPlaceOf, receiveHeld, someFinished, toHold, type DdtRequiredForm, type ReceiveForm } from '../doors'

/**
 * F-OS-203 (order SHIPMENTS tab, 10-design §7 D7; 18-lead-settles L3, L6) — two windows Warehouse and the order's Shipments tab share
 * (ONE component each, mounted by ShipmentDoor.tsx on both pages): This shipment travels without a DDT… / Put back the DDT, and
 * Receive the garments back…. Each says what happens, what the customer sees, what never changes, and asks why. Centred, never a
 * drawer; ⌘↵ confirms; a refusal is said inside. The words come in the page's catalogues (`order-shipments`, Warehouse's).
 */

export function DdtRequiredDialog({ shipment, busy, problem, onGo, onClose }: { shipment: Shipment; busy: boolean; problem: string | null; onGo: (form: DdtRequiredForm) => void; onClose: () => void }) {
  const { t, say } = useDoorWords()
  const [form, setForm] = useState<DdtRequiredForm>({ ticked: false, reason: '' })
  const without = shipment.ddtRequired
  return (
    <DepthDialog
      title={without ? t('door.ddt.title', { number: shipment.number }) : t('door.ddt.backTitle', { number: shipment.number })}
      held={say(ddtRequiredHeld(shipment, form, busy))}
      onGo={() => onGo(form)}
      goLabel={without ? t('door.ddt.go') : t('door.ddt.backGo')}
      onClose={onClose}
      problem={problem}
    >
      {without ? (
        <>
          <p className="fw-sh-hint">{t('door.ddt.what')}</p>
          <Checkbox label={t('door.ddt.tick')} checked={form.ticked} onChange={(event) => setForm((current) => ({ ...current, ticked: event.target.checked }))} />
          <p className="fw-sh-hint">{t('door.ddt.hint')}</p>
          <p className="fw-sh-hint">{t('door.ddt.told')}</p>
          <p className="fw-sh-hint">{t('door.ddt.never')}</p>
        </>
      ) : (
        <p className="fw-sh-hint">{t('door.ddt.backWhat')}</p>
      )}
      <Field label={t('door.why')} required hint={t('door.officeOnly')}>
        <Textarea rows={2} limit={REASON_LIMITS.max} value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} />
      </Field>
      <p className="fw-sh-hint">{t('door.audit')}</p>
    </DepthDialog>
  )
}

export function ReceiveBackDialog({ read, busy, problem, onGo, onClose }: { read: CarrierReturn; busy: boolean; problem: string | null; onGo: (form: ReceiveForm) => void; onClose: () => void }) {
  const { t, say } = useDoorWords()
  const [form, setForm] = useState<ReceiveForm>(() => ({ locationId: defaultPlaceOf(read), whole: null, holdLocationId: read.defaultHoldLocationId, note: '' }))
  const asks = read.protective > 0
  const held = toHold(read, form)
  return (
    <DepthDialog title={t('door.receive.title', { number: read.number })} held={say(receiveHeld(read, form, busy))} onGo={() => onGo(form)} goLabel={t('door.receive.go', { count: read.garments })} onClose={onClose} problem={problem}>
      <p className="fw-sh-hint">{t(asks ? 'door.receive.brought' : 'door.receive.what', { count: read.garments })}</p>
      {read.cells.length > 0 ? (
        <ul className="fw-sh-list">
          {read.cells.map((cell) => (
            <li key={cell.cellId}>
              {cell.label} · {cell.garments}
            </li>
          ))}
        </ul>
      ) : null}
      {asks ? (
        <fieldset className="fw-shd-choices">
          <legend className="fw-sh-h3">{t('door.receive.whole.ask')}</legend>
          {([true, false] as const).map((whole) => (
            <RadioCard
              key={String(whole)}
              name="receive-whole"
              value={String(whole)}
              checked={form.whole === whole}
              selected={form.whole === whole}
              onChange={() => setForm((current) => ({ ...current, whole }))}
              title={t(whole ? 'door.receive.whole.yes' : 'door.receive.whole.no')}
              description={whole ? t('door.receive.whole.yesThen') : t('door.receive.whole.noThen', { count: read.protective })}
            />
          ))}
        </fieldset>
      ) : null}
      {held > 0 && read.holdPlaces.length > 1 ? (
        <Field label={t('door.receive.holdPlace')} required>
          <Select size="sm" value={form.holdLocationId ?? ''} onChange={(event) => setForm((current) => ({ ...current, holdLocationId: event.target.value || null }))}>
            <option value="">{t('door.receive.pickPlace')}</option>
            {read.holdPlaces.map((place) => (
              <option key={place.id} value={place.id}>
                {place.code} · {place.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {read.places.length > 1 && someFinished(read, form) ? (
        <Field label={t('door.receive.place')} required>
          <Select size="sm" value={form.locationId ?? ''} onChange={(event) => setForm((current) => ({ ...current, locationId: event.target.value || null }))}>
            <option value="">{t('door.receive.pickPlace')}</option>
            {read.places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.code} · {place.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label={t('door.wordsOptional')} hint={t('door.officeOnly')}>
        <Textarea rows={2} limit={REASON_LIMITS.max} value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} />
      </Field>
      {someFinished(read, form) ? <p className="fw-sh-hint">{t('door.receive.then')}</p> : null}
      {held > 0 ? <p className="fw-sh-hint">{t('door.receive.holdThen')}</p> : null}
      <p className="fw-sh-hint">{t('door.receive.noWayBack')}</p>
    </DepthDialog>
  )
}
