import { newId } from '@nexus/factory-domain/core/ids'
import { webPushHttpAdapter, type WebPushAdapter } from '../../../adapters/web-push/http'
import { command, type CommandCaller } from '../../../core/command'
import { systemContext } from '../../outbox/system'
import { gatewayAccount, GatewayCallFailed, GatewayRefusal, type Gateway } from '../../gateway/gateway'
import type { PushRoad, PushTransport } from './service'
import type { PushRequest } from './web-push'

/**
 * The way out to the push services (staging and production): every push is one gateway call `push.send` of an account of provider WEB_PUSH,
 * so it has its limits, its kill switch (Admin › Connections › Pause) and its line in the ledger. Nobody opens an account with the push
 * services: the server's own key pair signs (the environment's FACTORY_VAPID_… values, never a table), so a business's accounts are made
 * by its first pushes. While the keys are missing nothing gets here and nothing is made (./service.ts says why push is not available).
 *
 * A business has TWO accounts, because a call for help never stands in one line with notices:
 *
 *   ALARM    the ring of a call for help (a person hurt) and its test. Whatever the notices do, its limits are its own
 *   NOTICE   every other push: the bell on a phone that sleeps
 *
 * An account that is used up refuses, and that phone stays silent: so both are wide (a thousand phones at once, and again every ten seconds; with
 * 100 at once and 600 a minute a busy moment threw rings away without a word). The push services take far more. A call waits at most four seconds
 * for the push service, and one that failed is tried once more.
 *
 * The circuit of ALARM never opens. One account speaks for every push service there is: twenty phones of the one that is down would shut out the phones
 * of the one that is well, round after round, and after an outage it lets one call through at a time. Each phone is asked each time instead, and what
 * failed is tried again (calls/phone-ring). That of NOTICE opens late and closes soon.
 */

export const PUSH_LIMITS = Object.freeze({ rateLimitPerMinute: 6_000, rateLimitBurst: 1_000 })
const OPERATION = Object.freeze({ name: 'push.send', idempotent: true, maxAttempts: 2, timeoutMs: 4_000 })
interface Road {
  readonly code: string
  readonly label: string
  /** After so many failed calls in a row the account rests. */
  readonly circuitFailureThreshold: number
  readonly circuitCooldownSeconds: number
}
export const PUSH_ROADS: Readonly<Record<PushRoad, Road>> = Object.freeze({
  ALARM: { code: 'web-push-alarm', label: 'Calls for help on phones', circuitFailureThreshold: 1_000_000, circuitCooldownSeconds: 5 },
  NOTICE: { code: 'web-push', label: 'Notices on phones', circuitFailureThreshold: 20, circuitCooldownSeconds: 15 },
})

/** The account a person hurt rings through: it is never paused (admin/connections). */
export const isAlarmAccount = (account: { readonly provider: string; readonly code: string }): boolean => account.provider === 'WEB_PUSH' && account.code === PUSH_ROADS.ALARM.code

/** The caller of a push: the tenant's system (a floor session never calls an outside service; the push is the factory's act). */
function tenantSystem(caller: CommandCaller): CommandCaller {
  const context = caller.factoryContext
  if (!context || !('tenantId' in context) || !context.tenantId) throw new Error('A push needs its tenant.')
  const view = Object.create(caller) as CommandCaller & { factoryContext: CommandCaller['factoryContext'] }
  view.factoryContext = systemContext(context.tenantId, context.requestId)
  return view
}

const find = (caller: CommandCaller, road: PushRoad): Promise<{ readonly id: string; readonly narrow: boolean } | null> =>
  caller.withClient(async (db) => {
    const row = await db.integrationAccount.findFirst({ where: { provider: 'WEB_PUSH', code: PUSH_ROADS[road].code }, select: { id: true, rateLimitPerMinute: true, rateLimitBurst: true, circuitFailureThreshold: true } })
    return row ? { id: row.id, narrow: row.rateLimitPerMinute < PUSH_LIMITS.rateLimitPerMinute || row.rateLimitBurst < PUSH_LIMITS.rateLimitBurst || row.circuitFailureThreshold < PUSH_ROADS[road].circuitFailureThreshold } : null
  })

/** An account made before, with smaller numbers, gets these: once, by whichever push comes first. It never stands in the way of the push itself. */
const widened = new Set<string>()
async function widen(caller: CommandCaller, id: string, road: PushRoad): Promise<void> {
  if (widened.has(id)) return
  widened.add(id)
  try {
    await command(caller, { name: 'notifications.widenPush', input: { id } }, async (tools) => {
      const { label, circuitFailureThreshold, circuitCooldownSeconds } = PUSH_ROADS[road]
      const data = { ...PUSH_LIMITS, label, circuitFailureThreshold, circuitCooldownSeconds }
      const { count } = await tools.tx.integrationAccount.updateMany({ where: { id, OR: [{ rateLimitPerMinute: { lt: PUSH_LIMITS.rateLimitPerMinute } }, { rateLimitBurst: { lt: PUSH_LIMITS.rateLimitBurst } }, { circuitFailureThreshold: { lt: circuitFailureThreshold } }] }, data: { ...data, updatedAt: tools.now } })
      if (count > 0) tools.audit({ recordType: 'IntegrationAccount', recordId: id, companyId: null, after: data })
      return { id }
    })
  } catch {
    // The next push tries again.
    widened.delete(id)
  }
}

/** The tenant's account of this road; the first push on it makes it. */
async function accountOf(caller: CommandCaller, road: PushRoad): Promise<string> {
  const known = await find(caller, road)
  if (known?.narrow) await widen(caller, known.id, road)
  if (known) return known.id
  const { code, label, circuitFailureThreshold, circuitCooldownSeconds } = PUSH_ROADS[road]
  try {
    await command(caller, { name: 'notifications.connectPush', idempotencyKey: `${code}-account`, input: null }, async (tools) => {
      const id = newId()
      await tools.tx.integrationAccount.create({
        data: { id, companyId: null, provider: 'WEB_PUSH', code, label, mode: 'LIVE', status: 'ACTIVE', ...PUSH_LIMITS, callTimeoutMs: OPERATION.timeoutMs, circuitFailureThreshold, circuitCooldownSeconds, createdAt: tools.now, updatedAt: tools.now },
        select: { id: true },
      })
      tools.audit({ recordType: 'IntegrationAccount', recordId: id, companyId: null, after: { provider: 'WEB_PUSH', code, mode: 'LIVE', status: 'ACTIVE' } })
      return { id }
    })
  } catch (error) {
    // Two pushes at the same moment: the other one made it.
    const made = await find(caller, road)
    if (made) return made.id
    throw error
  }
  const made = await find(caller, road)
  if (!made) throw new Error('The account of the push services could not be made.')
  return made.id
}

export function gatewayPushTransport(options: { readonly gateway: Gateway | (() => Gateway); readonly adapter?: WebPushAdapter }): PushTransport {
  const adapter = options.adapter ?? webPushHttpAdapter()
  const gateway = () => (typeof options.gateway === 'function' ? options.gateway() : options.gateway)
  return {
    async send(request: PushRequest, from: CommandCaller, road: PushRoad = 'NOTICE'): Promise<number> {
      const caller = tenantSystem(from)
      const accountId = await accountOf(caller, road)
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
