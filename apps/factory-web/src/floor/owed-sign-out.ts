import { isApiError } from '../lib/api/errors'

/**
 * A sign-out that the server did not hear. The screen signs a person out whatever the network does; but the server kept the session, and the browser its
 * cookie. So the next time the page was loaded, the tablet was that person again, without a PIN, and whoever stood there worked under their name; and until
 * then nobody else could sign in. Now the sign-out is OWED until the server has heard it:
 *
 *   kept     one word on the device, never whose it was: also when the app is closed in the same moment
 *   said     as soon as the network is there; and before anybody signs in, or it would end the wrong session
 *   until then a page that is loaded opens as nobody
 */
export type OwedSignOut = 'sign-out' | 'leave' | 'end'

const KEPT = 'nexus-floor-sign-out-owed'
const WHAT: readonly OwedSignOut[] = ['sign-out', 'leave', 'end']

/** Only where the browser keeps nothing. Else another tab that has said it already would be said again here, with the cookie of whoever came after. */
let here: OwedSignOut | null = null

export function owed(): OwedSignOut | null {
  try {
    const kept = globalThis.localStorage.getItem(KEPT)
    return WHAT.find((what) => what === kept) ?? here
  } catch {
    return here
  }
}

export function owe(what: OwedSignOut | null): void {
  here = null
  try {
    if (what === null) globalThis.localStorage.removeItem(KEPT)
    else globalThis.localStorage.setItem(KEPT, what)
  } catch {
    here = what
  }
}

/**
 * What is still owed after this answer. Only "nobody is signed in" is an end of it. Every other no may come from something between the device and the server
 * (a tunnel, a guest Wi-Fi), or ended nothing: taken for an end, the person would be in again.
 */
function owedAfter(what: OwedSignOut, error: unknown): OwedSignOut | null {
  if (!isApiError(error)) return what
  if (error.kind === 'signed_out') return null
  // There is no crew any more to leave or to end: the plain sign-out ends whatever is left.
  return error.kind === 'conflict' ? 'sign-out' : what
}

/** Notes what this answer leaves. Nothing new is not written again: another tab may have said it meanwhile, and the next person may be in. */
export function answered(what: OwedSignOut, error: unknown): OwedSignOut | null {
  const left = owedAfter(what, error)
  if (left !== what) owe(left)
  return left
}

let saying: Promise<void> | null = null
/**
 * Says what is owed; it throws when the server did not hear it. One at a time: a second one that is still on its way when the next person signs in would take
 * their cookie away.
 */
export function settleSignOut(say: (what: OwedSignOut) => Promise<unknown>): Promise<void> {
  const first = owed()
  if (saying || first === null) return saying ?? Promise.resolve()
  const run = async (what: OwedSignOut): Promise<void> => {
    try {
      await say(what)
      owe(null)
    } catch (error) {
      const left = answered(what, error)
      if (left === null) return
      if (left !== what) return run(left)
      throw error
    }
  }
  saying = run(first).finally(() => (saying = null))
  return saying
}
