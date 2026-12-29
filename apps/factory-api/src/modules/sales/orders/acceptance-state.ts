import type { FactoryClient } from '@nexus/factory-db'
import { SECOND_FIRST_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules' // owr-s3-asks
import type { CommandTx } from '../../../core/command'
import { partyReaders } from '../../../platform/portal/tasks/people' // owr-s3-asks
import { whoMayReadPrices } from '../../../platform/portal/tasks/price-sight'
import { priceYesOpen } from '../orders-depth/approval'
import type { OrderRow } from './store'
import type { AcceptanceHeldCode } from './walk-gaps-contract' // owr-s2-9c (types only: the leaf stays a leaf)

/**
 * owr-s2-9 G2: what "Ask <customer> to accept" would do on an order now, or why not — read only, a LEAF (Prisma types and the order row
 * and, owr-s3-asks, who the customer's portal people are): amend.ts's Changes tab (`askAcceptance`) and ./ask-acceptance.ts's command read the same, and amend.ts never imports the
 * command (which reaches approvals-out, whose re-acceptance adapter imports amend.ts).
 */

type Reader = FactoryClient | CommandTx

export const ACCEPTANCE_HELD: Readonly<Record<AcceptanceHeldCode, string>> = Object.freeze({
  closed: 'The order is closed or cancelled: there is nothing to accept.',
  nothingSaved: 'No change was saved on this order: there is nothing for the customer to accept.',
  accepted: 'The customer accepted this version already.',
  waiting: 'The customer was asked already: the request waits for the answer.',
  second: SECOND_FIRST_WORDS.WAITS.en,
  secondNo: SECOND_FIRST_WORDS.NO.en,
  noBuyer: "The customer has nobody to ask: no portal person who sees prices and may approve, and no buyer with an e-mail. Add one on the customer.",
})

interface AcceptanceFacts {
  readonly held: string | null
  /** owr-s2-9c: the code of `held` (null exactly when `held` is null). */
  readonly heldCode: AcceptanceHeldCode | null
  readonly amendment: { readonly id: string; readonly revision: number } | null
  readonly buyer: { readonly id: string; readonly email: string; readonly language: string | null } | null
  readonly partyLanguage: string | null
  /** A second person of the factory is asked about the price first: a press only marks the order, the customer is asked after their yes. */
  readonly secondFirst?: true
}

/** The order's newest saved change (null: none was saved). */
export const latestAmendmentOf = (db: Reader, orderId: string) => db.salesOrderAmendment.findFirst({ where: { orderId }, orderBy: { revision: 'desc' }, select: { id: true, revision: true } })

/**
 * The customer's contact for its orders that a link is mailed to: ACTIVE, the ORDERS role, an e-mail (the oldest), and who sees prices: the page
 * behind the link shows the order's sums. Null: none (they are asked in the portal alone).
 */
export async function ordersContactOf(db: Reader, { companyId, partyId }: { readonly companyId: string; readonly partyId: string }): Promise<AcceptanceFacts['buyer']> {
  const rows = await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE', roles: { has: 'ORDERS' }, email: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, email: true, language: true } })
  const [row] = await whoMayReadPrices(db, { companyId, partyId }, rows)
  return row?.email ? { id: row.id, email: row.email, language: row.language } : null
}

/** owr-s3-asks (N14 item 12): does somebody of the customer read this ask in the portal (they may approve and see prices)? */
async function askedInPortal(db: Reader, tenantId: string, order: Pick<OrderRow, 'companyId' | 'partyId'>, now: Date): Promise<boolean> {
  const place = { companyId: order.companyId, partyId: order.partyId }
  return (await partyReaders(db, tenantId, order.partyId, order.companyId, now)).some((person) => isTaskFor(person.actor, { kind: 'RECONFIRM_ORDER', ...place }))
}

/** What "Ask <customer> to accept" would do on this order now, or why not (the Changes tab's `askAcceptance` reads the same). */
export async function acceptanceFactsOf(db: Reader, tenantId: string, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId' | 'status' | 'reapprovalNeededAt'>, now: Date): Promise<AcceptanceFacts> {
  const party = await db.party.findUnique({ where: { id: order.partyId }, select: { language: true } })
  const base = { amendment: null, buyer: null, partyLanguage: party?.language ?? null }
  // owr-s2-9c: the held words and their code, together (the web words the code; the sentence stays for API callers).
  const heldAs = (code: AcceptanceHeldCode) => ({ held: ACCEPTANCE_HELD[code], heldCode: code })
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') return { ...base, ...heldAs('closed') }
  const latest = await latestAmendmentOf(db, order.id)
  if (!latest) return { ...base, ...heldAs('nothingSaved') }
  const requests = await db.approvalRequest.findMany({ where: { recordType: 'SalesOrderAmendment', recordId: latest.id, kind: 'REVISED_ORDER' }, select: { status: true } })
  if (requests.some((row) => row.status === 'APPROVED' || row.status === 'APPROVED_WITH_CHANGES')) return { ...base, amendment: latest, ...heldAs('accepted') }
  if (requests.some((row) => row.status === 'OPEN')) return { ...base, amendment: latest, ...heldAs('waiting') }
  const buyer = await ordersContactOf(db, order)
  // owr-s3-asks (N14 item 12): no contact to mail, but portal people who may answer: asked there (their task, notice and mail).
  if (!buyer && !(await askedInPortal(db, tenantId, order, now))) return { ...base, amendment: latest, ...heldAs('noBuyer') }
  const open = await priceYesOpen(db, order.id)
  if (open === 'NO') return { ...base, amendment: latest, ...heldAs('secondNo') }
  if (open === 'WAITS') return { amendment: latest, buyer, partyLanguage: base.partyLanguage, secondFirst: true, ...(order.reapprovalNeededAt === null ? { held: null, heldCode: null } : heldAs('second')) }
  return { amendment: latest, buyer, partyLanguage: base.partyLanguage, held: null, heldCode: null }
}

/** The Changes tab's state of the button: may (no held words, orders.manage over the order), the held words and (owr-s2-9c) their code. */
export async function askAcceptanceStateOf(db: Reader, may: boolean, tenantId: string, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId' | 'status' | 'reapprovalNeededAt'>, now: Date): Promise<{ may: boolean; held: string | null; heldCode: AcceptanceHeldCode | null }> {
  const facts = await acceptanceFactsOf(db, tenantId, order, now)
  return { may: may && facts.held === null, held: facts.held, heldCode: facts.heldCode }
}
