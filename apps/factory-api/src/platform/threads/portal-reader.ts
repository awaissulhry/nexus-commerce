import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { portalOn } from '../auth/portal/store'

/**
 * Whether nobody of this customer can sign in to the portal now: it is off for them, or none of their people has a login that still runs. The box of the
 * conversation then begins with an e-mail (when mail can go), for a message in the portal would reach nobody. Whether somebody who signs in may also read
 * THIS conversation is asked when the message goes (./replies.ts, NO_PORTAL).
 */
export async function nobodySignsIn(client: FactoryClient | CommandTx, partyId: string, now: Date): Promise<boolean> {
  const logins = await client.user.count({ where: { partyId, audience: 'PARTNER', status: 'ACTIVE', OR: [{ accessUntil: null }, { accessUntil: { gt: now } }] } })
  return logins === 0 || !(await portalOn(client, partyId))
}
