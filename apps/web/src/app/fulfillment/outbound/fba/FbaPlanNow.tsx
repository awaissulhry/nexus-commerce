'use client'

/**
 * Outbound › FBA — the plan window's "Now" part for a pick (boards F09FbaPlanWindow, F53): the placement options, and the
 * Amazon-ahead words. Labels, Ship & track and Receiving live in `send/` (FW-33 … FW-35).
 * The words and every rule live in `fbaPlanNowModel.ts` (pure, tested); writes stay in FbaPlanModal (one ask, one key).
 */
import { createContext, useContext, type ReactNode } from 'react'
import { Clock, Info } from 'lucide-react'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Countdown } from '@/design-system/components'
import { Pill, RadioCard } from '@/design-system/primitives'

import { whenWords } from '../../_lib/whenWords'
import { nowTitle, optionCards, optionsMax, pickNote, type OptionCard } from './fbaPlanNowModel'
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
