import { ACCOUNTING_EXPORT, ACCOUNTING_VIEW } from '../../accounting/permissions'
import type { Permission } from '../../core/permissions'
import { PARTIES_VIEW } from '../../parties/permissions'
import { PURCHASING_SEND, PURCHASING_VIEW } from '../../purchasing/permissions'

/**
 * An organisation's own conversation (the thread of its Party record: the General chat of a customer, "Ask finance" of an accountant, the
 * questions of a supplier or a workshop on its account page): who of the office it is for. Pure.
 *
 *   ADVISER    the accountant, a labour consultant (whatever else   who sees the accounting, and nobody else: a wall that a second role
 *              it is too: it sends invoices, it buys a jacket)      of the same organisation never opens
 *   CUSTOMER   a customer or a brand                                who sees the customer
 *   MAKER      a supplier, a workshop                               who sees the purchases
 */
export type AccountKind = 'CUSTOMER' | 'ADVISER' | 'MAKER'

export function accountKindOf(roles: readonly string[]): AccountKind | null {
  if (roles.includes('CONSULTANT')) return 'ADVISER'
  if (roles.includes('CUSTOMER') || roles.includes('BRAND')) return 'CUSTOMER'
  return roles.includes('SUPPLIER') || roles.includes('SUBCONTRACTOR') ? 'MAKER' : null
}

/** The right that lists and opens it among the office's chats. */
export const ACCOUNT_RIGHTS: Readonly<Record<AccountKind, Permission>> = Object.freeze({ CUSTOMER: PARTIES_VIEW, ADVISER: ACCOUNTING_VIEW, MAKER: PURCHASING_VIEW })

/** What a conversation asks beside the right to read conversations at all; null: nothing (its page and its list ask their own). */
export const accountWallOf = (roles: readonly string[]): Permission | null => (accountKindOf(roles) === 'ADVISER' ? ACCOUNTING_VIEW : null)

/**
 * The records an outside person writes on, beside its own page, and whose question no other page of the office asks to answer: the bell and the
 * row on Today are for who answers there.
 */
export const OUTSIDE_ASK_RECORDS = Object.freeze(['Party', 'PurchaseOrder', 'SubcontractOrder', 'SupplierClaim'] as const)
export const isOutsideAskRecord = (recordType: string): boolean => (OUTSIDE_ASK_RECORDS as readonly string[]).includes(recordType)

/**
 * Who answers it: the accountant, who hands the months over (who only reads the accounting reads the conversation too, and has nothing to answer); a
 * supplier or a workshop, who sends our orders to them. Null: a customer's (the chats and Incoming have those), or a record that is not of this list.
 */
export function answersOutside(recordType: string, roles: readonly string[]): Permission | null {
  if (!isOutsideAskRecord(recordType)) return null
  const kind = accountKindOf(roles)
  if (recordType !== 'Party') return PURCHASING_SEND
  return kind === 'ADVISER' ? ACCOUNTING_EXPORT : kind === 'MAKER' ? PURCHASING_SEND : null
}
