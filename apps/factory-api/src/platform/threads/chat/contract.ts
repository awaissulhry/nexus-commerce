import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { CHAT_KINDS, CHAT_PAGE_MAX, CHAT_RECORD_TYPES, CHAT_TABS, GROUP_ICONS, GROUP_TONES, LAST_LINE_KINDS } from '@nexus/factory-domain/threads/chat/conversations'
import { FACE_SIDES, FACE_TONES } from '@nexus/factory-domain/threads/chat/faces'
import { RECORD_TYPE } from '@nexus/factory-domain/threads/rules'
// ---- owr-s1-3 (server B): the routes of search, voice, small previews, profiles and "For the floor" (the block at the end).
import { FILE_KIND_WORDS } from '@nexus/factory-domain/threads/chat/conversations'
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH } from '@nexus/factory-domain/threads/rules'
import { presignedView } from '../../files/contract'
import { attachmentView, messageView } from '../contract'
// ---- end owr-s1-3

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

// ---- owr-s1-3 (S1 THE CHAT, server B; LF2 plan/S1-contract.md § 4): search across chats, voice messages, small previews, the chat's and a
// person's profile, "For the floor". The shapes above are the ONE shapes (faces, titles, pictures, rows); no amount anywhere.

// s3.1 search across chats
export const SEARCH_KINDS = ['ALL', 'PHOTO', 'FILE', 'VOICE', 'MENTIONS'] as const
export type SearchKind = (typeof SEARCH_KINDS)[number]

export const searchQuery = input({
  /** The words (2–100 letters; 1 letter is no word: then a kind or a person must be picked, else 400 refusal/SEARCH_EMPTY). */
  q: z.string().max(100).optional(),
  kind: z.enum(SEARCH_KINDS).default('ALL'),
  /** A Face.key of the "From anybody" list (`u:<id>`, `factory:<n>`: whoever the reader sees as "The factory", `c:<hash>`: a mail sender). */
  from: z.string().max(80).optional(),
  /** '<recordType>:<recordId>': search in one chat. */
  chat: z.string().max(120).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).default(CHAT_PAGE_MAX),
})
export type SearchQuery = z.infer<typeof searchQuery>

export const searchHitView = output({
  key: chatKeyView,
  title: chatTitleView,
  picture: chatPictureView,
  message: output({
    id: id(),
    at: instant(),
    author: faceView,
    kind: z.enum(['TEXT', ...FILE_KIND_WORDS]),
    /** At most 160 characters around the words (the start of the text without words). */
    excerpt: z.string(),
    /** The file the hit is about (a locked one has no name); null: a message of words. */
    file: attachmentView.nullable(),
  }),
})

/** GET /chat/search (office) · GET /portal/chat/search (portal). */
export const searchContract = defineContract({
  querystring: searchQuery,
  response: {
    200: output({
      /** Chats whose title facts hold the words (≤ 10); [] when `chat` is set or no words were typed. */
      chats: z.array(conversationRowView),
      hits: z.array(searchHitView),
      /** The people who wrote in scope ("From anybody"); hidden faces are one "The factory". */
      from: z.array(faceView),
      nextCursor: z.string().nullable(),
      /** The 500-thread cap cut the scope. */
      capped: z.boolean(),
    }),
  },
})

// s3.3 voice messages + small previews
export const VOICE_CONTENT_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav'] as const
/** The largest voice message (the files module's AUDIO limit, 10 MiB). */
export const VOICE_MAX_BYTES = 10 * 1_048_576

/** POST /chat/threads/:recordType/:recordId/voice (office). */
export const voiceContract = defineContract({
  params: chatParams,
  body: input({
    originalName: z.string().trim().min(1).max(255),
    contentType: z.enum(VOICE_CONTENT_TYPES),
    sizeBytes: z.number().int().min(1).max(VOICE_MAX_BYTES),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** The announced length, for the 120 s check only: never stored, never answered (400 refusal/VOICE_TOO_LONG over 120). */
    durationSeconds: z.number().positive(),
    /** OFFICE: an office note's voice; PARTNER: a voice for the customer (shared with the chat's party only). */
    audience: z.enum(['OFFICE', 'PARTNER']),
  }),
  response: {
    201: output({
      file: output({ id: id(), kind: z.literal('AUDIO'), originalName: z.string(), sizeBytes: z.number().int(), status: z.string() }),
      upload: presignedView,
    }),
  },
})

