import type { Prisma } from '@nexus/factory-db'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { command, type CommandCaller } from '../../core/command'
import { systemContext } from '../outbox/system'

/**
 * An account of an outside service that was made with too small numbers gets the ones it needs, by whichever call comes first: nobody presses anything on a
 * system that is in use. `narrow` says which accounts are meant, so numbers that a person chose stay. Written down once, as the factory's own act. It never
 * stands in the way of the call itself: what cannot be written now is tried again by the next one.
 */

/** The caller of an outside call: the tenant's system (the account is the factory's, whoever pressed). */
export function tenantSystem(caller: CommandCaller): CommandCaller {
  const context = caller.factoryContext
  if (!context || !('tenantId' in context) || !context.tenantId) throw new Error('A call of an outside service needs its tenant.')
  const view = Object.create(caller) as CommandCaller & { factoryContext: CommandCaller['factoryContext'] }
  view.factoryContext = systemContext(context.tenantId, context.requestId)
  return view
}

const looked = new Map<string, Promise<void>>()

export function widenOnce(caller: CommandCaller, id: string, spec: { readonly action: Permission; readonly narrow: Prisma.IntegrationAccountWhereInput; readonly data: Prisma.IntegrationAccountUpdateManyMutationInput }): Promise<void> {
  const known = looked.get(id)
  if (known) return known
  // Everybody who comes at the same moment waits for the one look.
  const look = widen(tenantSystem(caller), id, spec).catch(() => void looked.delete(id))
  looked.set(id, look)
  return look
}

async function widen(caller: CommandCaller, id: string, { action, narrow, data }: Parameters<typeof widenOnce>[2]): Promise<void> {
  const where = { id, AND: [narrow] }
  if (!(await caller.withClient((db) => db.integrationAccount.findFirst({ where, select: { id: true } })))) return
  await command(caller, { name: action, input: { id } }, async (tools) => {
    const { count } = await tools.tx.integrationAccount.updateMany({ where, data: { ...data, updatedAt: tools.now } })
    tools.audit({ recordType: 'IntegrationAccount', recordId: id, companyId: null, after: { ...(data as object), changed: count } })
    return { id }
  })
}
