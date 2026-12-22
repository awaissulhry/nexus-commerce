import type { BothWords, StandsOn } from '../../core/take-back'
import type { SalesOrderStatus } from './orders'

/**
 * TAKING A CONFIRM BACK: the order keeps its number, its lines, its files and its people and waits for our yes again; the customer reads
 * "Sent". Its unpaid deposit and payment steps are closed and made again with the next yes. It stops at whatever was built on the yes: work
 * on the floor, goods, money. The read of the order and the command ask this one function, so the button and the refusal never disagree.
 *
 * "Print and start" stands on it too, but it has a way back of its own: while no basket was started, taking the confirm back takes the print
 * back in the same press (`printGoesToo`), so it is named only once a basket was started. Pure.
 */
export const TAKE_BACK_CONFIRM = 'TAKE_BACK_CONFIRM'
export const CONFIRM_BACK_ACTION = 'orders.confirmBack'

export interface ConfirmBackFacts {
  readonly status: SalesOrderStatus
  /** The first print that stands; null: not printed (or taken back). */
  readonly print: { readonly id: string; readonly day: string } | null
  /** What the floor did on the print: why the print itself cannot go back; empty: it can. */
  readonly printStands: readonly StandsOn[]
  /** The work orders of its lines that were released with no print behind them. */
  readonly workOrders: readonly { readonly id: string; readonly number: string }[]
  /** Deposits and steps the customer paid something on. */
  readonly paid: readonly { readonly id: string; readonly label: string }[]
  /** Its invoices that are not cancelled, a draft too. */
  readonly invoices: readonly { readonly id: string; readonly number: string | null }[]
  /** Its shipments that are not cancelled. */
  readonly shipments: readonly { readonly id: string; readonly number: string }[]
}

/** The states a yes can be taken back from: confirmed, or printed with nothing started yet. */
const BACK_FROM: readonly SalesOrderStatus[] = ['CONFIRMED', 'IN_PRODUCTION']

/** Why it cannot go back whatever stands on it: its state; null: it may. */
export function confirmBackHeld(status: SalesOrderStatus): BothWords | null {
  if (BACK_FROM.includes(status)) return null
  if (status === 'PENDING_APPROVAL') return { en: 'This order waits for our yes: there is nothing to take back.', it: 'Questo ordine aspetta il nostro sì: non c’è niente da annullare.' }
  if (status === 'CANCELLED') return { en: 'This order is cancelled.', it: 'Questo ordine è annullato.' }
  return { en: 'This order is past the start of the work: cancel it, or change its lines.', it: 'Questo ordine è oltre l’inizio del lavoro: annullalo, o cambia le sue righe.' }
}

/** What stands on the confirm, the one to undo first at the top. */
export function confirmBackStops(facts: ConfirmBackFacts): StandsOn[] {
  return [
    ...facts.shipments.map((row): StandsOn => ({ type: 'Shipment', id: row.id, label: row.number, words: { en: `Shipment ${row.number} was made for it`, it: `La spedizione ${row.number} è stata fatta per questo ordine` } })),
    ...facts.invoices.map(
      (row): StandsOn => ({
        type: 'Invoice',
        id: row.id,
        label: row.number ?? '',
        words: row.number ? { en: `Invoice ${row.number} was issued`, it: `La fattura ${row.number} è stata emessa` } : { en: 'A draft invoice was made for it', it: 'È stata fatta una bozza di fattura' },
        first: row.number ? { en: 'credit it first', it: 'prima emettete la nota di credito' } : { en: 'delete the draft first', it: 'prima eliminate la bozza' },
      }),
    ),
    ...facts.paid.map((row): StandsOn => ({ type: 'DepositRequest', id: row.id, label: row.label, words: { en: 'The customer paid something on it', it: 'Il cliente ha già pagato qualcosa' }, first: { en: 'take the payment out first', it: 'prima togliete il pagamento' } })),
    ...facts.printStands,
    ...facts.workOrders.map((row): StandsOn => ({ type: 'WorkOrder', id: row.id, label: row.number, words: { en: `Work order ${row.number} is on the floor`, it: `L’ordine di lavoro ${row.number} è in reparto` }, first: { en: 'cancel it first', it: 'prima annullatelo' } })),
  ]
}

/** Whether taking the confirm back takes the print back with it. */
export const printGoesToo = (facts: Pick<ConfirmBackFacts, 'print' | 'printStands'>): boolean => facts.print !== null && facts.printStands.length === 0

/** The history's name of the office's second yes (an order whose confirm was taken back, or one no rule holds any more). */
export const CONFIRM_AGAIN_ACTION = 'orders.confirmAgain'
/** The office said yes again and the order waits for somebody else only now: a second person, the credit, the measures. */
export const CONFIRM_ASKED_ACTION = 'orders.confirmAsked'
export const TAKEN_BACK_WORDS: BothWords = Object.freeze({ en: 'Its confirm was taken back: the office confirms it again first.', it: 'La sua conferma è stata annullata: prima l’ufficio lo conferma di nuovo.' })
