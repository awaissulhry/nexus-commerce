import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import type { OrderRow } from './store'
import type { AcceptanceHeldCode } from './walk-gaps-contract' // owr-s2-9c (types only: the leaf stays a leaf)

/**
 * owr-s2-9 G2: what "Ask <customer> to accept" would do on an order now, or why not — read only, a LEAF (Prisma types and the order row
 * only): amend.ts's Changes tab (`askAcceptance`) and ./ask-acceptance.ts's command read the same, and amend.ts never imports the
 * command (which reaches approvals-out, whose re-acceptance adapter imports amend.ts).
 */

type Reader = FactoryClient | CommandTx

export const ACCEPTANCE_HELD: Readonly<Record<AcceptanceHeldCode, string>> = Object.freeze({
  closed: 'The order is closed or cancelled: there is nothing to accept.',
  nothingSaved: 'No change was saved on this order: there is nothing for the customer to accept.',
  accepted: 'The customer accepted this version already.',
  waiting: 'The customer was asked already: the request waits for the answer.',
  noBuyer: "The customer has no buyer with an e-mail: add one on the customer (the Orders role).",
})

interface AcceptanceFacts {
  readonly held: string | null
  /** owr-s2-9c: the code of `held` (null exactly when `held` is null). */
  readonly heldCode: AcceptanceHeldCode | null
  readonly amendment: { readonly id: string; readonly revision: number } | null
  readonly buyer: { readonly id: string; readonly email: string; readonly language: string | null } | null
  readonly partyLanguage: string | null
}

/** What "Ask <customer> to accept" would do on this order now, or why not (the Changes tab's `askAcceptance` reads the same). */
export async function acceptanceFactsOf(db: Reader, order: Pick<OrderRow, 'id' | 'partyId' | 'status'>): Promise<AcceptanceFacts> {
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { language: true } })
  const base = { amendment: null, buyer: null, partyLanguage: party?.language ?? null }
  // owr-s2-9c: the held words and their code, together (the web words the code; the sentence stays for API callers).
  const heldAs = (code: AcceptanceHeldCode) => ({ held: ACCEPTANCE_HELD[code], heldCode: code })
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') return { ...base, ...heldAs('closed') }
  const latest = await db.salesOrderAmendment.findFirst({ where: { orderId: order.id }, orderBy: { revision: 'desc' }, select: { id: true, revision: true } })
  if (!latest) return { ...base, ...heldAs('nothingSaved') }
  const requests = await db.approvalRequest.findMany({ where: { recordType: 'SalesOrderAmendment', recordId: latest.id, kind: 'REVISED_ORDER' }, select: { status: true } })
  if (requests.some((row) => row.status === 'APPROVED' || row.status === 'APPROVED_WITH_CHANGES')) return { ...base, amendment: latest, ...heldAs('accepted') }
  if (requests.some((row) => row.status === 'OPEN')) return { ...base, amendment: latest, ...heldAs('waiting') }
  const buyer = await db.partyContact.findFirst({ where: { partyId: order.partyId, status: 'ACTIVE', roles: { has: 'ORDERS' }, email: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, email: true, language: true } })
  if (!buyer?.email) return { ...base, amendment: latest, ...heldAs('noBuyer') }
  return { amendment: latest, buyer: { id: buyer.id, email: buyer.email, language: buyer.language }, partyLanguage: base.partyLanguage, held: null, heldCode: null }
}

/** The Changes tab's state of the button: may (no held words, orders.manage over the order), the held words and (owr-s2-9c) their code. */
export async function askAcceptanceStateOf(db: Reader, may: boolean, order: Pick<OrderRow, 'id' | 'partyId' | 'status'>): Promise<{ may: boolean; held: string | null; heldCode: AcceptanceHeldCode | null }> {
  const facts = await acceptanceFactsOf(db, order)
  return { may: may && facts.held === null, held: facts.held, heldCode: facts.heldCode }
}
