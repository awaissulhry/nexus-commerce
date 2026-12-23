import type { BusinessDate } from '../../core/time'
import { ORDERING_LIMITS } from './rules'

/**
 * "Change it and send again": what a new draft takes from an order the factory refused (or its customer withdrew), and the words of a no.
 * Pure.
 */

export const AGAIN_WORDS = Object.freeze({
  /** Only an order that ended before it was confirmed: a confirmed one is ordered again another way. */
  NOT_CLOSED: Object.freeze({ it: 'Questo ordine non è stato rifiutato: potete cambiarlo o riordinarlo dalla sua pagina.', en: 'This order was not refused. Change it or order it again on its own page.' }),
  DRAFTS_FULL: Object.freeze({ it: `Avete già ${ORDERING_LIMITS.drafts} bozze: inviatene o eliminatene una prima.`, en: `You keep ${ORDERING_LIMITS.drafts} drafts already. Send or delete one first.` }),
})

export interface AgainHeader {
  readonly subject: string | null
  readonly customerRef: string | null
  readonly note: string | null
  /** `YYYY-MM-DD`. */
  readonly requestedDate: string | null
}

/** The new draft's header: the same words; a wanted day only while it is not past; the address only while it is in use (else the usual one). */
export function againHeaderOf(from: AgainHeader, addressId: string | null, today: BusinessDate) {
  return {
    subject: from.subject,
    customerRef: from.customerRef,
    note: from.note,
    ...(from.requestedDate !== null && from.requestedDate >= today ? { requestedDate: from.requestedDate } : {}),
    ...(addressId !== null ? { shipToAddressId: addressId } : {}),
  }
}
