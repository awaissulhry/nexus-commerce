import { z } from 'zod'
import { id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { SEEN_MANY_MAX } from '@nexus/factory-domain/sales/orders/seen'
import { ORDER_WAIT_KINDS, WAIT_DOORS } from '@nexus/factory-domain/sales/orders/waits'

/**
 * The shapes both order lists and both order pages share (owner round 2026-12-17, Session 3 PR 2): the message card (N32), not read
 * (N15), who chose the picture (N9) and what waits for whom (N14). The office's, the portal's and the Draft / Sent order's contracts
 * import them from here, so a door cannot drift. Nothing here is money: a row that waits carries no amount.
 */

const words = output({ it: z.string(), en: z.string() })

/** Who did it, from the reader's side: the portal names its own people, the factory's side is always "The factory". */
export const sideFace = output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() })

/**
 * A file of a Draft / Sent order as its tile reads it (B-CP-072; s3-files N11, N31): who sent it and what the reader may change on it on
 * the order's reads (absent elsewhere). od-s s.2: a measurement sheet the reader may not open is `locked`, nameless.
 */
export const requestFile = output({
  id: id(),
  lineId: id().nullable(),
  originalName: z.string().nullable(),
  kind: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.string(),
  version: z.number().int().min(1),
  createdAt: instant(),
  locked: z.boolean(),
  from: sideFace.optional(),
  canChange: output({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() }).optional(),
  /** After its confirm: the virus check still looks at it (else a file that is not there did not arrive whole, or is not safe). */
  held: z.boolean().optional(),
})

/**
 * N32: what the customer wrote when it sent the order (the message card), by the web card's rule: null when nothing was written and no
 * file came with it. `lines`: the lines in the customer's own words. Never sent (a draft): `sentAt` and `sentBy` null.
 */
export const messageCard = output({
  subject: z.string().nullable(),
  text: z.string().nullable(),
  lines: z.array(output({ seq: z.number().int(), words: z.string() })),
  sentAt: instant().nullable(),
  sentBy: sideFace.nullable(),
  files: z.array(requestFile),
}).nullable()

/** N9: who chose the order's picture and when (both null: none chosen, the first line's design is drawn). */
export const pictureSet = { pictureSetBy: sideFace.nullable(), pictureSetAt: instant().nullable() }

// ---- N14: what waits, and for whom ----------------------------------------------------------------------------------------------------

const waitRow = output({
  kind: z.enum(ORDER_WAIT_KINDS),
  /** The row's words from the reader's side. */
  label: words,
  since: instant(),
  /** Its day has passed. */
  late: z.boolean(),
  /** What the row opens: the record of that id. */
  door: output({ to: z.enum(WAIT_DOORS), id: id() }),
})
/** An order read's window: the button's number is `forYou.length` ("2 things wait for you"), the quiet one `onOther.length`. */
export const orderWaits = output({ forYou: z.array(waitRow), onOther: z.array(waitRow) })
/** A list row's two numbers: the same rows, counted. */
export const waitCounts = output({ forYou: z.number().int(), onOther: z.number().int() })

// ---- N15: not read --------------------------------------------------------------------------------------------------------------------

/** What is new on a row for the reader since they last opened it (`newMessages`: their unread messages of its chat). */
export const newsCounts = { newOrder: z.boolean(), newFiles: z.number().int(), newMessages: z.number().int() }

export const seenManyBody = input({ ids: z.array(id()).min(1).max(SEEN_MANY_MAX) })
/** How many of the records were marked (those the person sees; a preview of the portal marks none). */
export const markedAnswer = output({ marked: z.number().int() })
