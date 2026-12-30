import { chatAddress } from '../../../lib/chat-panel/address'
import { attentionAddress, hasRecordPage, recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { DECIDED_HERE, type HandledList, type HandledView, type PanelRow, type QueueItem, type TodayItem } from './model'
import type { PanelRecordRow } from './panels'
import { catalogueOrderHref, INCOMING_PAGE } from './incoming/model' // B-TH-239
import { openAddress } from '../notifications/model'
import { quotesGroupDoor } from '../../sales/customers/record/before-order'

/**
 * Where Today's rows open (design 00 §2.3): the row's kind's own page when it has one (a privacy duty: Admin › Privacy &
 * notices), else its record at its own page when built, else its panels (lib/records/record-links.ts); a REVIEW row its
 * module decides itself (mail to sort) at that review. Addresses carry the company prefix (`/w/<code>`).
 */

export function queueItem(item: TodayItem, prefix: string, built: ReadonlySet<string> = OFFICE_PAGES): QueueItem {
  // W2a: an exception rule's alert (record type Alert) has no page of its own until Home › Alerts is built: its chip
  // opens the row here, whose review links the record the alert is about.
  if (item.kind === 'RULE_ALERT' && !hasRecordPage(item.record.type, built)) return { ...item, href: `${prefix}/home/today?open=${encodeURIComponent(item.key)}`, reviewHref: null }
  // ── B-TH-239 (O-HOME-TODAY.incoming-F03): a catalogue order to decide opens in Sales › Incoming's reading pane (before, it opened
  //    only its record panels: no page decided it). Its Accept / Refuse live there. ──
  if (item.kind === 'PORTAL_ORDER_REQUEST' && built.has(INCOMING_PAGE)) return { ...item, href: catalogueOrderHref(prefix, item.record.id), reviewHref: null }
  // ── end B-TH-239 ──
  // A paid deposit whose invoice waits: what is missing at the customer is typed there, the form open; the rest is said on the page Invoices.
  if (item.kind === 'INVOICE_TO_ISSUE' && item.words.sentence.key === 'INVOICE_TO_ISSUE.DEPOSIT.CUSTOMER_TAX') return { ...item, href: `${prefix}/sales/customers/${encodeURIComponent(item.record.id)}?tab=terms&new=identity`, reviewHref: null }
  if (item.kind === 'INVOICE_TO_ISSUE' && item.words.sentence.key === 'INVOICE_TO_ISSUE.DEPOSIT.CUSTOMER') return { ...item, href: `${prefix}/sales/customers/${encodeURIComponent(item.record.id)}?tab=terms`, reviewHref: null }
  if (item.kind === 'INVOICE_TO_ISSUE' && item.record.type === 'SalesOrder') return { ...item, href: `${prefix}/sales/orders/${encodeURIComponent(item.record.id)}?tab=money`, reviewHref: null }
  // A note that names me is read where it stands: the chat opens at that message, as the bell opens it.
  if (item.kind === 'MENTION') return { ...item, href: `${prefix}${openAddress({ anchor: item.anchor ?? null, record: item.record, companyId: item.companyId }, built)}`, reviewHref: null }
  // What a supplier answered to our order is read, and decided, on that tab of the order.
  if (item.kind === 'PO_PROPOSAL') {
    const href = `${prefix}${recordAddress({ type: item.record.type, id: item.record.id, label: item.record.label, companyId: item.companyId }, built)}?tab=answer`
    return { ...item, href, reviewHref: hasRecordPage(item.record.type, built) ? href : null }
  }
  // Several yeses of one customer whose orders wait: the customer's own list of them. One: its quote (below), where the order is made.
  if (item.kind === 'QUOTE_ORDER_WAITS' && item.record.type === 'Party') return { ...item, href: `${prefix}${quotesGroupDoor(recordAddress({ type: 'Party', id: item.record.id }, built), 'ORDER_WAITS')}`, reviewHref: null }
  // What one person said yes to alone: the list of it in the history; opening it answers this line.
  if (item.kind === 'SAID_ALONE') return { ...item, href: `${prefix}/admin/audit?view=alone`, reviewHref: null }
  // Who left and can still sign in: their row, with the button that closes it.
  if (item.kind === 'LEFT_SIGN_IN_OPEN') return { ...item, href: `${prefix}/people/employees?who=${encodeURIComponent(item.record.id)}`, reviewHref: null }
  // The report to INAIL is written down on its own tab of the accident, with its window open.
  // Nobody is written as hurt, or somebody without a name: the window that asks who it was.
  if (item.kind === 'INAIL_DEADLINE' && (item.state === 'NOBODY' || item.state === 'NOT_NAMED')) return { ...item, href: `${prefix}/plant/incidents/${encodeURIComponent(item.record.id)}?who=1`, reviewHref: null }
  if (item.kind === 'INAIL_DEADLINE') return { ...item, href: `${prefix}/plant/incidents/${encodeURIComponent(item.record.id)}?tab=authority&file=1`, reviewHref: null }
  if (item.kind === 'HURT_REPORT') return { ...item, href: `${prefix}/plant/incidents`, reviewHref: null }
  // A lot is released or refused where its tests and papers are; the lot's own page in the warehouse only shows it.
  if (item.kind === 'LOT_HOLD' && built.has('/compliance/tests/[id]')) return { ...item, href: `${prefix}/compliance/tests/${encodeURIComponent(item.record.id)}?tab=release`, reviewHref: null }
  // A scan the app refused: the window that says why, with the press that puts it away.
  if (item.kind === 'SCAN_REFUSAL') return { ...item, href: `${prefix}/production/labour?refused=${encodeURIComponent(item.record.id)}`, reviewHref: null }
  // What a product lacks for the law is added on its Compliance tab, not on its first page.
  if (item.kind === 'STYLE_COMPLIANCE' && item.record.type === 'Style') return { ...item, href: `${prefix}/products/styles/${encodeURIComponent(item.record.id)}?tab=compliance`, reviewHref: null }
  // A broken machine: who repairs has the next press on its row of the repairs; who only sorts the reports, on the report itself; and a call for
  // help, where the calls are answered.
  if (item.kind === 'MACHINE_BROKEN') {
    const sorts = item.words.why?.key.endsWith('.plant_requests_triage') === true
    const at = !sorts ? '/plant/requests' : item.record.type === 'HelpCall' ? '/production/calls' : `/plant/requests?open=${encodeURIComponent(item.record.id)}`
    return { ...item, href: `${prefix}${at}`, reviewHref: null }
  }
  // Who asked for a yes on an order's credit asks it again in the window that checks the credit: it is open on arrival.
  if (item.kind === 'YES_AGAIN' && item.state === 'CREDIT_OVERRIDE' && item.record.type === 'SalesOrder') return { ...item, href: `${prefix}/sales/orders/${encodeURIComponent(item.record.id)}?credit=again`, reviewHref: null }
  // An answer that waits for a second person opens the problem where the yes is one press.
  if (item.kind === 'NCR_DECISION' && built.has('/quality/ncr/decide')) {
    const href = `${prefix}/quality/ncr/decide?problem=${encodeURIComponent(item.record.id)}`
    return { ...item, href, reviewHref: item.decide === 'REVIEW' ? href : null }
  }
  // The designer's wall: what waits is answered on its card in the order's chat, so the row opens the order at its conversation.
  // A paper that checked pieces wait for: the window that adds it is open.
  // What a changed product asks of its certificate is answered there, in one press.
  if (item.words.sentence.key === 'PAPER_MISSING.CERTIFICATE_CHECK') return { ...item, href: `${prefix}/compliance/certificates/${encodeURIComponent(item.record.id)}?tab=renewals`, reviewHref: null }
  if (item.kind === 'PAPER_MISSING') return { ...item, href: item.words.sentence.key === 'PAPER_MISSING.CERTIFICATE' ? `${prefix}/compliance/certificates?new=1` : `${prefix}/compliance/declarations?add=${encodeURIComponent(item.record.id)}`, reviewHref: null }
  // The transport document of a return is made at its shipments; a work order of a repair is released and completed on its own page.
  if (item.words.sentence.key === 'RETURN_TURN.NOTE') return { ...item, href: `${prefix}/sales/returns/${encodeURIComponent(item.record.id)}?tab=shipments`, reviewHref: null }
  if (item.words.sentence.key === 'REPAIR_TURN.RELEASE' || item.words.sentence.key === 'REPAIR_TURN.COMPLETE') return { ...item, href: `${prefix}${recordAddress({ type: item.record.type, id: item.record.id, label: item.record.label }, built)}`, reviewHref: null }
  // Supplier invoices to look at: the list of all of them.
  // The products nobody spoke about yet: their list, where one press answers for many.
  if (item.kind === 'PRODUCT_PROTECTION') return { ...item, href: `${prefix}/products/styles?f=${encodeURIComponent(`ppe:${item.state.startsWith('SAID_NO') ? 'NO_CAN_PROTECT' : 'NOT_SAID'}${item.state.endsWith('OF_COMPANY') ? `;company:${item.record.id}` : ''}`)}`, reviewHref: null }
  if (item.kind === 'SUPPLIER_INVOICES') return { ...item, href: `${prefix}/finance/payables`, reviewHref: null }
  if (item.kind === 'DESIGNER_WAITS') return { ...item, href: `${prefix}${chatOfOrder(item.record)}`, reviewHref: null }
  // Somebody outside wrote: their own conversation is a chat (it stands beside Today); an order of ours to them opens at its conversation.
  if (item.kind === 'OUTSIDE_ASKS' && item.record.type === 'Party') return { ...item, href: `${prefix}${chatAddress(item.record)}`, reviewHref: null }
  // A worker's question: the order at Asks & changes, where its row has the same doors as here (./floor-asks/FloorAskDoor.tsx).
  if (item.kind === 'FLOOR_ASK') return { ...item, href: `${prefix}/sales/orders/${encodeURIComponent(item.record.id)}?tab=changes`, reviewHref: null }
  const href = `${prefix}${attentionAddress(item.kind, { type: item.record.type, id: item.record.id, label: item.record.label, companyId: item.companyId, siteId: item.siteId }, built)}`
  const ownReview = item.decide === 'REVIEW' && !DECIDED_HERE.has(item.kind) && hasRecordPage(item.record.type, built)
  return { ...item, href, reviewHref: ownReview ? href : null }
}

/** An order, or an order not confirmed yet, opened at its conversation. */
const chatOfOrder = (record: { readonly type: string; readonly id: string }): string => (record.type === 'PortalOrderRequest' ? `/sales/orders/new?draft=${encodeURIComponent(record.id)}&thread=open` : `/sales/orders/${encodeURIComponent(record.id)}?thread=open`)

export function panelRow(row: PanelRecordRow, prefix: string, built: ReadonlySet<string> = OFFICE_PAGES): PanelRow {
  return { id: row.id, label: row.label, sub: row.sub, word: row.word, date: row.date, href: `${prefix}${recordAddress(row.record, built)}` }
}

/** "Handled today": each row's record opens as a queue row's would. */
export function handledView(list: HandledList, prefix: string, built: ReadonlySet<string> = OFFICE_PAGES): HandledView {
  return {
    count: list.count,
    items: list.items.map((entry) => ({ ...entry, href: `${prefix}${attentionAddress(entry.kind, { type: entry.record.type, id: entry.record.id, label: entry.record.label, companyId: entry.companyId, siteId: null }, built)}` })),
  }
}
