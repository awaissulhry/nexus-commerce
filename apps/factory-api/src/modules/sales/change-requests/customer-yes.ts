import type { FactoryClient } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { counterPriced } from '@nexus/factory-domain/sales/change-requests/counter'
import type { CommandTx } from '../../../core/command'
import { partyReaders } from '../../../platform/portal/tasks/people'
import { counterOfRow, counterStateIn } from './counter'
import type { OfficeRequestRow } from './store'

/**
 * owr-s3-asks (Owner round 2026-12-17, decision D3): did the customer already say yes to what its own change costs? Yes when the person
 * who asked sees prices in the portal now (asking is the yes), or when the customer agreed our counter-offer with a price (only who sees
 * prices may answer one: counter.ts counterAnswererHeld). Else the new total is asked of its people who see prices (./office.ts Accept).
 */
export interface CustomerYes {
  readonly how: 'ASKED' | 'COUNTER'
  /** Who asked (ASKED); the answer to the counter names who agreed. */
  readonly personId: string | null
}

export async function customerYesOf(client: FactoryClient | CommandTx, tenantId: string, row: OfficeRequestRow, now: Date): Promise<CustomerYes | null> {
  if (row.status === 'COUNTERED' && counterPriced(counterOfRow(row)) && (await counterStateIn(client, row)) === 'AGREED') return { how: 'COUNTER', personId: null }
  if (!row.createdById) return null
  const asker = (await partyReaders(client, tenantId, row.partyId, row.companyId, now)).find((person) => person.personId === row.createdById)
  return asker && heldGrains(asker.actor).has('price') ? { how: 'ASKED', personId: asker.personId } : null
}
