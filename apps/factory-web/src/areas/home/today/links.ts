import { attentionAddress, hasRecordPage, recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { DECIDED_HERE, type HandledList, type HandledView, type PanelRow, type QueueItem, type TodayItem } from './model'
import type { PanelRecordRow } from './panels'
import { catalogueOrderHref, INCOMING_PAGE } from './incoming/model' // B-TH-239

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
  // A broken machine opens the repairs: the next press stands on its row there.
  // Who left and can still sign in: their row, with the button that closes it.
  if (item.kind === 'LEFT_SIGN_IN_OPEN') return { ...item, href: `${prefix}/people/employees?who=${encodeURIComponent(item.record.id)}`, reviewHref: null }
  // The report to INAIL is written down on its own tab of the accident, with its window open.
  // Nobody is written as hurt, or somebody without a name: the window that asks who it was.
  if (item.kind === 'INAIL_DEADLINE' && (item.state === 'NOBODY' || item.state === 'NOT_NAMED')) return { ...item, href: `${prefix}/plant/incidents/${encodeURIComponent(item.record.id)}?who=1`, reviewHref: null }
  if (item.kind === 'INAIL_DEADLINE') return { ...item, href: `${prefix}/plant/incidents/${encodeURIComponent(item.record.id)}?tab=authority&file=1`, reviewHref: null }
  if (item.kind === 'HURT_REPORT') return { ...item, href: `${prefix}/plant/incidents`, reviewHref: null }
  if (item.kind === 'MACHINE_BROKEN') return { ...item, href: `${prefix}/plant/requests`, reviewHref: null }
  // An answer that waits for a second person opens the problem where the yes is one press.
  if (item.kind === 'NCR_DECISION' && built.has('/quality/ncr/decide')) {
    const href = `${prefix}/quality/ncr/decide?problem=${encodeURIComponent(item.record.id)}`
    return { ...item, href, reviewHref: item.decide === 'REVIEW' ? href : null }
  }
  // The designer's wall: what waits is answered on its card in the order's chat, so the row opens the order at its conversation.
  // A paper that checked pieces wait for: the window that adds it is open.
  if (item.kind === 'PAPER_MISSING') return { ...item, href: item.words.sentence.key === 'PAPER_MISSING.CERTIFICATE' ? `${prefix}/compliance/certificates?new=1` : `${prefix}/compliance/declarations?add=${encodeURIComponent(item.record.id)}`, reviewHref: null }
  if (item.kind === 'DESIGNER_WAITS') return { ...item, href: `${prefix}${chatOfOrder(item.record)}`, reviewHref: null }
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
