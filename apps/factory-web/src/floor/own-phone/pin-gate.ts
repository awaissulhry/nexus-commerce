import { OWN_PHONE_PIN_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import type { ApiClient, BytesOptions, HttpMethod, RequestOptions } from '../../lib/api/client'
import { isApiError, issuePath } from '../../lib/api/errors'

/**
 * "Do it anyway" on a person's own phone asks their PIN (apps/factory-api auth/floor/own-phone-pin.ts): the phone keeps them signed in for
 * a whole shift, so the PIN says that it is still them. ONE place asks it for every screen: the API's 403 carries its own issue, the gate
 * opens the PIN window over the page (view/PinAsk.tsx), and after a right PIN the SAME request goes again (same body, same key: the refused
 * one wrote nothing). Left without a PIN, the page gets the refusal and nothing was done.
 */

/** This act passes a stop on an own phone: the PIN first. */
export const asksOwnPhonePin = (error: unknown): boolean => isApiError(error) && error.kind === 'step_up' && error.issues.some((issue) => issuePath(issue) === OWN_PHONE_PIN_ISSUE)

export interface PinGateSnapshot {
  readonly open: boolean
}
const CLOSED: PinGateSnapshot = Object.freeze({ open: false })
const OPEN: PinGateSnapshot = Object.freeze({ open: true })

/** The window's state; several requests that ask at once share one window and one PIN. */
export class PinGate {
  private waiting: ((ok: boolean) => void)[] = []
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): PinGateSnapshot => (this.waiting.length > 0 ? OPEN : CLOSED)
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Resolves true once the PIN was right, false when the person left the window. */
  ask(): Promise<boolean> {
    return new Promise((resolve) => {
      this.waiting.push(resolve)
      this.tell()
    })
  }

  answer(ok: boolean): void {
    const waiting = this.waiting
    this.waiting = []
    this.tell()
    for (const resolve of waiting) resolve(ok)
  }

  private tell(): void {
    for (const listener of this.listeners) listener()
  }
}

/** The floor's API client behind the gate: the same calls and answers, with the PIN asked in between where the API wants it. */
export function withPinGate(api: ApiClient, gate: PinGate): ApiClient {
  const behind = <T>(call: () => Promise<T>): Promise<T> =>
    call().catch(async (error: unknown) => {
      if (!asksOwnPhonePin(error) || !(await gate.ask())) throw error
      return call()
    })
  return {
    request<T>(method: HttpMethod, path: string, options?: RequestOptions<T>) {
      return behind(() => api.request(method, path, options))
    },
    get<T>(path: string, options?: RequestOptions<T>) {
      return behind(() => api.get(path, options))
    },
    post<T>(path: string, options?: RequestOptions<T>) {
      return behind(() => api.post(path, options))
    },
    bytes(path: string, options?: BytesOptions) {
      return api.bytes(path, options)
    },
  }
}
