import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { CONTACT_STEPS, CONTACT_UNTILS } from '@nexus/factory-domain/threads/designer/contact'
import { DESIGNER_PASS_KINDS, DESIGNER_PASS_STATES } from '@nexus/factory-domain/threads/designer/passes'
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH } from '@nexus/factory-domain/threads/rules'
import { notMoney } from '@nexus/factory-domain/money/marked' // pricesInWordsOk only looks like money
import { attachmentView } from '../contract'

/** The routes of the designer's contact with a customer, and of what goes through the office between them (./office-contacts.ts, ./passes.ts). Office only. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const orderType = z.enum(['SalesOrder', 'PortalOrderRequest'])
const person = output({ id: id(), name: z.string() })
const version = z.number().int().min(1)

export const contactView = output({
  contactId: id(),
  user: person,
  party: output({ id: id(), code: z.string(), name: z.string() }),
  step: z.enum(CONTACT_STEPS),
  /** Null: for all orders of the customer. */
  record: output({ type: orderType, id: id(), label: z.string() }).nullable(),
  until: z.enum(CONTACT_UNTILS),
  untilDay: day.nullable(),
  since: instant(),
  /** Who opened it. */
  by: z.string().nullable(),
})
export type ContactView = z.infer<typeof contactView>

/** GET /designer-contacts?partyId | recordType&recordId — the designers of a customer, or of one of its orders, each with their contact. */
export const contactsContract = defineContract({
  querystring: input({ partyId: id().optional(), recordType: orderType.optional(), recordId: id().optional() }),
  response: {
    200: output({
      party: output({ id: id(), code: z.string(), name: z.string() }),
      /** Every design asked on this order is approved: "until the design is approved" is no end for a contact any more. */
      designApproved: z.boolean(),
      designers: z.array(output({ user: person, /** They work on this order (or are given to this customer): a word may be passed to them. */ works: z.boolean(), /** The step that counts here. */ step: z.enum(CONTACT_STEPS), /** Of this order. */ here: contactView.nullable(), /** For all orders. */ all: contactView.nullable() })),
      mayChange: z.boolean(),
    }),
  },
})

/** GET /designer-contacts/open — every open contact the reader may change, newest first ("Stop all…"). */
export const openContactsContract = defineContract({ response: { 200: output({ contacts: z.array(contactView), capped: z.boolean() }) } })

/**
 * PUT /designer-contacts — one press of the menu: the step, for this order or all of them, until when. `replaces`: the contact this one takes the
 * place of, when the press moves it from all orders to one (ALL), or from one order to all — else both would stand. `actId` null: nothing changes.
 */
export const setContactContract = defineContract({
  body: input({ userId: id(), partyId: id(), recordType: orderType.optional(), recordId: id().optional(), step: z.enum(CONTACT_STEPS), until: z.enum(CONTACT_UNTILS).default('NO_END'), untilDay: day.nullable().default(null), replaces: z.union([z.literal('ALL'), input({ recordType: orderType, recordId: id() })]).optional() }),
  response: { 200: output({ actId: id().nullable(), step: z.enum(CONTACT_STEPS), contact: contactView.nullable() }) },
})

/** POST /designer-contacts/stop — every open contact (of one customer, of one designer, or all of them) ended at once. */
export const stopContactsContract = defineContract({
  body: input({ partyId: id().optional(), userId: id().optional() }),
  response: { 200: output({ actId: id().nullable(), stopped: z.number().int() }) },
})

/** POST /designer-contacts/acts/:actId/undo — what one press ended is open again, what it opened is ended. */
export const undoContactContract = defineContract({ params: input({ actId: id() }), response: { 200: output({ undone: z.number().int() }) } })

export const passView = output({
  id: id(),
  version,
  kind: z.enum(DESIGNER_PASS_KINDS),
  state: z.enum(DESIGNER_PASS_STATES),
  designer: person,
  /** What the designer wrote, as they wrote it. */
  words: z.string(),
  attachments: z.array(attachmentView),
  /** DESIGN: its note in the chat. SHOWN: the customer's message. */
  messageId: id().nullable(),
  /** MESSAGE, sent: the office's message it became. */
  sentMessageId: id().nullable(),
  /** SHOWN: the design the customer asks to change, and its words. */
  change: output({ requestId: id(), status: z.string(), words: z.string().nullable() }).nullable(),
  /** DESIGN, for the office: what the customer is asked with — the picture handed over (else the order's own), the order's number, its language. */
  design: output({ fileId: id().nullable(), number: z.string().nullable(), language: z.enum(['it', 'en']) }).nullable(),
  /**
   * DESIGN, sent: what became of it at the customer (a designer reads only that it is approved: a change it asks for is the office's to pass on).
   * `status` BACK: the office took the answer back. `by`: who signed, for the office. `version`: of the request, to take it back while the customer has not answered (`takeBack`).
   */
  approval: output({ requestId: id(), version: z.number().int(), status: z.string(), by: z.string().nullable(), at: instant().nullable(), takeBack: z.boolean() }).nullable(),
  at: instant(),
  moved: output({ at: instant(), by: z.string().nullable(), words: z.string().nullable(), /** The contact was stopped: it did not go. */ stopped: z.boolean() }).nullable(),
  may: output({ send: z.boolean(), decline: z.boolean(), takeBack: z.boolean(), undo: z.boolean() }),
})
export type PassView = z.infer<typeof passView>

const recordParams = input({ recordType: orderType, recordId: id() })
const passParams = input({ passId: id() })
const onePass = { 200: output({ pass: passView }) }

/** GET /threads/:recordType/:recordId/designer-passes — for the office what waits (and what was just answered); for a designer their own. */
export const passesContract = defineContract({ params: recordParams, response: { 200: output({ party: output({ id: id(), name: z.string() }).nullable(), passes: z.array(passView), /** The office: a design the customer asks to change, not passed on yet, and to whom it may be. */ changes: z.array(output({ requestId: id(), words: z.string().nullable(), at: instant(), designers: z.array(person) })) }) } })

/** POST /threads/:recordType/:recordId/designer-passes — a designer hands words over, or asks to write. */
export const handOverContract = defineContract({
  params: recordParams,
  body: input({ kind: z.enum(['MESSAGE', 'ASK']), body: z.string().max(MAX_BODY_LENGTH).default(''), attachments: z.array(id()).max(MAX_ATTACHMENTS).optional() }),
  response: { 201: output({ pass: passView }) },
})

/** POST /threads/:recordType/:recordId/designer-passes/show — the office passes the customer's message, or its change of a design, on to a designer. */
export const showContract = defineContract({
  params: recordParams,
  body: input({ userId: id(), messageId: id().optional(), approvalRequestId: id().optional() }),
  response: { 201: output({ pass: passView }) },
})

/** POST /designer-passes/:passId/send — the office's message, in its own name (`body`: its own words instead of the designer's). */
export const sendPassContract = defineContract({
  params: passParams,
  body: input({ version, body: z.string().max(MAX_BODY_LENGTH).optional(), namesNoOtherCustomer: z.boolean().optional(), sameFileOk: z.boolean().optional(), pricesInWordsOk: notMoney(z.boolean().optional()) }),
  response: onePass,
})
export const declinePassContract = defineContract({ params: passParams, body: input({ version, words: z.string().max(1000).optional() }), response: onePass })
export const movePassContract = defineContract({ params: passParams, body: input({ version }), response: onePass })
