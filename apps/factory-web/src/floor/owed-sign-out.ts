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

/** Where the browser keeps nothing: as long as the app is open. */
let here: OwedSignOut | null = null

export function owed(): OwedSignOut | null {
  try {
    const kept = globalThis.localStorage?.getItem(KEPT)
    return WHAT.find((what) => what === kept) ?? here
  } catch {
    return here
  }
}

export function owe(what: OwedSignOut | null): void {
  here = what
  try {
    if (what === null) globalThis.localStorage?.removeItem(KEPT)
    else globalThis.localStorage?.setItem(KEPT, what)
  } catch {
    // A browser that keeps nothing: `here` has it.
  }
}

/** The server answered, also with a no: that session is over, or was none. No answer, or one of a server in trouble: not heard. */
export const heard = (error: unknown): boolean => isApiError(error) && ['signed_out', 'step_up', 'forbidden', 'not_found', 'conflict', 'invalid'].includes(error.kind)

let saying: Promise<void> | null = null
/**
 * Says what is owed; it throws when the server did not hear it. One at a time: a second one that is still on its way when the next person signs in would take
 * their cookie away.
 */
export function settleSignOut(say: (what: OwedSignOut) => Promise<unknown>): Promise<void> {
  const what = owed()
  if (saying || what === null) return saying ?? Promise.resolve()
  saying = say(what)
    .then(
      () => owe(null),
      (error: unknown) => {
        if (!heard(error)) throw error
        owe(null)
      },
    )
    .finally(() => (saying = null))
  return saying
}
