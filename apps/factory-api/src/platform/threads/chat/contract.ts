import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { CHAT_KINDS, CHAT_PAGE_MAX, CHAT_RECORD_TYPES, CHAT_TABS, GROUP_ICONS, GROUP_TONES, LAST_LINE_KINDS } from '@nexus/factory-domain/threads/chat/conversations'
import { FACE_SIDES, FACE_TONES } from '@nexus/factory-domain/threads/chat/faces'
import { RECORD_TYPE } from '@nexus/factory-domain/threads/rules'
import { DELETE_FOR } from '@nexus/factory-domain/threads/chat/rules' // owr-s1-2

/**
 * The chat's routes (owr- S1 THE CHAT, owr-s1-1; LF2 plan/S1-contract.md § 1 shared shapes, § 2 routes — the web builders code
 * against these names: never renamed without the S1 lead). Times are ISO UTC; pages carry an opaque `cursor` and `nextCursor`. No
 * amount anywhere in /chat/*. A portal answer never carries the user id of a factory person not given to the brand, never a floor
 * person, never another customer's id; an office row alone names its company and customer.
 */

const words = output({ en: z.string(), it: z.string() })

/** A chat: an order (SalesOrder, or a PortalOrderRequest with no order yet), the customer's General (Party) or a group (ChatGroup). */
export const chatKeyView = output({ recordType: z.enum(CHAT_RECORD_TYPES), recordId: id() })

/** THE one face (factory-domain threads/chat/faces): office names · portal "The factory" (`hidden`) · never the floor. */
export const faceView = output({
  /** Stable in one answer: `u:<userId>` named · `factory:<n>` a hidden factory person. */
  key: z.string(),
  /** Null: a hidden factory person (the portal only). */
  userId: id().nullable(),
  /** Null: draw "The factory". */
  name: z.string().nullable(),
  side: z.enum(FACE_SIDES),
  role: words.nullable(),
  /** The portal: the factory's name for a factory face · the office: the customer's name for a customer face. */
  company: z.string().nullable(),
  /** 1–2 letters ('F' when hidden); no photos (D13). */
  letters: z.string(),
  tone: z.enum([...FACE_TONES, 'slate']),
  hidden: z.boolean(),
  /** The reader. */
  you: z.boolean(),
})

/** Facts only: the web draws the words (EN/IT). */
export const chatTitleView = output({
  /** The office: the order's or request's number · the portal: null. */
  ref: z.string().nullable(),
  /** The portal's "Your order 15"; null while not confirmed (D7). */
  customerSeq: z.number().int().nullable(),
  subject: z.string().nullable(),
  groupName: z.string().nullable(),
  /** The office only. */
  customerName: z.string().nullable(),
  /** The portal's General: "<factory> · General". */
  companyName: z.string().nullable(),
})

export const chatPictureView = z.discriminatedUnion('kind', [
  /** The web: today's pictures routes (POST /sales-orders/pictures, the portal's POST /portal/sales-orders/pictures). */
  output({ kind: z.literal('ORDER'), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: id(), fileId: id().nullable() }),
  output({ kind: z.literal('GROUP'), tone: z.enum(GROUP_TONES), icon: z.enum(GROUP_ICONS), photoFileId: id().nullable() }),
  output({ kind: z.literal('GENERAL'), letters: z.string() }),
])

export const lastLineView = output({
  messageId: id(),
  at: instant(),
  author: output({ name: z.string().nullable(), you: z.boolean(), hidden: z.boolean() }),
  kind: z.enum(LAST_LINE_KINDS),
  /** Null: deleted, or no words. */
  excerpt: z.string().nullable(),
  /** A file's name only where the reader may open it (a priced file locked: null). */
  fileName: z.string().nullable(),
})

export const conversationRowView = output({
  key: chatKeyView,
  threadId: id().nullable(),
  /** The office only (absent on the portal): the chat's company. */
  companyId: id().nullable().optional(),
  /** The office only (absent on the portal): the chat's customer. */
  party: output({ id: id(), name: z.string() }).nullable().optional(),
  kind: z.enum(CHAT_KINDS),
  title: chatTitleView,
  picture: chatPictureView,
  /** Orders only (factory-domain sales/order-life ORDER_LIFE). */
  life: output({ life: z.enum(ORDER_LIFE), note: z.enum(LIFE_NOTE_KINDS).nullable() }).nullable(),
  /** Groups only. */
  memberCount: z.number().int().nullable(),
  /** Null: "No message yet". */
  last: lastLineView.nullable(),
  /** Never quiet lines, own messages, messages hidden for the reader. */
  unread: z.number().int(),
  /** An unread message names the reader (an office note's mention or a chat mention): the @ badge. */
  mentioned: z.boolean(),
})

const conversationsQuery = input({
  tab: z.enum(CHAT_TABS).default('ALL'),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).default(CHAT_PAGE_MAX),
})
const conversationsAnswer = output({ rows: z.array(conversationRowView), nextCursor: z.string().nullable(), unreadChats: z.number().int() })

