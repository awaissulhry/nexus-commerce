import type { BothWords, StandsOn } from '../../core/take-back'
import type { SalesOrderStatus } from './orders'

/**
 * TAKING THE END BACK: a cancel, a close and a no to an order the customer sent. Each brings back what stood before it and nothing else:
 *
 *   a cancel   the step the order had; its unpaid deposit ask and payment steps are the same ones, open again. It stops at work the cancel
 *              took off the floor (those pieces are not made any more) and at a deposit that was given back.
 *   a close    the step the order had. An order that is shipped, invoiced and paid closes by itself: there is nothing to take back.
 *   a no       the order waits for our answer again, as the customer sent it.
 *
 * The read of the record and the command ask the same functions, so the button and the refusal never disagree. Pure.
 */
export const TAKE_BACK_CANCEL = 'TAKE_BACK_CANCEL'
export const TAKE_BACK_CLOSE = 'TAKE_BACK_CLOSE'
export const TAKE_BACK_REFUSE = 'TAKE_BACK_REFUSE'
export const CANCEL_BACK_ACTION = 'orders.cancelBack'
export const CLOSE_BACK_ACTION = 'orders.closeBack'
export const REFUSE_BACK_ACTION = 'portalOrdering.refuseBack'

/** The steps an order is cancelled from, so the steps a cancel goes back to. */
export const CANCELLED_FROM: readonly SalesOrderStatus[] = Object.freeze(['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY'])
export const CLOSED_FROM: readonly SalesOrderStatus[] = Object.freeze(['SHIPPED', 'DELIVERED'])

export interface CancelBackFacts {
  readonly status: SalesOrderStatus
  /** The step before the cancel, as its history row says; null: not known. */
  readonly from: SalesOrderStatus | null
  /** Work orders the cancel changed: their pieces of this order are gone. */
  readonly workOrders: readonly { readonly id: string; readonly number: string }[]
  /** Credit notes made of its deposits since. */
  readonly givenBack: readonly { readonly id: string; readonly number: string | null }[]
}

export function cancelBackHeld(facts: Pick<CancelBackFacts, 'status' | 'from'>): BothWords | null {
  if (facts.status !== 'CANCELLED') return { en: 'This order is not cancelled: there is nothing to take back.', it: 'Questo ordine non è annullato: non c’è niente da riprendere.' }
  if (facts.from === null || !CANCELLED_FROM.includes(facts.from)) return { en: 'The step before the cancel is not known: make the order again.', it: 'Il passo prima dell’annullamento non è noto: rifate l’ordine.' }
  return null
}

/** What stands on the cancel, the one that stops it first at the top. */
export const cancelBackStops = (facts: CancelBackFacts): StandsOn[] => [
  ...facts.workOrders.map(
    (row): StandsOn => ({
      type: 'WorkOrder',
      id: row.id,
      label: row.number,
      words: { en: `The cancel took the pieces off work order ${row.number}`, it: `L’annullamento ha tolto i pezzi dall’ordine di lavoro ${row.number}` },
      first: { en: 'make the order again with “Order again”', it: 'rifate l’ordine con “Ordina di nuovo”' },
    }),
  ),
  ...facts.givenBack.map(
    (row): StandsOn => ({
      type: 'Invoice',
      id: row.id,
      label: row.number ?? '',
      words: row.number ? { en: `Credit note ${row.number} gave the deposit back`, it: `La nota di credito ${row.number} ha restituito l’acconto` } : { en: 'A draft credit note gives the deposit back', it: 'Una bozza di nota di credito restituisce l’acconto' },
      first: row.number ? { en: 'make the order again with “Order again”', it: 'rifate l’ordine con “Ordina di nuovo”' } : { en: 'delete the draft first', it: 'prima eliminate la bozza' },
    }),
  ),
]

export function closeBackHeld(facts: { readonly status: SalesOrderStatus; readonly from: SalesOrderStatus | null; readonly settled: boolean }): BothWords | null {
  if (facts.status !== 'CLOSED') return { en: 'This order is not closed: there is nothing to take back.', it: 'Questo ordine non è chiuso: non c’è niente da riaprire.' }
  if (facts.settled) return { en: 'All of it is shipped, invoiced and paid: it would close again by itself.', it: 'È tutto spedito, fatturato e pagato: si chiuderebbe di nuovo da solo.' }
  if (facts.from === null || !CLOSED_FROM.includes(facts.from)) return { en: 'The step before the close is not known.', it: 'Il passo prima della chiusura non è noto.' }
  return null
}

export const refuseBackHeld = (status: string): BothWords | null =>
  status === 'REFUSED' ? null : { en: 'This order is not refused: there is nothing to take back.', it: 'Questo ordine non è rifiutato: non c’è niente da riprendere.' }
