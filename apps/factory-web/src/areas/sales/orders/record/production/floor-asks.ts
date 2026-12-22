import { z } from 'zod'
import { browserAddress } from '../../../../../lib/api/browser-address' // owr-s2-16: the ask's picture through /api
import { ASK_TO_KINDS, FLOOR_ASK_CODES } from '@nexus/factory-domain/production/baskets/signals'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import type { DepartmentTone } from '../../../../../lib/department/model'
import type { Phrase } from '../../model'
import type { Part } from '../record-model'

/**
 * owr-s2-9w G1 (walk 88; prototype fplus.js:176-180 askCustBtns + fansModal, rec.js:463 Problems & holds) — a worker's question passed
 * to the customer, without a screen. The server's WRITTEN contract is `apps/factory-api/src/modules/sales/orders/walk-gaps-contract.ts`
 * (owr-s2-9 server half, #2313); this file is its web mirror (read with `.catch` where a later field may be absent) and the row's rules:
 *
 *   the row     "<basket> asks the designer: Logo missing" · the state chip (Asked yellow · Works on it blue · With the customer violet)
 *   its door    may.askCustomer → "Ask the customer" (acts at once) · may.giveAnswer → "Give the answer to the floor…" (the window)
 *               — the server says who may (sales on the order, or the designer on it); anybody else reads the row without a door
 *   the window  "The customer's answer": the ask, "What did the customer answer?", one line to the floor (at most the call's own
 *               resolution note: CALL_LIMITS.resolutionNote)
 *
 * Walls (the server's, said here so the screen never adds one back): the customer's chat gets ONE factory message — never a worker, a
 * basket number or who asked; the basket's NAME ("B-0001J2", owr-s5-38 — never its card code "BN-…") is the office's (the row and the
 * window only). Not for an "access" ask (the server
 * lists the five ask codes only). No price anywhere.
 */

export const FLOOR_ASK_STATES = ['ASKED', 'TAKEN', 'WITH_CUSTOMER'] as const
export type FloorAskState = (typeof FLOOR_ASK_STATES)[number]

export const floorAskSchema = z.object({
  callId: z.string(),
  typeCode: z.enum(FLOOR_ASK_CODES),
  to: z.enum(ASK_TO_KINDS),
  since: z.string(),
  state: z.enum(FLOOR_ASK_STATES),
  /** The basket's NAME ("B-0001J2"; the server's basketNameOfCode, owr-s5-38), never its card code — the field keeps its old key. */
  basketCode: z.string().nullable(),
  about: z.string().nullable().catch(null),
  customerAskedAt: z.string().nullable().catch(null),
  may: z.object({ askCustomer: z.boolean(), giveAnswer: z.boolean() }).catch({ askCustomer: false, giveAnswer: false }),
  // owr-s2-16 (owr-s2-9c #2353; prototype fplus.js:177 basketPic): the ask's piece picture — the line's colour picture (files.read), its
  // small preview's address through this app's /api when it is a local path; null or absent: no picture (the card draws without it).
  picture: z
    .object({ fileId: z.string(), contentType: z.string(), small: z.object({ url: z.string().transform(browserAddress), expiresAt: z.string() }).nullable() })
    .nullable()
    .optional()
    .catch(null),
  // owr-s3-asks (N14 item 3): what the customer replied in the order's chat to this question (null or absent: no reply yet).
  customerReply: z.object({ messageId: z.string(), text: z.string(), at: z.string() }).nullable().optional().catch(null),
  /** A question to the designer that no designer sees (none is on the order): whom this person may put on it with one press. */
  noDesigner: z.object({ giveTo: z.array(z.object({ id: z.string(), name: z.string() })) }).nullable().optional().catch(null),
})
export type FloorAsk = z.infer<typeof floorAskSchema>

export const floorAsksSchema = z.object({ asks: z.array(floorAskSchema) })
export const askCustomerAnswerSchema = z.object({ ask: floorAskSchema, messageId: z.string() })
export const customerAnswerSchema = z.object({ callId: z.string(), done: z.literal(true) })

/** The design's chip tones (core.js ASK_STATE + fplus.js:50): open yellow, taken blue, with the customer violet. */
export const FLOOR_ASK_TONE: Readonly<Record<FloorAskState, DepartmentTone>> = Object.freeze({ ASKED: 'yellow', TAKEN: 'blue', WITH_CUSTOMER: 'violet' })

/** The ONE door of a row: Ask the customer, Give the answer to the floor…, or none (the server's `may`). */
export function floorAskDoorOf(ask: Pick<FloorAsk, 'state' | 'may'>): 'ask' | 'answer' | null {
  if (ask.state === 'WITH_CUSTOMER') return ask.may.giveAnswer ? 'answer' : null
  return ask.may.askCustomer ? 'ask' : null
}

/** The longest answer the floor reads (the call's own resolution note). */
export const ANSWER_MAX = CALL_LIMITS.resolutionNote

/** Why the typed answer cannot go yet (the window's own words), or null. */
export function answerProblemOf(text: string): 'empty' | 'long' | null {
  const typed = text.trim()
  if (typed === '') return 'empty'
  if (typed.length > ANSWER_MAX) return 'long'
  return null
}

/** The list with one ask as the server answered it (Ask the customer: the row turns "With the customer"). */
export const withAsk = (asks: readonly FloorAsk[], ask: FloorAsk): FloorAsk[] => asks.map((entry) => (entry.callId === ask.callId ? ask : entry))
/** The list without an ask (Give the answer to the floor: the call is done, it is no longer open). */
export const withoutAsk = (asks: readonly FloorAsk[], callId: string): FloorAsk[] => asks.filter((entry) => entry.callId !== callId)

/** The answer window while it is open: the ask, what is typed, its sending and the server's refusal in the page's words. */
export interface FloorAnswering {
  readonly ask: FloorAsk
  readonly text: string
  readonly sending: boolean
  readonly problem: Phrase | null
}

/** What Problems & holds draws of the floor's asks (use-floor-asks holds it); null on the model: not read here. */
export interface FloorAsksModel {
  readonly asks: Part<readonly FloorAsk[]>
  /** The ask whose "Ask the customer" is on its way (its button waits). */
  readonly busy: string | null
  readonly answering: FloorAnswering | null
  /**
   * owr-s2-f3 (row 5; P rec.js:507 `faskDone`): "Done — tell the worker" open on a designer's ask (the design desk's own act, answerAsk:
   * production.calls.answer) — the ask, the one line the worker reads (optional), its sending and a refusal; absent / null: closed.
   */
  readonly done?: FloorAnswering | null
}

export interface FloorAsksActions {
  readonly onAskCustomer: (callId: string) => void
  readonly onAnswerOpen: (callId: string) => void
  readonly onAnswerText: (text: string) => void
  readonly onAnswerSend: () => void
  readonly onAnswerClose: () => void
  readonly onRetry: () => void
  /** Puts this designer on the order: the question is theirs from then on. */
  readonly onGiveDesigner?: (person: { readonly id: string; readonly name: string }) => void
  // ---- owr-s2-f3 (row 5): Done — tell the worker… from the order's waiting list (optional: the design desk's window has its own) ----
  readonly onDoneOpen?: (callId: string) => void
  readonly onDoneText?: (text: string) => void
  readonly onDoneSend?: () => void
  readonly onDoneClose?: () => void
}
