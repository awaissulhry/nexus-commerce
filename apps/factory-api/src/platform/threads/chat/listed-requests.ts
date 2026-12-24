import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { offersOf, offerStands, type OffersRead } from '../../../modules/sales/portal-ordering/offers'
import { DRAFT_REQUEST, LISTED_REQUEST, OFFERED_REQUEST } from '../../../modules/sales/portal-orders/listed'

type Reader = Pick<FactoryClient, 'portalOrderRequest'> & Parameters<typeof offersOf>[0]

/**
 * The sent orders whose chat stands in the lists, ONE rule for the office and the customer, the same as the customer's Orders page
 * (portal-orders/listed): a SENT one, and one the factory answered with an offer, while the offer stands and no order came of it: until
 * then this chat is the only one about it, and a question there must be in somebody's list. A draft is only its keeper's, in the portal.
 * Made an order: the order's chat. Refused, taken back, or its offer over: in no list, but in ours while the customer waits for a word of us (./conversations
 * askedAfterwards).
 */

/** The office reads the offers where it reads the requests; the portal gives its own way (portal-ordering/offers offersFor: the customer named). */
const byOffice = (client: Reader): OffersRead => (ids) => offersOf(client, { ids })

/** The answered ones among these requests, or all the reader's scope holds: the offer stands (the ones long over are left out before they are read). */
export async function offeredRequestIds(client: Reader, offersRead: OffersRead = byOffice(client), of: Prisma.PortalOrderRequestWhereInput = {}): Promise<string[]> {
  const rows = await client.portalOrderRequest.findMany({ where: { AND: [OFFERED_REQUEST, { quote: { is: { status: { notIn: ['DECLINED', 'EXPIRED', 'CANCELLED'] } } } }, of] }, select: { id: true, quoteId: true } })
  const offers = await offersRead(rows.map((row) => row.quoteId))
  return rows.filter((row) => offerStands(offers.get(row.quoteId ?? ''))).map((row) => row.id)
}

/** The where of a sent order whose chat is listed; `drafts`: the portal's, for whoever keeps the party's drafts. */
export const listedRequestWhere = (offered: readonly string[], drafts?: Prisma.PortalOrderRequestWhereInput): Prisma.PortalOrderRequestWhereInput => ({
  OR: [{ ...LISTED_REQUEST, salesOrderId: null }, { id: { in: [...offered] } }, ...(drafts ? [{ AND: [{ ...DRAFT_REQUEST, salesOrderId: null }, drafts] }] : [])],
})

/** Of these requests, the ones whose chat is listed; `portal`: how it reads the offers, and which drafts. */
export async function listedRequests(client: Reader, ids: readonly string[], portal?: { readonly offers: OffersRead; readonly drafts: Prisma.PortalOrderRequestWhereInput }): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const offered = await offeredRequestIds(client, portal?.offers, { id: { in: [...ids] } })
  return new Set((await client.portalOrderRequest.findMany({ where: { AND: [{ id: { in: [...ids] } }, listedRequestWhere(offered, portal?.drafts)] }, select: { id: true } })).map((row) => row.id))
}
