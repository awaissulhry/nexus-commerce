import { REQUEST_STATUS_WORDS, type RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
// owr-s2-9c (the portal series wall): the customer's own number of the order a request became ("#12"), never the office's RQ- series.
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { requestYourNumber } from '../../../../modules/sales/portal-ordering/your-number' // owr-s2-22: a sent request's own number
import { definePartnerView, holdsTyped, idsOf, type PartnerReader } from '../view'
// B-CP-071: a draft opens only to the people of the party who keep its drafts.
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_ORDER_DRAFTS_EDIT } from '@nexus/factory-domain/sales/portal-ordering/permissions'

/**
 * A customer's catalogue orders (B-TH-040; threads plan TH-3, G16, L2-G04; modules/sales/portal-ordering): its order requests
 * once SENT, read in the PARTNER scope (the party's row-level security and column grants: never who in the office decided). Their
 * purchase-order number first, our request number second, the state in words under it. Its thread opens on it
 * (platform/threads/partner): the office and the customer discuss the order there. The portal search's Orders group finds it by
 * either number. B-CP-071 (customer page plan D10): a DRAFT opens too — its thread from its first save — to the party's people who
 * keep drafts (portal.orderDrafts.edit over it), never to a colleague who does not; it is still never FOUND (the lookup and the
 * office index skip drafts: a draft has no number and is nobody's search result).
 * owr-s2-9c (the portal series wall; owr-s2-9b finding): `ourRef` is NEVER the office's RQ- number — the customer's own number of the
 * order the request became ("#12", customerRefOf), else null (D7: "Your order" until Confirm); the lookup finds a request by the
 * customer's PO only (the RQ- number is not the customer's to type: it reads none).
 * owr-s2-22 (lead 14): a SENT request names its own number now ("#7", its customerSeq given at its first Send; the order's once it is one:
 * modules/sales/portal-ordering/your-number.ts, the ONE rule); a draft none (D7).
 */
export default definePartnerView({
  recordType: 'PortalOrderRequest',
  group: 'orders',
  rights: ['portal.salesOrders.view', 'portal.orderDrafts.edit'],
  kinds: ['CUSTOMER'],
  async read(client, ids, reader?: PartnerReader) {
    const rows = await client.portalOrderRequest.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, companyId: true, partyId: true, customerRef: true, status: true, sentAt: true, createdAt: true, customerSeq: true /* owr-s2-22 */, salesOrder: { select: { customerSeq: true } } },
    })
    // B-CP-071: a draft for a reader who keeps the party's drafts only (no reader named: none).
    const opens = (row: (typeof rows)[number]) => row.status !== 'DRAFT' || (reader !== undefined && can(reader.actor, PORTAL_ORDER_DRAFTS_EDIT, { companyId: row.companyId, partyId: row.partyId }))
    return rows
      .filter(opens)
      .map((row) => ({ id: row.id, companyId: row.companyId, theirRef: row.customerRef, ourRef: customerRefOf('ORDER', requestYourNumber(row, row.salesOrder?.customerSeq ?? null)?.seq) /* owr-s2-22 */, subtitle: REQUEST_STATUS_WORDS[row.status as RequestStatus].en, status: row.status, date: row.sentAt ?? row.createdAt, words: [] }))
  },
  async lookup(client, typed, take) {
    return idsOf(
      await client.portalOrderRequest.findMany({
        where: { status: { not: 'DRAFT' }, customerRef: holdsTyped(typed) },
        select: { id: true },
        orderBy: { sentAt: 'desc' },
        take,
      }),
    )
  },
})
