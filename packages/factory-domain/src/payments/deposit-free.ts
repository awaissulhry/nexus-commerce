import type { MinorUnits } from '../core/money'
import type { DepositMoneyPlace, GoodsInvoiced } from '../invoicing/deposit'

/**
 * Money on a deposit that no invoice of its order takes any more (more was paid than the goods cost in the end: a lower price, pieces that were
 * never made, a credit note), pure. It would lie there for ever: the deposit is paid, its goods are invoiced and paid. A person frees it with one
 * press: it comes off the deposit and has no place, so it can be given back or put on another bill.
 *
 * Only what no invoice takes. While goods are still to be invoiced, or one of their invoices is open, that comes first: else the customer would be
 * asked again for a deposit they paid.
 */
export const FREE_STOPS = ['NOT_OPEN', 'DRAFT', 'REFUSED', 'GOODS_LEFT', 'PLACE_FIRST', 'OWN_INVOICE', 'NOTHING'] as const
export type FreeStop = (typeof FREE_STOPS)[number]

/** The words of the office for each stop; `ASKED_BEFORE_SHIPPING`: found only after the money is off (payments/deposit-asked). */
export const FREE_STOP_WORDS: Readonly<Record<FreeStop | 'ASKED_BEFORE_SHIPPING', { readonly en: string; readonly it: string }>> = Object.freeze({
  NOT_OPEN: { en: 'This deposit is not open any more: no money lies on it.', it: 'Questo acconto non è più aperto: sopra non c’è denaro.' },
  DRAFT: { en: 'Its deposit invoice is a draft: issue it or delete it first.', it: 'La sua fattura d’acconto è una bozza: emettila o eliminala prima.' },
  REFUSED: { en: 'The tax office refused an invoice of these goods: once it is right it takes this money.', it: 'Il fisco ha rifiutato una fattura di questa merce: quando sarà giusta prenderà questo denaro.' },
  GOODS_LEFT: { en: 'Not all goods of this order are invoiced yet: the next invoice may take this money.', it: 'Non tutta la merce di questo ordine è fatturata: la prossima fattura può prendere questo denaro.' },
  PLACE_FIRST: { en: 'An invoice of these goods is still open: put this money on it first.', it: 'Una fattura di questa merce è ancora aperta: metti prima il denaro lì.' },
  OWN_INVOICE: { en: 'This money still needs its deposit invoice: that comes first.', it: 'A questo denaro manca ancora la fattura d’acconto: prima quella.' },
  NOTHING: { en: 'No money is free on this deposit: an invoice has it already.', it: 'Su questo acconto non c’è denaro libero: è già su una fattura.' },
  ASKED_BEFORE_SHIPPING: { en: 'This was asked before shipping and goods are still here: it is free once they have left.', it: 'Era chiesto prima della spedizione e c’è ancora merce qui: sarà libero quando sarà partita.' },
})

export interface FreeFacts {
  readonly status: string
  readonly fiscalDocument: 'TD02' | 'NONE'
  readonly hasOrder: boolean
  /** A draft of the deposit's own invoice stands. */
  readonly drafted: boolean
  /** What lies on it now, oldest first (rows not taken back). */
  readonly lies: readonly { readonly id: string; readonly paymentId: string; readonly amount: MinorUnits }[]
  /** Of one with an invoice of its own: where its money goes (invoicing/deposit). */
  readonly places: readonly Pick<DepositMoneyPlace, 'allocationId' | 'amount' | 'goes'>[]
  /** How far the goods are invoiced, without the invoices a person took this money off again; null: none of them is. */
  readonly goods: GoodsInvoiced | null
}

export interface FreeStep {
  readonly allocationId: string
  readonly paymentId: string
  readonly holds: MinorUnits
  readonly free: MinorUnits
}

export function depositFreePlan(facts: FreeFacts): { readonly steps: readonly FreeStep[]; readonly amount: MinorUnits; readonly stop: FreeStop | null } {
  const no = (stop: FreeStop) => ({ steps: [], amount: 0, stop })
  if (!facts.hasOrder || (facts.status !== 'OPEN' && facts.status !== 'PAID')) return no('NOT_OPEN')
  if (facts.drafted) return no('DRAFT')
  if (facts.lies.length === 0) return no('NOTHING')
  if (facts.goods === null || facts.goods.stillToInvoice > 0) return no('GOODS_LEFT')
  if (facts.goods.refused === true) return no('REFUSED')
  if (facts.fiscalDocument === 'TD02') {
    if (facts.places.length === 0) return no('NOTHING')
    if (facts.places.some((place) => place.goes === 'OWN_INVOICE')) return no('OWN_INVOICE')
    if (facts.places.some((place) => place.goes !== 'BY_HAND')) return no('PLACE_FIRST')
    const steps = facts.lies.flatMap((row) => {
      const free = facts.places.reduce((sum, place) => sum + (place.allocationId === row.id ? place.amount : 0), 0)
      return free > 0 ? [{ allocationId: row.id, paymentId: row.paymentId, holds: row.amount, free }] : []
    })
    return { steps, amount: steps.reduce((sum, step) => sum + step.free, 0), stop: null }
  }
  // Without an invoice of its own the open invoices of the goods take it first.
  if (facts.goods.open.some((open) => open > 0)) return no('PLACE_FIRST')
  const steps = facts.lies.map((row) => ({ allocationId: row.id, paymentId: row.paymentId, holds: row.amount, free: row.amount }))
  return { steps, amount: steps.reduce((sum, step) => sum + step.free, 0), stop: null }
}
