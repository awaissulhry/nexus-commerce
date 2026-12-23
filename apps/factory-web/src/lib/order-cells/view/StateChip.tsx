'use client'

import { Pill } from '@nexus/ui/primitives'
import type { LifeNote, OrderLife } from '@nexus/factory-domain/sales/order-life'
import { lifeChipClassOf, lifeChipOf, lifeOfStatus, stateChipLookOf, type OrderStatusCode, type Phrase, type StateChipModel } from '../model'
import { useCellWords } from '../words'
import '../order-cells.css'

/**
 * What the chip draws:
 *   life     owb-b4 w4.1 — ONE of the nine life words (the domain's `orderLifeOf` answer, or the life a server's read sends) and its
 *            note: S1, S2 and S5 pass it once they have the facts (the shipments, the print, the warehouse leg).
 *   status   owb-b4 w4.1 — today's status code (the office's, the customer's, a portal request's), mapped through `orderLifeOf`; a
 *            partly shipped one says its pieces when given.
 *   chip     pg-w1 — today's model (the words the caller has, its tone and mark): the office's sheet and the portal's list and band
 *            draw it until S2 / S1 pass `life` or `status` (then this input goes, after a grep shows no caller).
 */
export type StateChipProps = (
  | { readonly life: OrderLife; readonly note?: LifeNote | null }
  | { readonly status: OrderStatusCode; readonly pieces?: { readonly shipped: number; readonly total: number } | null }
  | { readonly chip: StateChipModel }
) & {
  /**
   * owb-of-lm24 (S1's ask, shared-asks 19:17) — how big: `md` = the bigger chip of the portal Home's order cards (prototype portal.js
   * portalHome: the DS Pill's `md`, its mark 13 px); absent or `sm` = today's in-cell chip (the mark 11 px), unchanged.
   */
  readonly size?: 'sm' | 'md'
  /**
   * An order in the work, where the customer's board names its stage: the board's word stands here too, in the look of the work, and the tip
   * says both ("In production · Cutting"). A life with a tail of its own keeps it.
   */
  readonly stage?: string | null
}

/**
 * pg-w1 (18-lead-settles Z1, Z16 P4; 10-design § 1.5) — the status chip of an order: the DS Pill with its mark (11 px), the words and,
 * after a dot, a tail. ONE chip for one status on every page: the office's sheet, the customer's portal list and the order page's
 * band. owb-b4 w4.1: the nine life words (design word table "The states of an order, in every door") — icon + tone + word, outlined
 * before the work and when gone; the customer reads "At the factory’s warehouse" (the outside words). It draws its input only.
 * owr-s2-5 (R6 D2): Confirmed, Ready to ship, Shipped and Delivered in the design's emerald (`is-emerald`), never the DS success blue.
 */
export function StateChip(props: StateChipProps) {
  const words = useCellWords()
  const md = props.size === 'md'
  const pill = md ? 'md' : undefined
  const mark = md ? 13 : 11
  if ('chip' in props) {
    const { chip } = props
    const Icon = chip.mark
    // owr-s3-20 (additive; S2's yes): one of the five DS tones draws as it always did; the design's violet and purple (a state only a
    // shipment has) are no DS tone — the neutral Pill, and the tone as a class the sheet colours from the DS grid tone tokens.
    const look = stateChipLookOf(chip)
    return (
      <Pill tone={look.tone} size={pill} icon={<Icon size={mark} aria-hidden />} className={look.className}>
        {chip.words}
        {chip.tail ? ` · ${chip.tail}` : ''}
      </Pill>
    )
  }
  const model = lifeChipOf('life' in props ? { life: props.life, note: props.note ?? null } : lifeOfStatus(props.status, props.pieces))
  const say = (phrase: Phrase) => words.life(phrase.key, phrase.params)
  if (props.stage && !model.tail) {
    const work = lifeChipOf({ life: 'IN_PRODUCTION' })
    const Mark = work.mark
    return (
      <Pill tone={work.tone} size={pill} icon={<Mark size={mark} aria-hidden />} className={lifeChipClassOf(work)} data-life={model.life} title={`${say(model.word)} · ${props.stage}`}>
        {props.stage}
      </Pill>
    )
  }
  const Icon = model.mark
  return (
    <Pill tone={model.tone} size={pill} icon={<Icon size={mark} aria-hidden />} className={lifeChipClassOf(model)} data-life={model.life}>
      {say(model.word)}
      {model.tail ? ` · ${say(model.tail)}` : ''}
    </Pill>
  )
}
