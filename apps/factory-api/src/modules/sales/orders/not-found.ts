import { NotFoundError } from '@nexus/factory-domain/core/errors'

/** The sentences that have their Italian; the others still say English alone, everywhere. */
const ITALIAN: Readonly<Record<string, string>> = { 'Order request': 'La richiesta d’ordine non si trova.' }

/** One answer for every record of this folder that is not found, whatever the reason: the same words, in the same languages. */
export const notFound = (what: string): NotFoundError => new NotFoundError(`${what} not found.`, ITALIAN[what])
