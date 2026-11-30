import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { MAX_ATTACHMENTS, MAX_BODY_LENGTH, RECORD_TYPE } from '@nexus/factory-domain/threads/rules'
import { presignedView } from '../../files/contract'
import { attachmentView, messageView } from '../contract'

/**
 * owr-s1-3 (owr- S1 "the chat", server B; LF2 plan.md § 1 group 2; S1-contract § 1 + § 4 — the names there are final): the routes
 * of search across chats, the chat's voice messages, small previews, chat and person profiles and "For the floor".
 *
 * The shared shapes (Face, ChatTitle, ChatPicture, LastLine, ConversationRow) are S1-contract § 1's, server A's in owr-s1-1's
 * `th/chat/contract.ts`. Both PRs are built at the same time, so this file defines them as the contract says (a second new
 * `contract.ts` would not merge cleanly): after owr-s1-1 lands, the lead points these routes at server A's shapes and drops the
 * copies below (they are marked "S1-contract § 1").
 */

/** The record types a chat is (S1-contract § 0 ChatKey): an order, its Draft/Sent request, General (the party), a group. */
export const CHAT_RECORD_TYPES = ['SalesOrder', 'PortalOrderRequest', 'Party', 'ChatGroup'] as const
export type ChatRecordType = (typeof CHAT_RECORD_TYPES)[number]
export const isChatRecordType = (type: string): type is ChatRecordType => (CHAT_RECORD_TYPES as readonly string[]).includes(type)

// ---- S1-contract § 1 (server A's shapes; copies until owr-s1-1 lands) ------------------------------------------------------------
export const FACE_TONES = ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red', 'slate'] as const
export type FaceTone = (typeof FACE_TONES)[number]
export const GROUP_TONES = ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red'] as const
export const GROUP_ICONS = ['users', 'msg', 'layers', 'image', 'package', 'flag', 'tag', 'factory'] as const

/** THE ONE face rule (S1-contract § 1 Face): office names · portal "The factory" (hidden) · never the floor. */
export const faceView = output({
  key: z.string(),
  userId: id().nullable(),
  name: z.string().nullable(),
  side: z.enum(['FACTORY', 'CUSTOMER']),
  role: output({ en: z.string(), it: z.string() }).nullable(),
  company: z.string().nullable(),
  letters: z.string(),
  tone: z.enum(FACE_TONES),
  hidden: z.boolean(),
  you: z.boolean(),
})
export type FaceView = z.infer<typeof faceView>

export const chatKeyView = output({ recordType: z.enum(CHAT_RECORD_TYPES), recordId: id() })
export type ChatKeyView = z.infer<typeof chatKeyView>

/** Facts only: the web draws the words (S1-contract § 1 ChatTitle). */
export const chatTitleView = output({
  ref: z.string().nullable(),
  customerSeq: z.number().int().nullable(),
  subject: z.string().nullable(),
  groupName: z.string().nullable(),
  customerName: z.string().nullable(),
  companyName: z.string().nullable(),
})
export type ChatTitleView = z.infer<typeof chatTitleView>

export const chatPictureView = z.discriminatedUnion('kind', [
  output({ kind: z.literal('ORDER'), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: id(), fileId: id().nullable() }),
  output({ kind: z.literal('GROUP'), tone: z.enum(GROUP_TONES), icon: z.enum(GROUP_ICONS), photoFileId: id().nullable() }),
  output({ kind: z.literal('GENERAL'), letters: z.string() }),
])
export type ChatPictureView = z.infer<typeof chatPictureView>

export const lifeView = output({ life: z.enum(ORDER_LIFE), note: z.enum(LIFE_NOTE_KINDS).nullable() })

export const lastLineView = output({
  messageId: id(),
  at: instant(),
  author: output({ name: z.string().nullable(), you: z.boolean(), hidden: z.boolean() }),
  kind: z.enum(['TEXT', 'PHOTO', 'FILE', 'VOICE', 'SYSTEM', 'DELETED']),
  excerpt: z.string().nullable(),
  fileName: z.string().nullable(),
})

