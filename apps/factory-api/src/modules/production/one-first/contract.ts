import { z } from 'zod'
import { defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { FIRST_ANSWERS, FIRST_NOTE_MAX, FIRST_PIECE_STATES, OLD_PIECE } from '@nexus/factory-domain/production/one-first/rules'
import { printAndStartContract } from '../print-start/contract'

/** "Make one first": one piece of an order, the customer's answer, and the rest in one press. No money anywhere. */

const orderParams = input({ orderId: id() })
const pieceParams = input({ pieceId: id() })
const words = output({ en: z.string(), it: z.string() })

const openLine = output({
  salesOrderLineId: id(),
  label: z.string(),
  sizes: z.array(output({ size: z.string(), open: z.number().int() })),
  /** The pieces still to make that a first piece of it speaks for: of its product in its colour, all lines. */
  speaksFor: z.number().int(),
})

const piece = output({
  id: id(),
  version: z.number().int(),
  state: z.enum(FIRST_PIECE_STATES),
  /** MAKING: on the floor; WAITS: made, the customer did not answer; YES, CHANGE: the answer; null: the rest is started. */
  step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGE']).nullable(),
  salesOrderLineId: id(),
  /** "JKT-01 BLK". */
  label: z.string(),
  size: z.string(),
  workOrder: output({ id: id(), number: z.string() }),
  basket: output({ bundleId: id(), name: z.string() }).nullable(),
  /** The customer's words, as the office heard them. */
  note: z.string().nullable(),
  /** They said yes to another version than the order takes now: which, and what changed; null: the yes counts. */
  other: words.nullable(),
  /** What to ask when they say yes: is this piece changed to the version the order takes now? null: nothing to ask. */
  ask: words.nullable(),
  /** Its work was cancelled: nobody makes it any more. */
  lost: z.boolean(),
  /** Another one may be made first in its place. `counts`: this one is one of the order whatever the person says, and why; null: they choose. */
  another: output({ may: z.boolean(), counts: z.enum(['WITH_CUSTOMER', 'WORK_OVER']).nullable(), /** What it can be: the lines it speaks for. */ lines: z.array(openLine) }),
  startedAt: instant(),
  answeredAt: instant().nullable(),
  /** Nobody worked on it yet: it can be taken back. */
  mayTakeBack: z.boolean(),
})

export const oneFirstContract = defineContract({
  params: orderParams,
  response: {
    200: output({
      order: output({ id: id(), number: z.string(), version: z.number().int() }),
      /** The one that needs a person first; null: none is made first. */
      piece: piece.nullable(),
      /** All of them: one of each product in each colour. */
      pieces: z.array(piece),
      /** The lines without one, with their pieces still to make: what one can be picked from. */
      lines: z.array(openLine),
      /** Why no piece can be made first now; null: it can. */
      refusal: words.nullable(),
      may: output({ start: z.boolean(), answer: z.boolean() }),
    }),
  },
})

export const makeOneFirstContract = defineContract({
  params: orderParams,
  body: input({ salesOrderLineId: id(), size: z.string().trim().min(1).max(40), version: z.number().int().min(1).optional(), /** In place of the piece that is there: it is not for the customer (its work is cancelled), or it counts as one of the order. */ another: input({ pieceId: id(), old: z.enum(OLD_PIECE) }).optional(), override: overrideField().optional() }),
  response: { 201: output({ piece: output({ id: id(), version: z.number().int() }), workOrder: output({ id: id(), number: z.string() }), basket: output({ bundleId: id(), name: z.string() }).nullable(), version: z.number().int() }) },
})

export const answerFirstContract = defineContract({
  params: pieceParams,
  body: input({ version: z.number().int().min(1), answer: z.enum(FIRST_ANSWERS), /** SAID_YES: this piece was changed to the version the order takes now; asked when the two are different. */ changed: z.boolean().optional(), note: z.string().trim().min(1).max(FIRST_NOTE_MAX).optional(), override: overrideField().optional() }),
  response: { 200: output({ piece: output({ id: id(), version: z.number().int(), state: z.enum(FIRST_PIECE_STATES) }) }) },
})

export const takeBackFirstContract = defineContract({
  params: pieceParams,
  body: input({}),
  response: { 200: output({ piece: output({ id: id(), version: z.number().int(), state: z.enum(FIRST_PIECE_STATES) }) }) },
})

/** What "Print and start the work" takes and answers: the rest is that print. */
export const makeTheRestContract = defineContract({ params: orderParams, body: printAndStartContract.body.extend({ /** Also what still waits for the customer's yes: the answer asks why. */ withoutYes: z.boolean().optional() }), response: printAndStartContract.response })
