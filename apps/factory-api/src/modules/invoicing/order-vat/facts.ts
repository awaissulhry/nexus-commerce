import { toUtcIso } from '@nexus/factory-domain/core/time'
import { orderVatStand, orderVatWords, saysVatZero, type OrderVatStand } from '@nexus/factory-domain/invoicing/order-vat'
import type { ViesState } from '@nexus/factory-domain/parties/vies'
import { depositDocumentFor } from '@nexus/factory-domain/tax/deposit-rule'
import { goodsVatFor } from '@nexus/factory-domain/tax/goods-vat'
import { sellerAbroadOf } from '../abroad'
import { partyFacts, type PartyFacts } from '../facts'
import type { Reader } from '../store'
import { companyDay } from '../../../core/zones'

/**
 * Whether the VAT an order says still holds now (domain invoicing/order-vat), read from the order's lines and the customer's tax details and
 * VIES checks of this moment: the very facts an invoice is made from. Read by the invoice's checks, the deposits' own invoices, the list of
 * what is to do and the order's page.
 */
export interface OrderVat {
  readonly stand: OrderVatStand
  readonly words: { readonly en: string; readonly it: string } | null
  /** The order says VAT 0 (whether it holds or not). */
  readonly zero: boolean
  readonly vies: { readonly state: ViesState; readonly checkedAt: string | null; readonly validUntil: string | null }
  readonly party: { readonly id: string; readonly name: string }
  readonly number: string | null
}

export async function orderVatOf(db: Reader, orderId: string, at: Date, known?: PartyFacts | null): Promise<OrderVat | null> {
  const order = await db.salesOrder.findUnique({ where: { id: orderId }, select: { partyId: true, companyId: true, party: { select: { legalName: true, tradeName: true } }, lines: { where: { netAmount: { gt: 0 } }, select: { vatRatePct: true, vatNature: true }, distinct: ['vatRatePct', 'vatNature'] } } })
  if (!order) return null
  const lines = order.lines.map((line) => ({ vatRatePct: line.vatRatePct?.toFixed(2) ?? null, vatNature: line.vatNature }))
  const party = { id: order.partyId, name: order.party.tradeName?.trim() || order.party.legalName }
  const none = { stand: 'AGREES' as const, words: null, zero: saysVatZero(lines), party, number: null, vies: { state: 'NOT_APPLICABLE' as const, checkedAt: null, validUntil: null } }
  // From a company outside Italy no order says Italian VAT, and VIES proves nothing about it.
  if (await sellerAbroadOf(db, order.companyId)) return { ...none, zero: false }
  if (!none.zero) return none
  const facts = known ?? (await partyFacts(db, order.partyId, await companyDay(db, order.companyId, at), at, order.companyId))
  if (!facts) return none
  const vat = facts.profile ? goodsVatFor(facts.profile) : null
  const stand = orderVatStand({ order: lines, now: vat && 'treatment' in vat ? vat.treatment : null, vies: facts.vies.state })
  const number = facts.identity?.vatNumber ?? null
  return {
    stand,
    words: stand === 'AGREES' ? null : orderVatWords(stand, { party: party.name, number }),
    zero: true,
    party,
    number,
    vies: { state: facts.vies.state, checkedAt: facts.vies.latest ? toUtcIso(facts.vies.latest.requestedAt) : null, validUntil: facts.vies.validUntil ? toUtcIso(facts.vies.validUntil) : null },
  }
}

/** A deposit has no invoice of its own now: the company stands outside Italy, or the goods are for a business of the EU whose number is checked. */
export async function noDepositInvoiceNow(db: Reader, deal: { readonly companyId: string; readonly partyId: string }, at: Date): Promise<boolean> {
  if (await sellerAbroadOf(db, deal.companyId)) return true
  const facts = await partyFacts(db, deal.partyId, await companyDay(db, deal.companyId, at), at, deal.companyId)
  if (!facts?.profile || facts.profile.taxMode !== 'EU_B2B') return false
  return depositDocumentFor(facts.profile).documentType === null
}
