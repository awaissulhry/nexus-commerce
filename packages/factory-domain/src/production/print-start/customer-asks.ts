import type { OrderRequestKind, Words } from '../../sales/change-requests/rules'

/**
 * What a customer asked of an order and nobody settled yet, at the moment its work would start: printed now, the old sizes are cut, or an order
 * the customer cancels is made. So the print waits for the answer; whoever goes on all the same says why.
 */
export interface OpenAsk {
  readonly kind: OrderRequestKind
  /** The sizes and the lines it names; both 0: the order as a whole. */
  readonly sizes: number
  readonly lines: number
  /** We made another offer and the customer has not settled it yet. */
  readonly countered: boolean
}

/** Not these: they change nothing of what is made (the date, the parcels, a paused order that goes on). */
const NOTHING_MADE_CHANGES: ReadonlySet<OrderRequestKind> = new Set<OrderRequestKind>(['RUSH', 'RESUME', 'SPLIT_SHIPMENT'])

/** The wish changes what is made, or whether it is made at all. A change of the delivery alone (no line, no size) does not. */
export const askStopsPrint = (ask: Pick<OpenAsk, 'kind' | 'sizes' | 'lines'>): boolean => !NOTHING_MADE_CHANGES.has(ask.kind) && (ask.kind !== 'CHANGE' || ask.sizes > 0 || ask.lines > 0)

const many = (count: number, one: string, other: string): string => `${count} ${count === 1 ? one : other}`

function wish({ kind, sizes, lines }: OpenAsk): Words {
  switch (kind) {
    case 'CANCEL':
      return lines > 0
        ? { en: `The customer asks to cancel ${many(lines, 'line', 'lines')}.`, it: `Il cliente chiede di annullare ${many(lines, 'riga', 'righe')}.` }
        : { en: 'The customer asks to cancel the order.', it: 'Il cliente chiede di annullare l’ordine.' }
    case 'DESIGN':
      return { en: 'The customer asks for another design.', it: 'Il cliente chiede un altro disegno.' }
    case 'HOLD':
      return { en: 'The customer asks to pause the order.', it: 'Il cliente chiede di mettere in pausa l’ordine.' }
    case 'SAMPLE_ROUND':
      return { en: 'The customer asks for another sample first.', it: 'Il cliente chiede prima un altro campione.' }
    default:
      return sizes > 0
        ? { en: `The customer asks to change ${many(sizes, 'size', 'sizes')}.`, it: `Il cliente chiede di cambiare ${many(sizes, 'taglia', 'taglie')}.` }
        : { en: `The customer asks to change ${many(lines, 'line', 'lines')}.`, it: `Il cliente chiede di cambiare ${many(lines, 'riga', 'righe')}.` }
  }
}

/** "The customer asks to change 2 sizes. Answer it first." */
export function askWords(ask: OpenAsk): Words {
  const said = wish(ask)
  return ask.countered
    ? { en: `${said.en} We made another offer, and it is not settled yet.`, it: `${said.it} Abbiamo fatto un’altra proposta, non ancora decisa.` }
    : { en: `${said.en} Answer it first.`, it: `${said.it} Prima rispondi.` }
}
