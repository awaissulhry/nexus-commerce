'use client'

/**
 * Outbound › FBA — the plan window's "Now" part (board F09FbaPlanWindow): the wide rail, then what this step asks for.
 * The words and every rule live in `fbaPlanNowModel.ts` (pure, tested); writes stay in FbaPlanModal (one ask, one key).
 */
import { createContext, useContext, type ReactNode } from 'react'
import { AlertTriangle, Clock, ExternalLink, Info, Plus, Printer, Truck } from 'lucide-react'

import { FBA_SEND_COPY, type FbaPlanView, type FbaShipmentView } from '@nexus/shared/fba-send'

import { CountMeter } from '@/design-system/charts/count-meter'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Countdown, SummaryTable, useNarrow } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { Button, Pill, RadioCard } from '@/design-system/primitives'

import { whenWords } from '../../_lib/whenWords'
import {
  RECEIVING_NOTE, boxTiles, cancelledShipmentWords, checkedInAt, nowShipments, nowTitle, optionCards, optionsMax, pickNote, receivedRows, receivedSummary,
  shipmentWords, showReconcile, wayWords, type OptionCard,
} from './fbaPlanNowModel'
import { RECONCILE_HREF, boardCard, shortDay } from './fbaBoardModel'
import s from './planNow.module.css'

const TIME_ZONE = 'Europe/Rome'

/** FW-27 (F59): inside the send window, the window draws the Now title row (title + live note); a part then keeps only
 *  its own words at the end (the options' countdown, a shipment's line). */
export const NowInWindow = createContext(false)

function NowHead({ plan, right }: { plan: FbaPlanView; right?: ReactNode }) {
  const inWindow = useContext(NowInWindow)
  if (inWindow) return right ? <div className={s.head}><span /><span className={s.right}>{right}</span></div> : null
  return (
    <div className={s.head}>
      <h3 className={s.title}>{nowTitle(plan)}</h3>
      {right && <span className={s.right}>{right}</span>}
    </div>
  )
}

/* ── pick ─────────────────────────────────────────────────────────────────────────────────────── */

/** "Options end in 21 h 14 m · 15 Dec 07:56" (F09, F53): the countdown to Amazon's expiry. In the send window it sits in
 *  the Now title row, next to the live note. */
export function OptionsCountdown({ plan }: { plan: FbaPlanView }) {
  const ends = plan.options?.expiresAt ?? null
  if (!ends) return null
  return (
    <span className={s.countdown}>
      <Clock size={13} aria-hidden className={s.clock} />
      <Countdown to={ends} label={(left) => `Options end in ${left}`} doneLabel="Options ended" />
      <span className={s.muted}>· {whenWords(ends, { timeZone: TIME_ZONE })}</span>
    </span>
  )
}

export function PlanNowPick({ plan, chosenId, onChoose, below }: {
  plan: FbaPlanView
  chosenId: string | null
  onChoose: (id: string) => void
  /** The chosen option's carrier selects (more than one quote), from the window. */
  below?: ReactNode
}) {
  const cards = optionCards(plan)
  const max = optionsMax(cards)
  // FW-31 (F53): inside the send window the countdown is in the window's Now title row.
  const inWindow = useContext(NowInWindow)
  return (
    <section className={s.now} aria-label={nowTitle(plan)}>
      {!inWindow && <NowHead plan={plan} right={plan.options?.expiresAt ? <OptionsCountdown plan={plan} /> : undefined} />}
      <div className={s.options} role="radiogroup" aria-label="Placement options">
        {cards.map((card) => (
          <OptionCardView key={card.id} plan={plan} card={card} max={max} on={card.id === chosenId} onChoose={onChoose} />
        ))}
      </div>
      {below}
      <p className={s.note}><Info size={13} aria-hidden /> {pickNote(plan, plan.options?.readAt ?? null, (iso) => whenWords(iso, { timeZone: TIME_ZONE }))}</p>
    </section>
  )
}

