import { newIdempotencyKey } from '../api/client'
import type { HandRequest } from './requests'

/**
 * S5 N25 — one act, one key. A hand act whose answer was lost (the network went while it was on its way) is sent again with the SAME
 * Idempotency-Key, so the server gives its first answer and nothing is done twice. Any answer, a yes or a no, ends the act; another
 * body to the same address (another person, another reason, a newer version) is another act and takes a new key.
 *
 * One for each window: what is done after it was closed is a new act.
 */
export class ActKeys {
  private readonly lost = new Map<string, { readonly body: string; readonly key: string }>()

  keyed<T>(request: HandRequest<T>): HandRequest<T> & { readonly idempotencyKey: string } {
    const before = this.lost.get(request.path)
    return { ...request, idempotencyKey: before?.body === bodyOf(request) ? before.key : newIdempotencyKey() }
  }

  /** `lost`: no answer came back for this request (as `keyed` made it). */
  answered(request: HandRequest<unknown> & { readonly idempotencyKey: string }, lost: boolean): void {
    if (lost) this.lost.set(request.path, { body: bodyOf(request), key: request.idempotencyKey })
    else this.lost.delete(request.path)
  }
}

const bodyOf = (request: HandRequest<unknown>): string => JSON.stringify(request.body ?? {})
