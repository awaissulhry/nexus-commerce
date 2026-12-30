import { said } from '../core/errors'
import type { CheckResult } from '../core/overrides'
import type { BusinessDate } from '../core/time'

/**
 * owr-ov-dundo — "Undo shipped…" (BLOCKS D44) and "Undo delivered / returned…" (BLOCKS D47) on the override kit (the Owner
 * 2026-12-04: "in manufacturing, everything should be able to be overridden"; the lead's answers of 2026-12-04). Pure rules: what
 * stops an undo in words (a hard stop), and the warning a person with the right passes with a reason. The database holds the
 * same moves (…_owr_ov_dundo_guards: SHIP_UNDO, DELIVERY_UNDO; an invoice line on the DDT, ELSEWHERE, a received return).
 *
 *   undo shipped     SHIPPED back to PACKED, on the day it left or later: made in Nexus, no invoice (draft or issued) from its DDT or
 *                    of the goods that travel with it, no parcel the carrier scanned, not on a day's sheet a person closed with the driver, not arrived at our
 *                    warehouse, not confirmed out by customs. The DDT stays live (the goods are PACKED with it); the stock and the
 *                    cost of sales come back at the same standard cost, on the day of the undo.
 *   undo delivered   DELIVERED or RETURNED back to SHIPPED: never once the warehouse received a carrier return (the garments
 *                    are back in stock), nor without the DDT a shipment on its way needs. The proof of delivery is cleared (its image stays on the shipment); the carrier's
 *                    tracking stays, with a manual line "undone".
 */

export const SHIP_UNDO = 'SHIP_UNDO'
export const DELIVERY_UNDO = 'DELIVERY_UNDO'

export interface ShipUndoFacts {
  readonly number: string
  readonly status: string
  readonly origin: string
  /** An invoice line (draft or issued) names a DDT of the shipment. */
  readonly invoiced: boolean
  /** It travels with its invoice, no DDT: an invoice (draft or issued) bills its garments. */
  readonly travelsWithInvoice?: boolean
  /** The parcels the carrier has already (a scan beyond the label), by their place. */
  readonly scanned: readonly number[]
  /** It is on a day's sheet a person closed (handed over to the driver); one the app closed by itself at night proves nothing. */
  readonly handedOver: boolean
  /** The warehouse of ours it arrived at; null: none, or still on its way there. */
  readonly arrivedAt: string | null
  /** The customs office of exit confirmed that the goods left. */
  readonly exited: boolean
}

/** What stops "Undo shipped", as a code (a page says it in the person's language) and in words. */
export const SHIP_UNDO_STOPS = ['NOT_SHIPPED', 'ELSEWHERE', 'INVOICED', 'TRAVELS_WITH_INVOICE', 'SCANNED', 'SIGNED_SHEET', 'ARRIVED', 'EXITED'] as const
export type ShipUndoStopCode = (typeof SHIP_UNDO_STOPS)[number]
export interface ShipUndoStop {
  readonly code: ShipUndoStopCode
  readonly words: string
}

/** Why "Undo shipped" is refused (empty: it may be done, with a reason). */
export function shipUndoStops(facts: ShipUndoFacts): ShipUndoStop[] {
  const { number } = facts
  if (facts.status !== 'SHIPPED') return [{ code: 'NOT_SHIPPED', words: `Shipment ${number} is ${facts.status.toLowerCase()}: only a shipment marked shipped is taken back to packed.` }]
  const stops: ShipUndoStop[] = []
  if (facts.origin === 'ELSEWHERE') stops.push({ code: 'ELSEWHERE', words: `Shipment ${number} was made elsewhere: it is recorded as it left, never taken back.` })
  if (facts.invoiced) stops.push({ code: 'INVOICED', words: `An invoice names the DDT of shipment ${number}: discard the draft (or credit the invoice) first.` })
  if (facts.travelsWithInvoice) stops.push({ code: 'TRAVELS_WITH_INVOICE', words: `Shipment ${number} travels with its invoice, and the invoice stands: discard the draft first; once it is issued the goods come back as a return, with a credit note.` })
  if (facts.scanned.length > 0) stops.push({ code: 'SCANNED', words: `The carrier has parcel ${facts.scanned.join(', ')} of shipment ${number} already: the goods left; ask the carrier to bring them back.` })
  if (facts.handedOver) stops.push({ code: 'SIGNED_SHEET', words: `Shipment ${number} is on a day's sheet the driver signed: the goods left.` })
  if (facts.arrivedAt !== null) stops.push({ code: 'ARRIVED', words: `Shipment ${number} arrived at ${facts.arrivedAt}: the goods are there.` })
  if (facts.exited) stops.push({ code: 'EXITED', words: `Customs confirmed that shipment ${number} left the country: the goods left.` })
  return stops
}

