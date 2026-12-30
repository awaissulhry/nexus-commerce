import { said } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { readFactoryVariables } from '../../../env'
import { processGateway } from '../../gateway/service'
import { officeQuietNow, type OfficeQuiet } from './quiet'
import { gatewayPushTransport } from './transport'
import { vapidProblem, type PushRequest, type VapidKeys } from './web-push'

/**
 * The process's push runtime (B-W2b-385; PLT-140): the server's VAPID keys (the environment's secrets, never a table) and the
 * transport that hands a request to the push service.
 *
 *   staging, production   ./transport.ts: every push one gateway call of the tenant's WEB_PUSH account (adapters/web-push), so it has
 *                         its limits, its kill switch and its line in the ledger. Without the three FACTORY_VAPID_… values nothing is
 *                         sent, and push says that it is not switched on (`unavailable`): nothing pretends to reach a phone.
 *   local, test           the FAKE push service: a mailbox in memory that records each request exactly as the push service would get
 *                         it (encrypted, signed) and answers 201, or what a test tells it. No message leaves the machine.
 *
 * The office's phones are quiet at night and on days off (`quiet`, ./quiet.ts).
 */

/** ALARM: a call for help. It has a way of its own, which no notice can fill, pause or break. */
export type PushRoad = 'ALARM' | 'NOTICE'

export interface PushTransport {
  /** Hands one request to the push service, for the tenant of `from`; the HTTP status it answered, 0: not reached. */
  send(request: PushRequest, from: CommandCaller, road?: PushRoad): Promise<number>
}

/** The FAKE push service (local and test only): every request kept in memory; answers 201 unless told otherwise per endpoint. */
export class FakePushService implements PushTransport {
  readonly sent: PushRequest[] = []
  private readonly answers = new Map<string, number>()

  /** The status this endpoint answers from now on (404 or 410: the subscription is gone; 500: a failure). */
  answer(endpoint: string, status: number): void {
    this.answers.set(endpoint, status)
  }

  async send(request: PushRequest): Promise<number> {
    const status = this.answers.get(request.endpoint) ?? 201
    if (status >= 200 && status < 300) this.sent.push(request)
    return status
  }
}

export interface PushRuntime {
  /** The VAPID keys, or null with why push is not available (the screen holds "Turn on push" with it). */
  readonly vapid: VapidKeys | null
  readonly transport: PushTransport | null
  /** Why push cannot be used here, in words; null: it can. */
  readonly unavailable: string | null
  /** Is the phone of an office person of this company left alone now (night, a day off)? */
  readonly quiet: OfficeQuiet
}

/** Only tests leave the quiet hours out (they run at any hour of the day). */
const NEVER_QUIET: OfficeQuiet = async () => false

export function createPushRuntime(options: { readonly vapid: VapidKeys | null; readonly transport: PushTransport | null; readonly quiet?: OfficeQuiet }): PushRuntime {
  const keyProblem = options.vapid ? vapidProblem(options.vapid) : said('Notices and alarms on phones are not switched on yet: the server has no keys for them (FACTORY_VAPID_PUBLIC_KEY, FACTORY_VAPID_PRIVATE_KEY, FACTORY_VAPID_SUBJECT).', 'Gli avvisi e gli allarmi sui telefoni non sono ancora accesi: il server non ha le loro chiavi. Chiedi a chi gestisce il server.')
  const unavailable = keyProblem ?? (options.transport ? null : said('Notices and alarms on phones are not switched on yet: this server has no way to the push services.', 'Gli avvisi e gli allarmi sui telefoni non sono ancora accesi: questo server non arriva ai servizi push.'))
  return Object.freeze({ vapid: keyProblem ? null : options.vapid, transport: options.transport, unavailable, quiet: options.quiet ?? NEVER_QUIET })
}

let configured: PushRuntime | undefined
let fromEnv: PushRuntime | undefined

/** Tests: the runtime to use (undefined: the environment's again). */
export function usePush(runtime: PushRuntime | undefined): void {
  configured = runtime
}

/**
 * The environment's runtime. Only its own variables are read (env.ts readFactoryVariables: apps/factory-api/.env and the
 * process, FACTORY_ only): the API, the worker and the scheduler validated the whole configuration at boot already, and a test
 * process that runs a fan-out without the rest of it (no Redis URL) gets push "not available" instead of a crash. The VAPID
 * keys are checked by createPushRuntime (a pair whose halves belong together, and a subject).
 */
export function processPush(): PushRuntime {
  if (configured) return configured
  if (!fromEnv) {
    const env = readFactoryVariables()
    const local = env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test'
    const vapid = env.FACTORY_VAPID_PUBLIC_KEY && env.FACTORY_VAPID_PRIVATE_KEY && env.FACTORY_VAPID_SUBJECT ? { publicKey: env.FACTORY_VAPID_PUBLIC_KEY, privateKey: env.FACTORY_VAPID_PRIVATE_KEY, subject: env.FACTORY_VAPID_SUBJECT } : null
    fromEnv = createPushRuntime({ vapid, transport: local ? new FakePushService() : gatewayPushTransport({ gateway: processGateway }), quiet: officeQuietNow })
  }
  return fromEnv
}