export const THUMBNAIL_IDS_MAX = 60
/** POST /chat/thumbnails (office) · POST /portal/chat/thumbnails (portal). */
export const thumbnailsContract = defineContract({
  body: input({ fileIds: z.array(id()).min(1).max(THUMBNAIL_IDS_MAX) }),
  response: {
    200: output({
      /** One per asked id, in order: null = locked, not a picture, no small preview yet, or not the reader's. */
      items: z.array(output({ fileId: id(), url: z.string().nullable(), expiresAt: instant().nullable() })),
    }),
  },
})

// s3.4 the chat's and a person's profile
export const MEDIA_KINDS = FILE_KIND_WORDS
export type MediaKind = (typeof MEDIA_KINDS)[number]

/** GET /chat/threads/:recordType/:recordId/info (office) · GET /portal/chat/threads/:recordType/:recordId/info (portal). */
export const chatInfoContract = defineContract({
  params: chatParams,
  response: {
    200: output({
      kind: z.enum(CHAT_KINDS),
      title: chatTitleView,
      picture: chatPictureView,
      life: output({ life: z.enum(ORDER_LIFE), note: z.enum(LIFE_NOTE_KINDS).nullable() }).nullable(),
      memberCount: z.number().int().nullable(),
      /** A group's version (the edit-conflict guard of PATCH …/groups/:groupId); null for every other chat. */
      version: z.number().int().nullable(),
      /** The office only: the chat's customer; null on the portal. */
      party: output({ id: id(), name: z.string() }).nullable(),
      counts: output({ photos: z.number().int(), files: z.number().int(), voice: z.number().int() }),
      madeBy: faceView.nullable(),
      /** Office, an order only: some basket of it has its problem flag on; null for every other case. */
      problem: z.boolean().nullable(),
      may: output({ rename: z.boolean(), picture: z.boolean(), delete: z.boolean(), addPeople: z.boolean(), openOrder: z.boolean() }),
    }),
  },
})

/** GET /chat/threads/:recordType/:recordId/media?kind= (office) · portal twin. */
export const chatMediaContract = defineContract({
  params: chatParams,
  querystring: input({ kind: z.enum(MEDIA_KINDS), cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).default(CHAT_PAGE_MAX) }),
  response: { 200: output({ items: z.array(output({ messageId: id(), at: instant(), author: faceView, file: attachmentView })), nextCursor: z.string().nullable() }) },
})

/** GET /chat/people/:personKey (office) · GET /portal/chat/people/:personKey (portal). */
export const personProfileContract = defineContract({
  params: input({ personKey: z.string().min(3).max(80) }),
  response: { 200: output({ face: faceView, chats: z.array(conversationRowView), mayFindMessages: z.boolean() }) },
})

// s3.5 "For the floor"
/** POST /chat/threads/SalesOrder/:recordId/floor-notes (office). */
export const floorNoteContract = defineContract({
  params: input({ recordId: id() }),
  body: input({
    body: z.string().max(MAX_BODY_LENGTH),
    /** The work order the note is for; needed when the order has several open work orders (400 refusal/PICK_WORK_ORDER). */
    workOrderId: id().optional(),
    /** Files of THAT work order (uploaded with POST /files, recordType WorkOrder). */
    attachments: z.array(id()).max(MAX_ATTACHMENTS).optional(),
    /** A floor note of that work order it answers. */
    replyToMessageId: id().optional(),
  }),
  response: { 201: output({ workOrderId: id(), message: messageView }) },
})
// ---- end owr-s1-3
