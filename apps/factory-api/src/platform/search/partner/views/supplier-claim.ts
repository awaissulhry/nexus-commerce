import { PORTAL_CLAIM_READS, PORTAL_CLAIM_STATUSES } from '@nexus/factory-domain/purchasing/claims/portal'
import { definePartnerView, type PartnerReader, type PartnerRecord } from '../view'

/**
 * Our claims on a supplier (modules/purchasing/claims/portal), once sent: our number, the day we sent it and how it stands, found also by our
 * order's number and by the number of its own delivery note, as the claim's page says them. Its page, its
 * conversation and the news of it open through this view.
 *
 * The partner's database role reads no claim. So, as a private-label style (./style): the session's own party is read first in the PARTNER
 * scope (row-level security names it, never a caller's word), then the claims in the tenant's scope kept to that party. Without a reader it
 * opens none. Never a price, the credit we expect, our own note or who in the office did what. A draft and a cancelled claim are not there.
 */
export default definePartnerView({
  recordType: 'SupplierClaim',
  group: 'returns',
  rights: PORTAL_CLAIM_READS,
  kinds: ['SUPPLIER', 'SUBCONTRACTOR'],
  async read(client, ids, reader?: PartnerReader): Promise<PartnerRecord[]> {
    if (ids.length === 0 || !reader) return []
    const own = await client.party.findMany({ select: { id: true }, take: 2 })
    if (own.length !== 1) return []
    const partyId = own[0]!.id
    const rows = await reader.inTenant((tenant) => tenant.supplierClaim.findMany({ where: { id: { in: [...ids] }, partyId, status: { in: [...PORTAL_CLAIM_STATUSES] } }, select: { id: true, companyId: true, number: true, status: true, sentAt: true, purchaseOrder: { select: { number: true } }, goodsReceipt: { select: { supplierDdtNumber: true } } } }))
    return rows.map((row) => ({ id: row.id, companyId: row.companyId, theirRef: row.goodsReceipt?.supplierDdtNumber ?? null, ourRef: row.number, subtitle: row.purchaseOrder?.number ?? null, status: row.status, date: row.sentAt, words: [row.purchaseOrder?.number ?? null] }))
  },
})
