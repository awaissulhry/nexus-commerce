import { endpointProblem } from '@nexus/factory-domain/notifications/preferences/push'
import { ProviderError, type GatewayCall } from '../../platform/gateway/gateway'
import type { PushRequest } from '../../platform/notifications/push/web-push'

/**
 * The push services of the browsers (LIVE and SANDBOX accounts of provider WEB_PUSH; RFC 8030): one POST of an encrypted, signed message
 * (platform/notifications/push/web-push.ts) to the address the phone's own browser gave. Runs only inside a gateway call, whose signal
 * ends it at the account's timeout. It answers the push service's HTTP status:
 *
 *   2xx        it took the message. That is not yet "the phone rang".
 *   404, 410   it does not know the phone any more: an answer about this one phone, not a fault of the service
 *   else       a ProviderError: a 429 or a 5xx may pass later (the gateway tries again), any other does not (a wrong key, too long)
 *
 * It posts to the known push services only, whatever an address says (`endpointProblem`), and follows no redirect. The address is a
 * secret of the phone (who has it can send to it), so an error and the ledger name only its host. The transport is `fetch`, replaceable
 * for tests: no test reaches the network.
 */

export interface WebPushAdapter {
  send(call: GatewayCall, request: PushRequest): Promise<number>
}

export function webPushHttpAdapter(options: { readonly fetch?: typeof fetch } = {}): WebPushAdapter {
  const post = options.fetch ?? ((input, init) => fetch(input, init))
  return Object.freeze({
    async send(call: GatewayCall, request: PushRequest): Promise<number> {
      if (call.account.mode === 'FAKE') throw new ProviderError('A FAKE account never sends to a real push service.', { retryable: false })
      const problem = endpointProblem(request.endpoint)
      if (problem) throw new ProviderError(problem, { retryable: false })
      const service = new URL(request.endpoint).hostname
      let response: Response
      try {
        // A copy: the body's own bytes, never the pool a Buffer may share.
        response = await post(request.endpoint, { method: 'POST', headers: { ...request.headers }, body: Uint8Array.from(request.body), redirect: 'error', signal: call.signal })
      } catch (error) {
        // The browser's or Node's own message can hold the whole address: only the host is said.
        throw new ProviderError(`${service} was not reached (${(error as Error)?.name ?? 'Error'}).`)
      }
      await response.body?.cancel().catch(() => undefined)
      call.answer({ httpStatus: response.status })
      if (response.ok || response.status === 404 || response.status === 410) return response.status
      const wait = Number(response.headers.get('retry-after'))
      throw new ProviderError(`${service} answered HTTP ${response.status}.`, { httpStatus: response.status, ...(Number.isFinite(wait) && wait > 0 ? { retryAfterMs: wait * 1_000 } : {}) })
    },
  } satisfies WebPushAdapter)
}
