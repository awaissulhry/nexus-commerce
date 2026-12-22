import type { StandsOn } from '../../core/take-back'

/**
 * TAKING THE START OF THE WORK BACK ("Print and start"): until the first scan. The work orders of the print are cancelled, its baskets void
 * (a card of it says "not valid" when somebody scans it), the teams give their baskets back, the order is Confirmed again and may be printed
 * anew, with the structure and the way it has THEN. Nothing is deleted: a new row says the print was taken back. It stops at what the floor
 * did: a basket started, moved or cut, material given out. The read and the command ask this one function. Pure.
 */
export const TAKE_BACK_PRINT = 'TAKE_BACK_PRINT'
export const PRINT_BACK_ACTION = 'production.printTakenBack'

export interface PrintBackFacts {
  /** Baskets of the print somebody worked on, by code: a scan, a move by hand, a leather cut for it. */
  readonly begunBaskets: readonly { readonly id: string; readonly code: string }[]
  /** Its work orders with a cut or something given out from the stock. */
  readonly begunWorkOrders: readonly { readonly id: string; readonly number: string }[]
  /** Its work orders that are on hold or already done: nobody cancels those (absent: none). */
  readonly stuck?: readonly { readonly id: string; readonly number: string; readonly onHold: boolean }[]
  /** Its work orders that make another order's pieces too. */
  readonly shared: readonly { readonly id: string; readonly number: string; readonly orders: readonly string[] }[]
}

/** The most baskets a refusal names. */
const NAMED = 3

export function printBackStops(facts: PrintBackFacts): StandsOn[] {
  return [
    ...facts.begunBaskets.slice(0, NAMED).map((row): StandsOn => ({ type: 'Bundle', id: row.id, label: row.code, words: { en: `Basket ${row.code} was started`, it: `Il cesto ${row.code} è stato iniziato` }, first: { en: 'the work goes on, cancel the order or change its lines', it: 'il lavoro continua, annullate l’ordine o cambiate le righe' } })),
    ...facts.begunWorkOrders.map((row): StandsOn => ({ type: 'WorkOrder', id: row.id, label: row.number, words: { en: `Material was given out for ${row.number}`, it: `È stato dato materiale per ${row.number}` }, first: { en: 'take the material back first', it: 'prima riprendete il materiale' } })),
    ...(facts.stuck ?? []).map((row): StandsOn => ({
      type: 'WorkOrder',
      id: row.id,
      label: row.number,
      words: row.onHold ? { en: `${row.number} is on hold`, it: `${row.number} è fermo` } : { en: `${row.number} is finished`, it: `${row.number} è finito` },
      first: row.onHold ? { en: 'let it go on first', it: 'prima fatelo ripartire' } : { en: 'its work is done: it stays', it: 'il lavoro è fatto: resta' },
    })),
    ...facts.shared.map((row): StandsOn => ({ type: 'WorkOrder', id: row.id, label: row.number, words: { en: `${row.number} also makes ${row.orders.join(', ')}`, it: `${row.number} fa anche ${row.orders.join(', ')}` }, first: { en: 'take this order’s lines off it', it: 'togliete da lì le righe di questo ordine' } })),
  ]
}
