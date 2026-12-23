import { newId } from '@nexus/factory-domain/core/ids'
import { webPushHttpAdapter, type WebPushAdapter } from '../../../adapters/web-push/http'
import { command, type CommandCaller } from '../../../core/command'
import { systemContext } from '../../outbox/system'
import { gatewayAccount, GatewayCallFailed, GatewayRefusal, type Gateway } from '../../gateway/gateway'
import type { PushTransport } from './service'
import type { PushRequest } from './web-push'

/**
 * The way out to the push services (staging and production): every push is one gateway call `push.send` of the tenant's WEB_PUSH account,
 * so it has its limits, its kill switch (Admin › Connections › Pause) and its line in the ledger. Nobody opens an account with the push
 * services: the server's own key pair signs (the environment's FACTORY_VAPID_… values, never a table), so the tenant's account is made
 * by the first push. While the keys are missing nothing gets here and nothing is made (./service.ts says why push is not available).
 *
 * A push for a person who is hurt may not stand behind others, so the account is wide (600 a minute, 100 at once), a call waits at most
 * four seconds for the push service, and one that failed is tried once more. The circuit opens late and closes soon: one phone with a
 * broken address never silences the others.
 */

export const WEB_PUSH_CODE = 'web-push'
const OPERATION = Object.freeze({ name: 'push.send', idempotent: true, maxAttempts: 2, timeoutMs: 4_000 })

/** The caller of a push: the tenant's system (a floor session never calls an outside service; the push is the factory's act). */
function tenantSystem(caller: CommandCaller): CommandCaller {
  const context = caller.factoryContext
  if (!context || !('tenantId' in context) || !context.tenantId) throw new Error('A push needs its tenant.')
  const view = Object.create(caller) as CommandCaller & { factoryContext: CommandCaller['factoryContext'] }
  view.factoryContext = systemContext(context.tenantId, context.requestId)
  return view
}

const find = (caller: CommandCaller): Promise<string | null> =>
  caller.withClient(async (db) => {
    const rows = await db.integrationAccount.findMany({ where: { provider: 'WEB_PUSH', companyId: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, status: true } })
    return (rows.find((row) => row.status === 'ACTIVE') ?? rows[0])?.id ?? null
  })

/** The tenant's WEB_PUSH account; the first push makes it. */
async function accountOf(caller: CommandCaller): Promise<string> {
  const known = await find(caller)
  if (known) return known
  try {
    await command(caller, { name: 'notifications.connectPush', idempotencyKey: 'web-push-account', input: null }, async (tools) => {
      const id = newId()
      // Room for many at once: a person hurt rings every phone of the floor, and may do so in the minute in which many notices go out.
      await tools.tx.integrationAccount.create({
        data: { id, companyId: null, provider: 'WEB_PUSH', code: WEB_PUSH_CODE, label: 'Alarms and notices on phones', mode: 'LIVE', status: 'ACTIVE', rateLimitPerMinute: 6_000, rateLimitBurst: 1_000, callTimeoutMs: OPERATION.timeoutMs, circuitFailureThreshold: 20, circuitCooldownSeconds: 15, createdAt: tools.now, updatedAt: tools.now },
        select: { id: true },
      })
      tools.audit({ recordType: 'IntegrationAccount', recordId: id, companyId: null, after: { provider: 'WEB_PUSH', mode: 'LIVE', status: 'ACTIVE' } })
      return { id }
    })
  } catch (error) {
    // Two pushes at the same moment: the other one made it.
    const made = await find(caller)
    if (made) return made
    throw error
  }
  const made = await find(caller)
  if (!made) throw new Error('The account of the push services could not be made.')
  return made
}

export function gatewayPushTransport(options: { readonly gateway: Gateway | (() => Gateway); readonly adapter?: WebPushAdapter }): PushTransport {
  const adapter = options.adapter ?? webPushHttpAdapter()
  const gateway = () => (typeof options.gateway === 'function' ? options.gateway() : options.gateway)
  return {
    async send(request: PushRequest, from: CommandCaller): Promise<number> {
      const caller = tenantSystem(from)
      const accountId = await accountOf(caller)
      try {
        // The ledger names the push service and the size, never the phone's address and never the words.
        return await gateway().call(gatewayAccount(caller, accountId), { ...OPERATION, request: { service: new URL(request.endpoint).hostname, urgency: request.headers.urgency, ttlSeconds: Number(request.headers.ttl), bytes: request.body.byteLength } }, (call) => adapter.send(call, request))
      } catch (error) {
        // Not taken: 0 says "not reached" (a refusal by the gateway too), else what the push service said. The ledger has why.
        if (error instanceof GatewayRefusal) return 0
        if (error instanceof GatewayCallFailed) return error.httpStatus ?? 0
        throw error
      }
    },
  }
}
