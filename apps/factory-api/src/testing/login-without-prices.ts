import type { FactoryClient } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'

interface Database {
  withScope<T>(scope: { readonly audience: 'office'; readonly tenantId: string; readonly actorId: string }, work: (client: FactoryClient) => Promise<T>): Promise<T>
}

/**
 * Tests: a person of a customer gets a login whose role shows no prices (no role at all shows none either) for as long as `work` runs. Afterwards
 * the login is taken away again and leaves its address free, so the rest of the file finds its world as before.
 */
export async function withLoginWithoutPrices<T>(database: Database, at: { readonly tenantId: string; readonly partyId: string; readonly email: string; readonly name?: string }, work: () => Promise<T>): Promise<T> {
  const id = newId()
  const scoped = <R>(run: (client: FactoryClient) => Promise<R>) => database.withScope({ audience: 'office', tenantId: at.tenantId, actorId: newId() }, run)
  await scoped((client) => client.user.create({ data: { id, email: at.email, displayName: at.name ?? 'Paolo Esempio', locale: 'it', status: 'ACTIVE', audience: 'PARTNER', partyId: at.partyId, partnerKind: 'CUSTOMER' }, select: { id: true } }))
  try {
    return await work()
  } finally {
    await scoped((client) => client.user.update({ where: { id }, data: { status: 'DEACTIVATED', email: `gone.${id}@example.com` }, select: { id: true } }))
  }
}