function OptionCardView({ plan, card, max, on, onChoose }: { plan: FbaPlanView; card: OptionCard; max: number; on: boolean; onChoose: (id: string) => void }) {
  return (
    <RadioCard
      className={s.optionCard}
      name={`fba-option-${plan.id}`}
      value={card.id}
      checked={on}
      selected={on}
      onChange={() => onChoose(card.id)}
      title={(
        <span className={s.optionTop}>
          <span className={s.optionName}>{card.name}{card.badge && <Pill tone={card.badge.tone}>{card.badge.words}</Pill>}</span>
          <span className={s.optionTotal}><b>{card.total}</b>{card.perUnit && <span className={s.muted}>{card.perUnit}</span>}</span>
        </span>
      )}
      description={(
        <span className={s.optionBody}>
          <span>{card.where}</span>
          {card.fee && <Pill tone={card.fee.tone} className={s.fee}>{card.fee.words}</Pill>}
          <StageBar
            variant="meter"
            size="sm"
            label={`${card.name} costs`}
            max={max}
            segments={[
              { id: 'carrier', label: 'carrier', value: card.parts.carrier, tone: 'cat-1' },
              { id: 'placement', label: 'placement', value: card.parts.placement, tone: 'good' },
              { id: 'packing', label: 'packing', value: card.parts.packing, tone: 'warn' },
            ]}
            wordsText={card.fees}
            words={card.fees}
          />
          {card.rows.map((r) => (
            <span key={r.fc} className={s.optionRow}><b>{r.fc}</b><span>{r.words}</span><span className={s.amount}>{r.amount}</span></span>
          ))}
        </span>
      )}
    />
  )
}

/* ── ready ────────────────────────────────────────────────────────────────────────────────────── */

