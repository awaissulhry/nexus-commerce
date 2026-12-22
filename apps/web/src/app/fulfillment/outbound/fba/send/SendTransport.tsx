'use client'

/**
 * Outbound › FBA — the send window's Transport step (FBA v3 FW-32, board F54FbaSendTransport). Words and rules:
 * `sendTransportModel.ts` (pure, tested). The one write (Book · €: POST …/choice) and Void now (the home's dialog) stay with
 * their owners: FbaPlanModal's one button names the €, and the home's `useStopAndVoid` voids. Nothing here sends anything.
 *
 *   SendTransportPick    the carrier cards (partnered parcel · partnered pallet · own carrier), the chosen kind's carriers
 *                        and delivery windows when Amazon offers more than one, the note on what booking spends
 *   SendBookedLine       the booking: €, how long Amazon still cancels it for free, Cancel this send; who, when, the pick-up
 *   SendTransportBooked  a send that FAILED after Amazon booked it: €, the countdown, Void now, the shipments
 *   SendTransportAuto    Auto within limits is booking: the void-window rule
 */
import type { ReactNode } from 'react'
import { Ban, Calendar, CircleCheck, Clock, Info, Layers, MapPin, Pencil, RotateCcw, Truck } from 'lucide-react'

import { FBA_OWN_CARRIER_LIMITS, fbaPlacementCurrency, type FbaPlacementOption, type FbaPlanView } from '@nexus/shared/fba-send'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Countdown, DateField, Field, KeyValue, Listbox } from '@/design-system/components'
import { Button, Input, Pill, RadioCard } from '@/design-system/primitives'

import {
  DRAWER_COPY, NO_OWN, fcOf, ownTyped, transportText, windowText, windowsByStart, withOwn, withTransport, withWindow, type ChoicePicks,
} from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import {
  TRANSPORT_COPY, bookedFacts, carrierCards, kindOf, pickedKind, type CarrierCard, type CarrierIcon, type CarrierKind, type TransportBooked,
} from './sendTransportModel'
import s from './sendTransport.module.css'

const KIND_ICON: Readonly<Record<CarrierKind, ReactNode>> = {
  parcel: <Truck size={14} aria-hidden />,
  pallet: <Layers size={14} aria-hidden />,
  own: <MapPin size={14} aria-hidden />,
}
const LINE_ICON: Readonly<Record<CarrierIcon, ReactNode>> = {
  check: <CircleCheck size={13} aria-hidden />,
  clock: <Clock size={13} aria-hidden />,
  calendar: <Calendar size={13} aria-hidden />,
  edit: <Pencil size={13} aria-hidden />,
  ban: <Ban size={13} aria-hidden />,
  info: <Info size={13} aria-hidden />,
}

/* ── pick ─────────────────────────────────────────────────────────────────────────────────────── */

export function SendTransportPick({ plan, option, picks, onPicks }: {
  plan: FbaPlanView
  option: FbaPlacementOption
  picks: ChoicePicks
  onPicks: (picks: ChoicePicks) => void
}) {
  const cards = carrierCards(plan, option, picks)
  const kind = pickedKind(option, picks)
  return (
    <section className={s.now} aria-label="Pick the carrier">
      <div className={s.cards} role="radiogroup" aria-label="Carriers">
        {cards.map((card) => (
          <CarrierCardView key={card.kind} plan={plan} card={card} on={card.kind === kind} onPick={() => card.picks && onPicks(card.picks)} />
        ))}
      </div>
      {kind && <KindPicks option={option} kind={kind} picks={picks} onPicks={onPicks} />}
      {kind === 'own' && <OwnFields option={option} picks={picks} onPicks={onPicks} />}
    </section>
  )
}

/** FW-32 (2, 3): the own carrier's name, price and pick-up day per shipment — optional, kept in Nexus. */
function OwnFields({ option, picks, onPicks }: { option: FbaPlacementOption; picks: ChoicePicks; onPicks: (picks: ChoicePicks) => void }) {
  const several = option.shipments.length > 1
  const currency = fbaPlacementCurrency(option)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(Date.now())
  return (
    <>
      {option.shipments.map((shipment) => {
        const id = shipment.shipmentId
        const typed = picks[id]?.own ?? NO_OWN
        const of = several ? ` · ${fcOf(shipment)}` : ''
        const problem = ownTyped(option, picks[id]).problem
        return (
          <div key={id} className={s.picks}>
            <Field label={`Carrier name${of}`}>
              <Input size="sm" value={typed.carrierName} maxLength={FBA_OWN_CARRIER_LIMITS.name} placeholder="Optional" autoComplete="off" onChange={(e) => onPicks(withOwn(picks, id, { carrierName: e.target.value }))} />
            </Field>
            <Field label={`Price, ${currency}${of}`} error={problem ?? undefined}>
              <Input size="sm" value={typed.price} inputMode="decimal" placeholder="Optional" autoComplete="off" onChange={(e) => onPicks(withOwn(picks, id, { price: e.target.value }))} />
            </Field>
            <Field label={`Pick-up day${of}`}>
              <DateField value={typed.pickupOn} min={today} clearable placeholder="Optional" ariaLabel={`Pick-up day${of}`} onChange={(v) => onPicks(withOwn(picks, id, { pickupOn: v ?? '' }))} />
            </Field>
          </div>
        )
      })}
      <p className={s.note}><Pencil size={13} aria-hidden /> {TRANSPORT_COPY.ownOptional}</p>
    </>
  )
}