export const conversationRowView = output({
  key: chatKeyView,
  threadId: id().nullable(),
  /** Office only (absent on the portal). */
  companyId: id().nullable().optional(),
  /** Office only (absent on the portal). */
  party: output({ id: id(), name: z.string() }).nullable().optional(),
  kind: z.enum(['ORDER', 'GENERAL', 'GROUP']),
  title: chatTitleView,
  picture: chatPictureView,
  life: lifeView.nullable(),
  memberCount: z.number().int().nullable(),
  last: lastLineView.nullable(),
  unread: z.number().int(),
  mentioned: z.boolean(),
})
export type ConversationRowView = z.infer<typeof conversationRowView>
// ---- end S1-contract § 1 copies ---------------------------------------------------------------------------------------------------

const recordParams = input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() })

// ---- s3.1 search across chats (S1-contract § 4) ---------------------------------------------------------------------------------
export const SEARCH_KINDS = ['ALL', 'PHOTO', 'FILE', 'VOICE', 'MENTIONS'] as const
export type SearchKind = (typeof SEARCH_KINDS)[number]
export const HIT_KINDS = ['TEXT', 'PHOTO', 'FILE', 'VOICE'] as const

export const searchQuery = input({
  /** The words (2–100 letters; 1 letter is no word: then a kind or a person must be picked, else 400 refusal/SEARCH_EMPTY). */
  q: z.string().max(100).optional(),
  kind: z.enum(SEARCH_KINDS).default('ALL'),
  /** A Face.key of the "From anybody" list. */
  from: z.string().max(80).optional(),
  /** '<recordType>:<recordId>': search in one chat. */
  chat: z.string().max(120).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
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
    kind: z.enum(HIT_KINDS),
    /** At most 160 characters around the words (the start of the text without words). */
    excerpt: z.string(),
    /** The file the hit is about (a locked one has no name); null: a message of words. */
    file: attachmentView.nullable(),
  }),
})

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

// ---- s3.3 voice messages + small previews -------------------------------------------------------------------------------------
export const VOICE_CONTENT_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav'] as const
/** The largest voice message (the files module's AUDIO limit, 10 MiB). */
export const VOICE_MAX_BYTES = 10 * 1_048_576

export const voiceContract = defineContract({
  params: recordParams,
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
export const thumbnailsContract = defineContract({
  body: input({ fileIds: z.array(id()).min(1).max(THUMBNAIL_IDS_MAX) }),
  response: {
    200: output({
      /** One per asked id, in order: null = locked, not a picture, no small preview yet, or not the reader's. */
      items: z.array(output({ fileId: id(), url: z.string().nullable(), expiresAt: instant().nullable() })),
    }),
  },
})

// ---- s3.4 chat and person profiles ---------------------------------------------------------------------------------------------
export const MEDIA_KINDS = ['PHOTO', 'FILE', 'VOICE'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export const chatInfoContract = defineContract({
  params: recordParams,
  response: {
    200: output({
      kind: z.enum(['ORDER', 'GENERAL', 'GROUP']),
      title: chatTitleView,
      picture: chatPictureView,
      life: lifeView.nullable(),
      memberCount: z.number().int().nullable(),
      counts: output({ photos: z.number().int(), files: z.number().int(), voice: z.number().int() }),
      madeBy: faceView.nullable(),
      /** Office, an order only: some basket of it has its problem flag on; null for every other case. */
      problem: z.boolean().nullable(),
      may: output({ rename: z.boolean(), picture: z.boolean(), delete: z.boolean(), addPeople: z.boolean(), openOrder: z.boolean() }),
    }),
  },
})

export const chatMediaContract = defineContract({
  params: recordParams,
  querystring: input({ kind: z.enum(MEDIA_KINDS), cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(50) }),
  response: { 200: output({ items: z.array(output({ messageId: id(), at: instant(), author: faceView, file: attachmentView })), nextCursor: z.string().nullable() }) },
})

export const personProfileContract = defineContract({
  params: input({ personKey: z.string().min(3).max(80) }),
  response: { 200: output({ face: faceView, chats: z.array(conversationRowView), mayFindMessages: z.boolean() }) },
})

// ---- s3.5 "For the floor" -----------------------------------------------------------------------------------------------------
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
