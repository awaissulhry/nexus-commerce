import { UNDO_NOTICE_WAIT_MS } from '../portal/notifications/undo-wait'
import { APPROVAL_DECISIONS, APPROVAL_KINDS, type ApprovalDecision, type ApprovalKind } from './kinds'

/**
 * An answer that waits: a customer says yes to a design (or "not yet, change this") in its portal, and can take it back for some seconds.
 * The wait is on the server, so a closed tab loses nothing and the factory hears it once, when it is final.
 *
 *   the button    Undo stands HOLD_SHOWN_MS (the page's usual ten seconds)
 *   the server    waits a little longer (HOLD_MS), so a press in the last second still finds the answer waiting
 *   taking back   while it WAITS, also when the worker is late: an answer is final only when it became one
 *
 * The database holds the cap (a minute) and the one waiting answer of a request.
 */

/** How long the Undo stands on the page. */
export const HOLD_SHOWN_MS = 10_000
/** How long the server waits before the answer is final: as every notice with an Undo. */
export const HOLD_MS = UNDO_NOTICE_WAIT_MS
/** The database's cap. */
export const HOLD_CAP_MS = 60_000
/** At most so many answers in one press ("Yes to these 4"). */
export const HOLD_MANY = 50

/**
 * The answers that go with one press, signed with the name the person is signed in with. A concession and a signature are the law's own:
 * their window asks for the typed name, and their answer goes at once.
 */
export const HELD_KINDS: readonly ApprovalKind[] = Object.freeze(APPROVAL_KINDS.filter((kind) => kind !== 'CONCESSION' && kind !== 'SIGNATURE'))
export const isHeldKind = (kind: string): boolean => (HELD_KINDS as readonly string[]).includes(kind)

export const HOLD_STATES = ['WAITING', 'GIVEN', 'TAKEN_BACK', 'REFUSED'] as const
export type HoldState = (typeof HOLD_STATES)[number]

export const finalAtOf = (now: Date): Date => new Date(now.getTime() + HOLD_MS)

/** How long the worker still waits for it (0: now), at most the cap; a time it cannot read is never waited for. */
export function holdWaitMs(finalAt: unknown, now: Date): number {
  const at = typeof finalAt === 'string' ? Date.parse(finalAt) : finalAt instanceof Date ? finalAt.getTime() : Number.NaN
  return Number.isFinite(at) ? Math.min(HOLD_CAP_MS, Math.max(0, at - now.getTime())) : 0
}

/** Until when the page shows Undo for it; null: no longer. */
export function undoShownUntil(hold: { readonly state: HoldState; readonly finalAt: Date }, now: Date): Date | null {
  if (hold.state !== 'WAITING') return null
  const until = new Date(hold.finalAt.getTime() - (HOLD_MS - HOLD_SHOWN_MS))
  return until.getTime() > now.getTime() ? until : null
}

/** How many whole seconds the page still shows Undo for it, counted by the server: the customer's clock is never asked. Null: no longer. */
export function undoSecondsOf(hold: { readonly state: HoldState; readonly finalAt: Date }, now: Date): number | null {
  const until = undoShownUntil(hold, now)
  return until === null ? null : Math.max(1, Math.round((until.getTime() - now.getTime()) / 1000))
}

/** Why a kept answer could not become the answer: the person reads it in the bell. */
export const HOLD_LOST = ['WITHDRAWN', 'CHANGED', 'ANSWERED', 'NO_RIGHT'] as const
export type HoldLost = (typeof HOLD_LOST)[number]
/** From what the request is now: taken back by the factory; answered by somebody else first; else it changed since it was read. */
export function holdLostOf(request: { readonly status: string } | null, mayStill: boolean): HoldLost {
  if (request === null || request.status === 'WITHDRAWN' || request.status === 'EXPIRED') return 'WITHDRAWN'
  if (request.status !== 'OPEN') return 'ANSWERED'
  return mayStill ? 'CHANGED' : 'NO_RIGHT'
}

export const isDecision = (value: unknown): value is ApprovalDecision => (APPROVAL_DECISIONS as readonly unknown[]).includes(value)

export const HOLD_REFUSALS = Object.freeze({
  /** Another answer to the same request waits already (a second tab, a colleague). */
  WAITS_ALREADY: Object.freeze({ it: 'C’è già una risposta: potete annullarla per qualche secondo.', en: 'There is an answer already. You can undo it for some seconds.' }),
  /** A colleague's answer: its own person takes it back, or the customer's admin. `{name}`: who gave it. */
  NOT_YOURS: Object.freeze({ it: 'È la risposta di {name}: può annullarla {name} o il vostro amministratore.', en: 'This is the answer of {name}: {name} or your admin can undo it.' }),
  /** The factory wants to decide for the customer in the same seconds. */
  ANSWERING: Object.freeze({ it: 'Il cliente sta rispondendo adesso. Riprovate tra qualche secondo.', en: 'The customer is answering just now. Try again in some seconds.' }),
  /** Too late: it is the answer now. */
  FINAL: Object.freeze({ it: 'La fabbrica ha già ricevuto la risposta. Scrivetele in chat, se volete cambiarla.', en: 'The factory has your answer already. Write to it in the chat to change it.' }),
  /** Another file stands in the question than the one on the screen: nobody said yes to it. */
  FILES_CHANGED: Object.freeze({ it: 'L’immagine è cambiata mentre guardavate. Guardatela di nuovo, poi rispondete.', en: 'The picture changed while you looked. Look at it again, then answer.' }),
  /** The law asks for a typed name: its own window. */
  OWN_WINDOW: Object.freeze({ it: 'Per questa richiesta serve la vostra firma: apritela.', en: 'This one needs your signature. Open it.' }),
})
export type HoldRefusal = keyof typeof HOLD_REFUSALS
