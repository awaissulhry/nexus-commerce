import type { SenderFace } from './acts'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, N11 / N31): what the customer may NOT change on an order's files, pure — ONE rule
 * for the lists (canChange, canPutBack) and the routes (./acts.ts), so a button never shows what the route refuses:
 *
 *   CLOSED          an order closed or cancelled: its files no longer change from the portal (as "Add a file…", portal-orders/
 *                   order-files-write.ts); put back too
 *   ENDED_REQUEST   a Draft / Sent order withdrawn or not accepted: its files no longer change, from either door
 *   REQUEST_SHEET   a measurement sheet of a Draft / Sent order (body data; its people name THAT file, PortalOrderRequestPerson
 *                   .measurementFileId): neither door renames, replaces, removes or puts it back here — the draft's own remove
 *                   deletes it, with its people back to "later" (portal-ordering/draft-files.ts removeDraftFile)
 *   ENDED_ASK       s2-lines-tabs: a new line asked for after Confirm, refused or withdrawn and not asked again: its files no longer
 *                   change from the portal (the factory still may)
 *   FACTORY_REMOVED a file the factory removed is put back by the factory only (the factory puts back both sides' removes)
 *
 * And what the Draft / Sent order's read offers of its removed files (`removedFiles`): putBackOffered.
 */
export const FILE_ACT_REFUSALS = Object.freeze({
  CLOSED: { en: 'This order is closed or cancelled: its files no longer change.', it: 'Questo ordine è chiuso o annullato: i suoi file non cambiano più.' },
  ENDED_REQUEST: { en: 'This order was withdrawn or not accepted: its files no longer change.', it: 'Questo ordine è stato ritirato o non accettato: i suoi file non cambiano più.' },
  REQUEST_SHEET: {
    en: "A measurement sheet goes with the people it measures: it is changed on the order's lines, not here.",
    it: "Un foglio misure va con le persone che misura: si cambia nelle righe dell'ordine, non qui.",
  },
  ENDED_ASK: { en: 'This new line was withdrawn or not accepted: its files no longer change. Ask for it again to change them.', it: 'Questa nuova riga è stata ritirata o non accettata: i suoi file non cambiano più. Chiedetela di nuovo per cambiarli.' },
  FACTORY_REMOVED: { en: 'The factory removed this file: ask the factory.', it: 'La fabbrica ha rimosso questo file: chiedete alla fabbrica.' },
} as const)

export type FileActRefusal = keyof typeof FILE_ACT_REFUSALS

const CLOSED: ReadonlySet<string> = new Set(['CLOSED', 'CANCELLED'])
const REQUEST_RECORDS: ReadonlySet<string> = new Set(['PortalOrderRequest', 'PortalOrderRequestLine'])

/** A Draft / Sent order that goes nowhere any more: not accepted, or withdrawn. */
const ENDED_REQUEST: ReadonlySet<string> = new Set(['REFUSED', 'WITHDRAWN'])
export const isEndedRequest = (status: string | null): boolean => status !== null && ENDED_REQUEST.has(status)

/** A file of a Draft / Sent order (its own or a line's). */
export const isRequestFile = (file: { readonly recordType: string }): boolean => REQUEST_RECORDS.has(file.recordType)

/** The order takes no more changes of its files from the portal (null: a request not confirmed yet). */
export const isClosedOrder = (status: string | null): boolean => status !== null && CLOSED.has(status)

/** A measurement sheet of a Draft / Sent order, or of one of its lines. */
export const isRequestSheet = (file: { readonly recordType: string; readonly category?: string | null | undefined }): boolean => file.category === 'MEASUREMENTS' && isRequestFile(file)

/** Why the customer may not change (or put back) its own file now; null when it may. */
export function portalChangeRefusal(file: { readonly recordType: string; readonly category?: string | null | undefined }, orderStatus: string | null, requestStatus: string | null = null): FileActRefusal | null {
  if (isClosedOrder(orderStatus)) return 'CLOSED'
  if (isRequestFile(file) && isEndedRequest(requestStatus)) return 'ENDED_REQUEST'
  return isRequestSheet(file) ? 'REQUEST_SHEET' : null
}

/** Why the customer may not put a removed file back; null when it may: only what its own side removed. */
export const portalPutBackRefusal = (removedBy: Pick<SenderFace, 'side'> | undefined): FileActRefusal | null => (removedBy?.side === 'CUSTOMER' ? null : 'FACTORY_REMOVED')

/**
 * Whether "Put back" is offered on a removed file of a Draft / Sent order (its read's `removedFiles`): the reader may (its Remove right),
 * the request has not ended and the order it became is not closed (both doors), and, for the customer, its own side removed it.
 */
export const putBackOffered = (args: { readonly door: 'portal' | 'office'; readonly mayRemove: boolean; readonly requestStatus: string; readonly orderStatus: string | null; readonly removedBy: Pick<SenderFace, 'side'> | undefined }): boolean =>
  args.mayRemove && !isEndedRequest(args.requestStatus) && !isClosedOrder(args.orderStatus) && (args.door === 'office' || portalPutBackRefusal(args.removedBy) === null)
