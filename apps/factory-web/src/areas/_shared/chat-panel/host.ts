import type { ChatTarget, ConversationRow } from '../../../lib/chat-panel'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { recordAddress } from '../../../lib/records/record-links'
import type { DockedHost } from '../record-thread/DockedOfficeThread'

/**
 * owr-s1-4 step 4.3 — the office thread of a chat the panel draws itself (any chat that is not the page's own record: that one the record
 * frame portals into the panel, so there is never a second thread). From its list row (S1-contract § 1; the lead's answer 1: the office
 * row carries `companyId` and `party`): the record, its words (`recordLabel` = the row's `title.ref`), its customer (the composer's
 * "Reply to <party>"), its company (uploads). A chat the list does not hold (a profile's chat, the page's record after the page left):
 * its key and words only.
 */
export function hostOf(row: ConversationRow | null, target: ChatTarget, title: string, prefix: string): DockedHost {
  const href = openHrefOf(target, prefix)
  return {
    record: { type: target.type, id: target.id, companyId: row?.companyId ?? null },
    title,
    recordLabel: row?.title.ref ?? title,
    party: row?.party ?? null,
    partyRole: 'customer',
    ...(href ? { recordHref: href } : {}),
  }
}

/** "Open the order": an order chat's page (a sent request's place in Incoming); null for General, a group, any other record. */
export function openHrefOf(target: Pick<ChatTarget, 'type' | 'id'>, prefix: string): string | null {
  if (target.type !== 'SalesOrder' && target.type !== 'PortalOrderRequest') return null
  return `${prefix}${recordAddress({ type: target.type, id: target.id }, OFFICE_PAGES)}`
}