/** The warning of "Undo shipped": passed by who holds shipping.ship.undo, with the reason. `leftOn`: the day it left, when that is not today. */
export function shipUndoCheck(number: string, leftOn: BusinessDate | null = null): CheckResult {
  return {
    code: SHIP_UNDO,
    words: `Take shipment ${number} back to packed: ${leftOn === null ? '' : `it left on ${leftOn}; `}its garments come back into finished goods and the cost of sales is reversed; the DDT stays live.`,
    said: {
      en: `Take shipment ${number} back to packed: ${leftOn === null ? '' : `it left on ${leftOn}; `}its garments come back into finished goods and the cost of sales is reversed; the DDT stays live.`,
      it: `La spedizione ${number} torna a «imballata»: ${leftOn === null ? '' : `è partita il ${leftOn.split('-').reverse().join('/')}; `}i suoi capi tornano tra i prodotti finiti e il costo del venduto si storna. Il DDT resta valido.`,
    },
    overridable: true,
  }
}

export interface DeliveryUndoFacts {
  readonly number: string
  readonly status: string
  /** The warehouse received the carrier's return (the garments are back in stock). */
  readonly returnReceived: boolean
  /** It travels with a DDT and has none that is not cancelled (a shipment on its way needs it: DPR 472/1996). */
  readonly ddtMissing: boolean
}

/** Why "Undo delivered / returned" is refused (empty: it may be done, with a reason). */
export function deliveryUndoStops(facts: DeliveryUndoFacts): string[] {
  if (facts.status !== 'DELIVERED' && facts.status !== 'RETURNED') return [said(`Shipment ${facts.number} is ${facts.status.toLowerCase()}: only a delivery or a return is undone.`, `Si annulla solo una consegna o un ritorno: la spedizione ${facts.number} non è a questo punto.`)]
  if (facts.returnReceived) return [said(`The garments of shipment ${facts.number} came back into stock: its return is not undone.`, `I capi della spedizione ${facts.number} sono tornati a magazzino: il suo ritorno non si annulla.`)]
  if (facts.ddtMissing) return [said(`Shipment ${facts.number} has no valid DDT, and none is issued once the transport is over: its ${facts.status === 'RETURNED' ? 'return' : 'delivery'} is not undone.`, `La spedizione ${facts.number} non ha un DDT valido, e dopo la fine del trasporto non se ne emette uno: questo non si annulla.`)]
  return []
}

/** The warning of "Undo delivered / returned": passed by who holds shipping.delivery.undo, with the reason. */
export function deliveryUndoCheck(number: string, status: string): CheckResult {
  return {
    code: DELIVERY_UNDO,
    words: `Take shipment ${number} back to shipped: it is no longer ${status === 'RETURNED' ? 'returned' : 'delivered'}${status === 'DELIVERED' ? ', and its proof of delivery is cleared' : ''}.`,
    said: {
      en: `Take shipment ${number} back to shipped: it is no longer ${status === 'RETURNED' ? 'returned' : 'delivered'}${status === 'DELIVERED' ? ', and its proof of delivery is cleared' : ''}.`,
      it: `La spedizione ${number} torna a «spedita»: non è più ${status === 'RETURNED' ? 'resa' : 'consegnata'}${status === 'DELIVERED' ? ' e la sua prova di consegna si cancella' : ''}.`,
    },
    overridable: true,
  }
}

/** The office line on each order's thread (the customer's notice is never recalled; the lead, 2026-12-04). */
export function undoLineOf(input: { readonly shipment: string; readonly what: 'SHIPPED' | 'DELIVERED' | 'RETURNED'; readonly reason: string }, locale: 'it' | 'en'): string {
  if (locale === 'it') {
    const what = input.what === 'SHIPPED' ? 'è tornata imballata (spedizione annullata)' : input.what === 'DELIVERED' ? 'è tornata spedita (consegna annullata)' : 'è tornata spedita (reso annullato)'
    return `${input.shipment} ${what}. Motivo: ${input.reason}`
  }
  const what = input.what === 'SHIPPED' ? 'was taken back to packed (shipped undone)' : input.what === 'DELIVERED' ? 'was taken back to shipped (delivery undone)' : 'was taken back to shipped (return undone)'
  return `${input.shipment} ${what}. Reason: ${input.reason}`
}
