import type { ChatTarget, ConversationRow } from '../../../lib/chat-panel'
import { sameTarget } from '../../../lib/chat-panel/model'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { recordAddress } from '../../../lib/records/record-links'
import { companyPrefixOf, type CompanyRef } from '../../../lib/session/session'
import type { DockedHost } from '../record-thread/DockedOfficeThread'

/**
 * owr-s1-4 step 4.3 — the office thread of a chat the panel draws itself (any chat that is not the page's own record: that one the record
 * frame portals into the panel, so there is never a second thread). From its list row (S1-contract § 1; the lead's answer 1: the office
 * row carries `companyId` and `party`): the record, its words (`recordLabel` = the row's `title.ref`), its customer (the composer's
 * "Reply to <party>"), its company (uploads; owr-b-33: the address of "Open the order", chatPrefixOf). A chat the list does not hold (a
 * profile's chat, the page's record after the page left): its key and words only.
 */
export function hostOf(row: ConversationRow | null, target: ChatTarget, title: string, prefix: string, companies: readonly CompanyCode[], /** Its customer when the list does not hold it (./unlisted.ts). */ party: ConversationRow['party'] = null): DockedHost {
  const href = openHrefOf(target, chatPrefixOf(row, companies, prefix))
  return {
    record: { type: target.type, id: target.id, companyId: row?.companyId ?? null },
    title,
    recordLabel: row?.title.ref ?? title,
    party: row?.party ?? party ?? null,
    partyRole: 'customer',
    ...(href ? { recordHref: href } : {}),
  }
}

/** A company of the person (the session's `companies`): its id (a row's `companyId`) and its code (the address `/w/<code>`). */
export type CompanyCode = Pick<CompanyRef, 'id' | 'code'>

/** owr-b-33: the list's row of a chat (null while the list is not read, or for a chat it does not hold). */
export function rowOf(rows: readonly ConversationRow[] | null, chat: Pick<ChatTarget, 'type' | 'id'>): ConversationRow | null {
  return rows?.find((one) => sameTarget({ type: one.key.recordType, id: one.key.recordId }, chat)) ?? null
}

/**
 * owr-b-33 — the address of a chat's company. The office list runs ACROSS the companies the person's grants reach (the lead's decision),
 * so a row may be another company's than the page's: it opens in ITS company (`row.companyId` → that company's code among the person's
 * companies), never the address's. No row (a chat the list does not hold) or a row of no company: the page's (`prefix`). A company the
 * person cannot switch to: null — no link rather than the order under the wrong company's address.
 */
export function chatPrefixOf(row: Pick<ConversationRow, 'companyId'> | null, companies: readonly CompanyCode[], prefix: string): string | null {
  return companyPrefixOf(row?.companyId ?? null, companies, prefix)
}

/**
 * "Open the order": an order chat's page (a sent request's place in Incoming) under its company's address (`prefix`, from chatPrefixOf);
 * null for General, a group, any other record, or without a company address.
 */
export function openHrefOf(target: Pick<ChatTarget, 'type' | 'id'>, prefix: string | null): string | null {
  if (prefix === null) return null
  if (target.type !== 'SalesOrder' && target.type !== 'PortalOrderRequest') return null
  return `${prefix}${recordAddress({ type: target.type, id: target.id }, OFFICE_PAGES)}`
}
