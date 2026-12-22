import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { DomainError } from '@nexus/factory-domain/core/errors'

/**
 * An address no mail goes to (it came back, the person said "spam", or we stopped it). A NEW invitation by mail would never arrive and
 * would stop the link somebody gave by hand: so it is refused before anything changes, with what to do.
 */

const WORDS = 'No mail goes to this address: it is blocked. Let it go first, under Blocked addresses.'

export async function refuseBlockedAddress(client: FactoryClient | Prisma.TransactionClient, email: string): Promise<void> {
  const blocked = await client.suppression.count({ where: { address: email.trim().toLowerCase(), liftedAt: null } })
  if (blocked > 0) throw new DomainError('conflict', WORDS, [{ path: 'refusal/BLOCKED_ADDRESS', message: WORDS }])
}
