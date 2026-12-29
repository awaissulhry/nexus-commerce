/**
 * W1-BGF (the W1 browser stages' repair): where the floor app's gate sends a signed-in person who is on the sign-in page — the
 * worker notice when it is due, else where the welcome cards ended (the job they opened) or the person's landing — or null to
 * stay. A move the tablet took back (FloorMoves: the server did not answer in time, the frame says so) is tried again once its
 * words have gone, so a slow server never leaves a signed-in person on the badge screen.
 */
export function leaveSignIn(input: {
  readonly noticeDue: boolean
  readonly arriving: boolean
  readonly pendingSwitch: boolean
  readonly crewStep: boolean
  readonly moveHeld: boolean
  readonly arrivalTo: string | null
  readonly landing: string
  readonly notice: string
}): string | null {
  if (input.pendingSwitch || input.crewStep) return null
  if (input.noticeDue) return input.notice
  if (input.arriving || input.moveHeld) return null
  return input.arrivalTo ?? input.landing
}

/** A page that a touched notice opens, and the PIN stood before it: this long it is where the sign-in ends. Later the person comes for something else. */
const ASKED_MS = 10 * 60_000
export interface AskedPage {
  readonly path: string
  readonly at: number
}

/**
 * The own phone of who called for a person hurt rings when nobody comes, and a touch opens the page of the accident (factory-domain calls/caller-ring). The phone
 * lay there, so its person may be signed out: the page that this load asked for is kept while they type the PIN. Only on a person's own phone: on a
 * tablet the next one is somebody else.
 */
export const askedPage = (input: { readonly firstLook: boolean; readonly ownPhone: boolean; readonly pathname: string; readonly incident: string }, now: number): AskedPage | null =>
  input.firstLook && input.ownPhone && input.pathname === input.incident ? { path: input.pathname, at: now } : null
export const stillAsked = (asked: AskedPage | null, now: number): string | null => (asked !== null && now - asked.at < ASKED_MS ? asked.path : null)

/**
 * owr-s5-n2 (look17b, "seen, not counted" (1); W/floor/FloorApp.tsx's gate sent a due worker notice only when leaving sign-in: a reload or
 * a typed address right after sign-in opened the home or a basket page without it) — the gate's look at a signed-in person on a page LOAD,
 * once per load: the worker notice when it is due, from any floor page but the notice itself and sign-in (sign-in has its own way out,
 * leaveSignIn above). `to`: where to go (null: stay); `settled`: the load's look is over — no notice due, the notice reached, or sign-in —
 * so a person who leaves the notice for Home unread is not sent back before the next load (never a loop). A move the tablet took back
 * (FloorMoves) waits while its words show, then goes again, as leaveSignIn does.
 */
export function noticeOnLoad(input: { readonly noticeDue: boolean; readonly pathname: string; readonly moveHeld: boolean; readonly notice: string; readonly signIn: string }): { readonly to: string | null; readonly settled: boolean } {
  if (input.pathname === input.notice || input.pathname === input.signIn || !input.noticeDue) return { to: null, settled: true }
  if (input.moveHeld) return { to: null, settled: false }
  return { to: input.notice, settled: false }
}
