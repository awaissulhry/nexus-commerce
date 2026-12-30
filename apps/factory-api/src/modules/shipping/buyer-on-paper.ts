import { postalAddressOf } from '@nexus/factory-domain/shipping/ddt'
import type { CommandTx } from '../../core/command'
import { partySnapshotsOf } from '../sales/quotes/send'
import { quotePartyOf } from '../sales/quotes/store'

/** What an order keeps of its buyer, and whose order it is. */
export interface OrderBuyer {
  readonly companyId: string
  readonly partyId: string
  readonly billTo: unknown
}

/**
 * The buyer a paper of the goods names. An order keeps its buyer as they were on its first day, and that copy stands. But an order may be
 * taken from a customer whose address comes later: its copy has a name and no address, for ever, and no paper could be made of it. Such an
 * order's papers take the customer as they are on the paper's own day, as its invoice does: the usual invoice address, else the registered
 * office. Never an address a customer typed that waits for our look. Still none: the order's copy, and the paper says what is missing.
 */
export async function buyerOnPaper(db: CommandTx, order: OrderBuyer, now: Date = new Date()): Promise<unknown> {
  if (postalAddressOf((order.billTo as { address?: unknown } | null)?.address) !== null) return order.billTo
  const party = await quotePartyOf(db, order.partyId, now, order.companyId)
  if (!party) return order.billTo
  const addresses = await db.partyAddress.findMany({ where: { partyId: order.partyId, status: 'ACTIVE' }, select: { id: true, kinds: true, isDefaultBillTo: true }, orderBy: { createdAt: 'asc' } })
  const usual = [...addresses.filter((row) => row.isDefaultBillTo), ...addresses.filter((row) => !row.isDefaultBillTo && row.kinds.includes('REGISTERED'))]
  for (const { id } of usual) {
    const { billTo } = await partySnapshotsOf(db, party, null, id, null, now)
    if (billTo) return billTo
  }
  return order.billTo
}