export function PlanNowReady({ plan, now, heldReason, onShip, onLabels, labelsBusy }: {
  plan: FbaPlanView
  now: number
  heldReason: string | null
  onShip: (shipment: FbaShipmentView) => void
  onLabels: (shipment: FbaShipmentView) => void
  labelsBusy: string | null
}) {
  const shipments = nowShipments(plan)
  const card = boardCard(plan, { now, timeZone: TIME_ZONE })
  const day = (iso: string) => shortDay(Date.parse(iso), now, TIME_ZONE)
  const many = shipments.length > 1
  return (
    <section className={s.now} aria-label={nowTitle(plan)}>
      <NowHead plan={plan} right={!many && shipments[0] ? shipmentWords(shipments[0], day) : undefined} />
      {card.flag && <p className={s.flag} data-tone={card.flag.tone}><AlertTriangle size={14} aria-hidden /><span>{aheadWords(plan) ?? card.flag.text}</span></p>}
      {card.hold && (
        <StageBar
          variant="meter"
          size="sm"
          label={card.hold.label}
          max={card.hold.used + card.hold.rest}
          segments={[{ id: 'used', label: 'days used', value: card.hold.used, tone: card.hold.tone }]}
          words={<>{card.hold.words}{card.hold.bold && <b>{card.hold.bold}</b>}{card.hold.after}</>}
          wordsText={card.hold.label}
        />
      )}
      {card.boxes && (
        <CountMeter label="Boxes with tracking" value={card.boxes.tracked} max={card.boxes.total} size="sm" tone={card.boxes.tracked >= card.boxes.total ? 'good' : undefined}
          words={<>{card.boxes.tracked} of {card.boxes.total} boxes have tracking</>} wordsText={`${card.boxes.tracked} of ${card.boxes.total} boxes have tracking`} />
      )}
      {shipments.map((shipment) => {
        const tiles = boxTiles(shipment)
        return (
          <div key={shipment.id} className={s.shipment}>
            {many && <h4 className={s.shipmentHead}>{shipment.destinationFc ?? 'Shipment'} <span className={s.muted}>· {shipmentWords(shipment, day)}</span></h4>}
            {tiles.length > 0 && (
              <ul className={s.boxes} aria-label={`Boxes${shipment.destinationFc ? ` for ${shipment.destinationFc}` : ''}`}>
                {tiles.map((t) => (
                  <li key={t.id} className={s.box}>
                    <span className={s.boxTop}><b>{t.name}</b><Pill tone={t.tracked ? 'success' : 'warning'}>{t.tracked ? 'Tracking' : 'No tracking'}</Pill></span>
                    <StageBar
                      variant="meter"
                      size="sm"
                      label={`${t.name} weight`}
                      max={23}
                      segments={[{ id: 'kg', label: 'kg', value: Math.min(t.kg ?? 0, 23), tone: t.kgTone === 'good' ? 'cat-1' : t.kgTone }]}
                      words={t.kg === null ? t.kgWords : <><b>{t.kgWords.split(' ')[0]}</b> {t.kgWords.split(' ').slice(1).join(' ')}</>}
                      wordsText={t.kgWords}
                    />
                    <span className={s.boxLine} data-tone={t.tooLong ? 'bad' : undefined}>{t.line}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className={s.actions}>
              <Button size="sm" onClick={() => onLabels(shipment)} heldReason={labelsBusy ? 'Opening the labels…' : null}><Printer size={13} aria-hidden /> Print box labels</Button>
              {/* Board F09: tracking is typed in the ship step, box by box (one ask, one key). */}
              {!shipment.shippedAt && tiles.some((x) => !x.tracked) && (
                <Button size="sm" heldReason={heldReason} onClick={() => onShip(shipment)}><Plus size={13} aria-hidden /> Add tracking</Button>
              )}
              {!shipment.shippedAt && (
                <Button size="sm" variant="primary" heldReason={heldReason} onClick={() => onShip(shipment)}>
                  <Truck size={13} aria-hidden /> {plan.amazonAhead?.shipmentId === shipment.id ? 'Confirm shipped' : many ? `Mark ${shipment.destinationFc ?? 'it'} shipped` : FBA_SEND_COPY.markShipped}
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

/* ── receiving ────────────────────────────────────────────────────────────────────────────────── */

export function PlanNowReceiving({ plan, now, titles }: { plan: FbaPlanView; now: number; titles: Record<string, string> }) {
  const r = plan.receiving!
  const sum = receivedSummary(plan)
  const rows = receivedRows(plan)
  const card = boardCard(plan, { now, timeZone: TIME_ZONE })
  const step = card.rail.find((x) => x.current)
  const narrow = useNarrow()
  const checkedIn = checkedInAt(plan)
  const gone = cancelledShipmentWords(plan)
  const right = [step?.since ? `Receiving for ${step.since}` : step?.late ?? null, checkedIn ? `checked in ${shortDay(Date.parse(checkedIn), now, TIME_ZONE)}` : null].filter(Boolean).join(' · ')
  return (
    <section className={s.now} aria-label={nowTitle(plan)}>
      <NowHead plan={plan} right={plan.status === 'CLOSED' ? undefined : right || undefined} />
      <StageBar
        variant="meter"
        label="Received vs sent"
        max={Math.max(r.sent, r.received)}
        segments={[{ id: 'received', label: 'received', value: Math.min(r.received, r.sent), tone: 'good' }]}
        words={sum ? <><b>{sum.bold}</b>{sum.after}</> : undefined}
        wordsText={sum ? `${sum.bold}${sum.after}` : 'Received vs sent'}
      />
      {gone && <Banner tone="info" title="A shipment was cancelled at Amazon">{gone}</Banner>}
      {narrow ? (
        // Board F09 phone: one compact row per SKU (name, bar, "58 of 72 · − 14"), not five stacked label lines.
        <ul className={s.phoneRows} aria-label="Received vs sent per SKU">
          {rows.map((row) => (
            <li key={row.id} className={s.phoneRow}>
              <span className={s.phoneName} title={titles[row.id] ?? row.sku}>{titles[row.id] ?? row.sku}</span>
              <StageBar
                variant="meter"
                size="sm"
                label={`${row.sku} received of sent`}
                max={Math.max(row.sent, row.received, 1)}
                segments={[
                  { id: 'in', label: 'received', value: Math.min(row.received, row.sent), tone: row.tone === 'short' ? 'cat-1' : 'good' },
                  { id: 'over', label: 'over', value: Math.max(0, row.received - row.sent), tone: 'warn' },
                ]}
                words={<>{row.received} of {row.sent} · <span className={s.diff} data-tone={row.tone}>{row.diff}</span></>}
                wordsText={`${row.received} of ${row.sent} · ${row.diff}`}
              />
            </li>
          ))}
        </ul>
      ) : (
      <SummaryTable
        label="Received vs sent per SKU"
        columns={['SKU', 'Sent', 'Received', 'Difference', 'Received of sent']}
        align={[undefined, 'right', 'right', 'right', 'left']}
        widths={['30%', '10%', '12%', '12%', undefined]}
        stackOnPhone
        rows={rows.map((row) => ({
          id: row.id,
          cells: [
            <IdentityCell key="p" noImage title={titles[row.id] ?? <span className="nds-cell-sku">{row.sku}</span>} sub={titles[row.id] ? <span className="nds-cell-sku">{row.sku}</span> : undefined} />,
            row.sent,
            row.received,
            <span key="d" className={s.diff} data-tone={row.tone}>{row.diff}</span>,
            <StageBar
              key="b"
              variant="meter"
              size="sm"
              label={`${row.sku} received of sent`}
              max={Math.max(row.sent, row.received, 1)}
              segments={[
                { id: 'in', label: 'received', value: Math.min(row.received, row.sent), tone: row.tone === 'short' ? 'cat-1' : 'good' },
                { id: 'over', label: 'over', value: Math.max(0, row.received - row.sent), tone: 'warn' },
              ]}
              wordsText={`${row.received} of ${row.sent}`}
            />,
          ],
        }))}
      />
      )}
      <p className={s.note}><Info size={13} aria-hidden /> {RECEIVING_NOTE}</p>
      {showReconcile(plan) && (
        <div className={s.actions}>
          <Button size="sm" asChild>
            <a href={RECONCILE_HREF} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden /> Open Amazon&apos;s Reconcile</a>
          </Button>
        </div>
      )}
    </section>
  )
}

/* ── way: SHIPPED, nothing at Amazon yet ──────────────────────────────────────────────────────── */

/** On the way: when it left, how, and that Amazon has not counted it — never "short" or a check-in date (audit V MUST). */
export function PlanNowWay({ plan, now }: { plan: FbaPlanView; now: number }) {
  const day = (iso: string) => shortDay(Date.parse(iso), now, TIME_ZONE)
  return (
    <section className={s.now} aria-label={nowTitle(plan)}>
      <NowHead plan={plan} />
      <p className={s.wayLine}><Truck size={14} aria-hidden /><span>{wayWords(plan, day)}</span></p>
    </section>
  )
}

/** Board F09 Amazon-ahead: the time, and what it means for our stock ("…since 13 Dec 10:20, but nobody marked it shipped
 *  here. Stock still counts as held at IT-MAIN."). */
export function aheadWords(plan: FbaPlanView): string | null {
  const a = plan.amazonAhead
  if (!a) return null
  const s = plan.shipments.find((x) => x.id === a.shipmentId)
  const where = s?.destinationFc || a.shipmentConfirmationId
  const word = (a.amazonStatus ?? 'shipped').toLowerCase().replace(/_+/g, ' ')
  const from = plan.from?.code || plan.from?.name || 'the warehouse'
  return `Amazon shows ${where} ${word === 'in transit' ? 'in transit' : `as ${word}`} since ${whenWords(a.since, { timeZone: TIME_ZONE })}, but nobody marked it shipped here. Stock still counts as held at ${from}.`
}