function CarrierCardView({ plan, card, on, onPick }: { plan: FbaPlanView; card: CarrierCard; on: boolean; onPick: () => void }) {
  const id = `fba-carrier-${plan.id}-${card.kind}`
  return (
    <RadioCard
      className={`${s.card}${card.offered ? '' : ` ${s.off}`}`}
      name={`fba-carrier-${plan.id}`}
      value={card.kind}
      checked={on}
      selected={on}
      // A kind Amazon did not offer cannot be picked; the card says why (no native disabled: it stays reachable).
      aria-disabled={card.offered ? undefined : true}
      aria-describedby={card.why ? `${id}-why` : undefined}
      onChange={() => { if (card.offered) onPick() }}
      title={(
        <span className={s.top}>
          <span className={s.name}>{KIND_ICON[card.kind]}{card.title}</span>
          <span className={s.price}>{card.price}</span>
        </span>
      )}
      description={(
        <span className={s.body}>
          {card.pill && <Pill tone={card.pill.tone} className={s.pill}>{card.pill.words}</Pill>}
          <ul className={s.lines} id={card.why ? `${id}-why` : undefined}>
            {card.lines.map((l) => <li key={l.words}>{LINE_ICON[l.icon]}<span>{l.words}</span></li>)}
          </ul>
        </span>
      )}
    />
  )
}

/** The chosen kind's carriers (more than one of the kind for a shipment) and the own carrier's delivery windows. */
function KindPicks({ option, kind, picks, onPicks }: { option: FbaPlacementOption; kind: CarrierKind; picks: ChoicePicks; onPicks: (picks: ChoicePicks) => void }) {
  const rows = option.shipments.map((shipment) => {
    const pick = picks[shipment.shipmentId]
    const ofKind = shipment.transport.filter((t) => kindOf(t) === kind)
    const windows = windowsByStart(shipment)
    const carrier = ofKind.length > 1
    const window = kind === 'own' && windows.length > 1
    if (!carrier && !window) return null
    return (
      <div key={shipment.shipmentId} className={s.picks}>
        {carrier && (
          <Field label={DRAWER_COPY.carrier(fcOf(shipment))}>
            <Listbox size="sm" options={ofKind.map((t) => ({ value: t.transportationOptionId, label: transportText(t) }))} value={pick?.transportationOptionId}
              onChange={(value) => onPicks(withTransport(picks, option, shipment.shipmentId, value))} />
          </Field>
        )}
        {window && (
          <Field label={DRAWER_COPY.window(fcOf(shipment))}>
            <Listbox size="sm" options={windows.map((w) => ({ value: w.deliveryWindowOptionId, label: windowText(w) }))} value={pick?.deliveryWindowOptionId ?? undefined}
              onChange={(value) => onPicks(withWindow(picks, option, shipment.shipmentId, value))} />
          </Field>
        )}
      </div>
    )
  }).filter(Boolean)
  return rows.length ? <>{rows}</> : null
}

/* ── booked ───────────────────────────────────────────────────────────────────────────────────── */

/** While the labels are made and printed: what is booked, and until when Amazon gives the money back. Voiding the carrier
 *  cancels the whole send, so the button says that; the dialog behind it names the € and asks once. */
export function SendBookedLine({ booked, heldReason, onCancel }: { booked: TransportBooked; heldReason: string | null; onCancel: () => void }) {
  return (
    <div className={s.booked} role="group" aria-label="Booked">
      <p className={booked.urgent ? `${s.bookedWords} ${s.danger}` : s.bookedWords}>
        <CircleCheck size={14} aria-hidden />
        <span><b>{booked.title}</b> · free to cancel until {booked.until} (<Countdown to={booked.voidableUntil} label={(left) => `${left} left`} doneLabel="ended" />)</span>
      </p>
      <Button size="sm" className={s.touch} heldReason={heldReason} onClick={onCancel}>Cancel this send…</Button>
      <p className={s.bookedFacts}>{bookedFacts(booked).map((f) => <span key={f.label}>{f.label}: <b>{f.value}</b></span>)}</p>
    </div>
  )
}

export function SendTransportBooked({ booked, voidHeld, onVoid }: {
  booked: TransportBooked
  /** Why Void now waits (no permission, no void dialog here), else null. */
  voidHeld: string | null
  onVoid: () => void
}) {
  const pallet = booked.mode === 'PALLET'
  return (
    <section className={s.now} aria-label="Booked">
      <Banner
        tone={pallet || booked.urgent ? 'warning' : 'info'}
        icon={<Clock size={16} aria-hidden />}
        title={<>{booked.title} · <Countdown to={booked.voidableUntil} label={(left) => `void ends in ${left}`} doneLabel="void window ended" /></>}
        action={<Button size="sm" variant="danger" heldReason={voidHeld} onClick={onVoid}><RotateCcw size={13} aria-hidden /> Void now</Button>}
      >
        {booked.text}
      </Banner>
      <div className={s.meter}>
        <p className={s.meterLabel}>{booked.meter}</p>
        <StageBar
          variant="meter"
          size="sm"
          label={booked.meter}
          max={100}
          segments={[{ id: 'used', label: 'window used', value: Math.round(booked.used * 100), tone: pallet || booked.urgent ? 'warn' : 'cat-1' }]}
          words={<>{booked.meterWords}<span className={booked.urgent ? s.danger : s.until}>{booked.until}</span></>}
          wordsText={`${booked.meterWords}${booked.until}`}
        />
      </div>
      {booked.items.length > 0 && <KeyValue columns={3} items={booked.items} />}
    </section>
  )
}

/* ── Auto within limits is booking ────────────────────────────────────────────────────────────── */

export function SendTransportAuto() {
  return <p className={s.note}><Info size={13} aria-hidden /> {TRANSPORT_COPY.autoRule}</p>
}