/** GET /chat/conversations (office) · GET /portal/chat/conversations (portal). */
export const conversationsContract = defineContract({ querystring: conversationsQuery, response: { 200: conversationsAnswer } })

/** GET /chat/count (office) · GET /portal/chat/count (portal): the top-bar Chat count. */
export const chatCountContract = defineContract({ response: { 200: output({ unread: z.number().int(), mentions: z.number().int(), capped: z.boolean() }) } })

// ---- the ONE people read (owr-s1-1 step 4) --------------------------------------------------------------------------------------
const chatParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })

export const chatPersonView = faceView.extend({
  /** The group's maker. */
  madeIt: z.boolean(),
  /** May be named (@) in this chat: never the reader, never a hidden face. */
  mentionable: z.boolean(),
  /** The reader may take this person out (never the group's maker, never in General). */
  mayTakeOut: z.boolean(),
})

/** GET /chat/threads/:recordType/:recordId/people (office) · GET /portal/chat/threads/:recordType/:recordId/people (portal). */
export const chatPeopleContract = defineContract({
  params: chatParams,
  response: {
    200: output({
      kind: z.enum(CHAT_KINDS),
      people: z.array(chatPersonView),
      /** General: the customer's people and the owner's pool, all of them. */
      everybody: z.boolean(),
      may: output({ addPeople: z.boolean() }),
    }),
  },
})

// ---- owr-s1-2 (S1-contract § 3): groups, the pick list ---------------------------------------------------------------------------
const groupAnswer = output({ group: output({ key: chatKeyView, version: z.number().int() }), row: conversationRowView.nullable() })
const groupFields = {
  /** 1–60 characters once trimmed (400 refusal/GROUP_NAME). */
  name: z.string().max(200),
  tone: z.enum(GROUP_TONES).optional(),
  icon: z.enum(GROUP_ICONS).optional(),
  /** From the pick list only (400 refusal/NOT_IN_PICK_LIST); the maker is in the group anyway. */
  people: z.array(id()).max(50).optional(),
}
const groupParams = input({ groupId: id() })

/** GET /chat/pick-list?partyId= (office) · GET /portal/chat/pick-list (portal): the customer's active portal people + the owner's pool. */
export const officePickListContract = defineContract({ querystring: input({ partyId: id() }), response: { 200: output({ people: z.array(faceView) }) } })
export const portalPickListContract = defineContract({ response: { 200: output({ people: z.array(faceView) }) } })
/** POST /chat/groups (office). */
export const createOfficeGroupContract = defineContract({ body: input({ partyId: id(), ...groupFields }), response: { 201: groupAnswer } })
/** POST /portal/chat/groups (portal: its own party). */
export const createPortalGroupContract = defineContract({ body: input(groupFields), response: { 201: groupAnswer } })
/** PATCH /chat/groups/:groupId · PATCH /portal/chat/groups/:groupId: at least one field; a photo = a PHOTO of this group, available. */
export const changeGroupContract = defineContract({
  params: groupParams,
  body: input({ version: z.number().int().min(1), name: z.string().max(200).optional(), tone: z.enum(GROUP_TONES).optional(), icon: z.enum(GROUP_ICONS).optional(), photoFileId: id().nullable().optional() }),
  response: { 200: groupAnswer },
})
/** DELETE /chat/groups/:groupId?version= · DELETE /portal/chat/groups/:groupId?version= → 204 (a mark: the thread and messages stay). */
export const deleteGroupContract = defineContract({ params: groupParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 204: z.null() } })
// ---- end owr-s1-2

// ---- owr-s1-2 (S1-contract § 3): the people of a chat, written ---------------------------------------------------------------------
const peopleAnswer = chatPeopleContract.response[200]
/** POST /chat/threads/:recordType/:recordId/people · portal twin: { userId } — the answer is the chat's ONE people read. */
export const addPersonContract = defineContract({ params: chatParams, body: input({ userId: id() }), response: { 200: peopleAnswer } })
/** DELETE /chat/threads/:recordType/:recordId/people/:userId · portal twin. */
export const takeOutPersonContract = defineContract({ params: input({ recordType: z.string().regex(RECORD_TYPE), recordId: id(), userId: id() }), response: { 200: peopleAnswer } })
// ---- end owr-s1-2

// ---- owr-s1-2 (S1-contract § 3): Delete for everyone / for me (R18, D1 a) -------------------------------------------------------------
/** POST /chat/messages/:messageId/delete (office: the Owner) · POST /portal/chat/messages/:messageId/delete (portal: the buyer). */
export const deleteMessageContract = defineContract({
  params: input({ messageId: id() }),
  body: input({ for: z.enum(DELETE_FOR) }),
  response: {
    200: output({
      messageId: id(),
      for: z.enum(DELETE_FOR),
      /** An OUTBOUND e-mail went out before (words: "The e-mail was sent already."); it is deleted here anyway. */
      mailed: z.boolean(),
      words: output({ en: z.string(), it: z.string() }).nullable(),
    }),
  },
})
// ---- end owr-s1-2
