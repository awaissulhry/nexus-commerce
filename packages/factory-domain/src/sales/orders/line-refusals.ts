/**
 * The order's own rules that the database holds for every write of an order line (factory-db: factory_sales_order_line_guard, the guard of a
 * line's route), read back from the database's words, pure. The commands check them first; when a write reaches the rule without that check
 * (an order that left while the page was open), the API answers 409 in these words instead of a 500 (apps/factory-api core/errors).
 */
export interface LineRefusal {
  readonly path: string
  readonly words: { readonly en: string; readonly it: string }
}

const FIXED = /^sales: sales order \S+ is ([A-Z_]+); its lines change only while/
const ROUTE = /^sales: the route of an order line is fixed once/

/** The words of an order line's refusal; null: the message is another one. */
export function databaseLineRefusal(message: string): LineRefusal | null {
  const state = FIXED.exec(message)?.[1]
  if (state === 'PARTLY_SHIPPED') return { path: 'refusal/ORDER_LINES_FIXED', words: { en: 'A part of this order left already: its lines do not change any more.', it: 'Una parte di questo ordine è già partita: le sue righe non cambiano più.' } }
  if (state) return { path: 'refusal/ORDER_LINES_FIXED', words: { en: 'This order is finished: its lines do not change any more.', it: 'Questo ordine è chiuso: le sue righe non cambiano più.' } }
  if (ROUTE.test(message)) return { path: 'refusal/ROUTE_FIXED', words: { en: 'The papers of this order are printed: its route stays as it is.', it: 'I fogli di questo ordine sono stampati: il suo percorso resta com’è.' } }
  return null
}
