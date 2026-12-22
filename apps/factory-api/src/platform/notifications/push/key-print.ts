import { createHash } from 'node:crypto'
import type { Log } from '../../../core/queue'
import { processPush } from './service'

/**
 * The fingerprint of the server's own push key: enough to see that two are not the same, never the key. Every address a phone gave was made for
 * ONE key: with another one the push service refuses every push to it until the phone's page was opened once.
 */
export const keyPrintOf = (publicKey: string): string => createHash('sha256').update(publicKey).digest('base64url').slice(0, 22)

const ROLES = ['api', 'worker', 'scheduler'] as const
export type PushKeyRole = (typeof ROLES)[number]
const NONE = 'none'
/** The others start a little later or earlier, and may still be the ones of before: they are asked after this. */
const ASK_AFTER_MS = 90_000
const KEPT_SECONDS = 7 * 86_400

interface Kept {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>
  mget(keys: string[]): Promise<(string | null)[]>
}

/**
 * The API, the worker and the scheduler each read their own keys: a phone turns its alarm on at the API, and the worker and the scheduler ring it.
 * When one of them has another key, or none, no phone rings and nothing else says so. Each writes its fingerprint down when it starts, and warns
 * when another one's differs. It never stops a start.
 */
export async function comparePushKeys(redis: Kept, prefix: string, role: PushKeyRole, own: string | null): Promise<readonly PushKeyRole[]> {
  const at = (of: PushKeyRole) => `${prefix}:push-key:${of}`
  const mine = own ?? NONE
  await redis.set(at(role), mine, 'EX', KEPT_SECONDS)
  const others = ROLES.filter((of) => of !== role)
  const said = await redis.mget(others.map(at))
  return others.filter((_, index) => said[index] !== null && said[index] !== undefined && said[index] !== mine)
}

export function watchPushKeys(options: { readonly redis: Kept; readonly prefix: string; readonly role: PushKeyRole; readonly log: Log }): void {
  const look = async () => {
    try {
      const { vapid, unavailable } = processPush()
      const differ = await comparePushKeys(options.redis, options.prefix, options.role, vapid && unavailable === null ? keyPrintOf(vapid.publicKey) : null)
      if (differ.length > 0) options.log.warn({ role: options.role, differ }, 'the push keys (FACTORY_VAPID_...) of this service are not those of the others: phones will not ring')
    } catch (error) {
      options.log.warn({ err: error }, 'the push keys of the services could not be compared')
    }
  }
  void look()
  setTimeout(() => void look(), ASK_AFTER_MS).unref()
}
