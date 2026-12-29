import { said } from '@nexus/factory-domain/core/errors'
import type { FactoryClient } from '@nexus/factory-db'
import { ORDER_REQUEST_RECORD, type ApprovalLocale, type Words } from '@nexus/factory-domain/approvals-out/kinds'
import { ORDERS_MANAGE, ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandTx } from '../../core/command'
import { requestOwnFileRecords } from '../../modules/sales/orders/picture-set'
import { RECORD_WORDS } from '../portal/tasks/partner-label'
import { orderEndedWords, sameWords, words, type ApprovalRecord, type RecordAdapter } from './adapter'

/**
 * owr-s1-r5-1 (no-stops wave 3, S1 row 5; plan-S1 § "Row 5" r5-1; prototype rec.js:505-506 "Send the design for approval" on a Draft /
 * Sent order whose design is help or a change, rec.js:90 "The work goes on. Your approval makes it sure."): a Draft or Sent order is
 * its PortalOrderRequest, and its design (ARTWORK) is asked of its own customer before Confirm, as on the order it becomes:
 *
 *   read        the request's company, no site, its customer (the party asked: the request's own, never another) and its label —
 *               its number once Sent, "Draft order" before (the office's words, as its page's title); held once it was decided
 *               (confirmed into an order or a quote, refused, withdrawn): the design is then asked on the confirmed order
 *   files       the request's OWN records (the request and its lines: sales/orders/picture-set requestOwnFileRecords, the picture's ONE
 *               rule); the request's walls hold per file (office.ts: priced, measurement sheets)
 *   thread      the request's own (its customer's, the office's; platform/threads records.ts): the answer is kept there — owr-s1-r5-2:
 *               once confirmed into an order, the order's (carried at Confirm: the order reads the request's artwork as its own,
 *               modules/sales/orders/design-records.ts; the approval itself never moves)
 *   rights      seeing it orders.view, asking orders.manage (as on the order); the office designer asks on a request it is on
 *               (office.ts DESIGN_RECORDS, the ONE "on the order" rule)
 *
 * No money. The customer reads its own number ("#7", platform/portal/tasks/partner-label.ts), never the office's series.
 */

type Client = FactoryClient | CommandTx

/** The states a design is asked in: a Draft or Sent order. */
const OPEN_STATES: readonly string[] = ['DRAFT', 'SENT']

/** The office's label of a request: its number once Sent, else the words of a draft (the page's title, both languages). */
const labelOf = (number: string | null): Words => (number ? sameWords(number) : RECORD_WORDS.draftOrder)

async function requestOf(client: Client, id: string) {
  return client.portalOrderRequest.findUnique({ where: { id }, select: { companyId: true, partyId: true, number: true, status: true, salesOrderId: true /* owr-s1-r5-2 */ } })
}

export const ORDER_REQUEST_ADAPTER: RecordAdapter = Object.freeze<RecordAdapter>({
  recordType: ORDER_REQUEST_RECORD,
  kinds: ['ARTWORK'],
  view: ORDERS_VIEW,
  ask: ORDERS_MANAGE,
  async read(client, recordId): Promise<ApprovalRecord | null> {
    const row = await requestOf(client, recordId)
    if (!row) return null
    const label = labelOf(row.number)
    const held = OPEN_STATES.includes(row.status) ? null : said(`${label.en} was confirmed, refused or withdrawn: ask for the design approval on the confirmed order.`, 'Questo ordine è già stato confermato, rifiutato o ritirato: chiedi il sì alla grafica sull’ordine confermato.')
    // owr-s1-r5-2: confirmed into an order, the answer lands on the order's thread (where its design is talked about from then on).
    const thread = row.salesOrderId ? { type: 'SalesOrder', id: row.salesOrderId } : { type: ORDER_REQUEST_RECORD, id: recordId }
    return { companyId: row.companyId, siteId: null, partyId: row.partyId, label, held, thread }
  },
  fileRecords: (client, recordId) => requestOwnFileRecords(client, recordId),
  async content(client, request, locale: ApprovalLocale) {
    const row = await requestOf(client, request.recordId)
    // A draft (one taken back keeps its number) reads as a draft; a Sent or decided order by its number (the page reads the customer's own).
    const value = row ? (row.status === 'DRAFT' || !row.number ? RECORD_WORDS.draftOrder[locale] : row.number) : null
    return { facts: value ? [{ label: words(locale, 'Ordine', 'Order'), value }] : [], revisedOrder: null }
  },
  // owr-s3-asks (N14 item 6): refused or withdrawn, or its confirmed order ended: no answer any more.
  async answerHeld(client, request, locale) {
    const row = await requestOf(client, request.recordId)
    const order = row?.salesOrderId ? await client.salesOrder.findUnique({ where: { id: row.salesOrderId }, select: { status: true } }) : null
    return orderEndedWords(order?.status ?? (row?.status === 'ACCEPTED' ? null : row?.status), locale)
  },
})
