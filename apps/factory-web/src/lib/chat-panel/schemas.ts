import { z } from 'zod'
import { CONTACT_STEPS } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall

/**
 * owr-s1-4 — the chat's answers as the contract names them (design/order-workflow-rest-2026-11-29/plan/S1-contract.md § 1–4; names exact).
 * The office and the portal read the same shapes (the portal's rows carry no `companyId` and no `party`). Fields the server may add
 * later are optional, so an older API never breaks the panel. Zod only: no call, no React.
 */

export const CHAT_RECORD_TYPES = ['SalesOrder', 'PortalOrderRequest', 'Party', 'ChatGroup'] as const
export const GROUP_TONES = ['blue', 'emerald', 'orange', 'pink', 'violet', 'cyan', 'yellow', 'red'] as const
export const GROUP_ICONS = ['users', 'msg', 'layers', 'image', 'package', 'flag', 'tag', 'factory'] as const
export const FACE_TONES = [...GROUP_TONES, 'slate'] as const
export const LAST_KINDS = ['TEXT', 'PHOTO', 'FILE', 'VOICE', 'SYSTEM', 'DELETED'] as const

const words = z.object({ en: z.string(), it: z.string() })

export const chatKeySchema = z.object({ recordType: z.enum(CHAT_RECORD_TYPES), recordId: z.string() })

/** THE ONE face rule: office names · portal "The factory" (`name` null, `hidden`) · never the floor. */
export const faceSchema = z.object({
  key: z.string(),
  userId: z.string().nullable(),
  name: z.string().nullable(),
  side: z.enum(['FACTORY', 'CUSTOMER']),
  role: words.nullable().catch(null),
  company: z.string().nullable().catch(null),
  letters: z.string(),
  tone: z.enum(FACE_TONES).catch('slate'),
  hidden: z.boolean(),
  you: z.boolean(),
})

/** Facts only: the web draws the words (EN / IT). */
export const chatTitleSchema = z.object({
  ref: z.string().nullable().catch(null),
  customerSeq: z.number().nullable().catch(null),
  subject: z.string().nullable().catch(null),
  groupName: z.string().nullable().catch(null),
  customerName: z.string().nullable().catch(null),
  companyName: z.string().nullable().catch(null),
})

export const chatPictureSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ORDER'), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.string(), fileId: z.string().nullable().catch(null) }),
  z.object({ kind: z.literal('GROUP'), tone: z.enum(GROUP_TONES).catch('blue'), icon: z.enum(GROUP_ICONS).catch('users'), photoFileId: z.string().nullable().catch(null) }),
  z.object({ kind: z.literal('GENERAL'), letters: z.string() }),
])

export const lastLineSchema = z.object({
  messageId: z.string(),
  at: z.string(),
  author: z.object({ name: z.string().nullable(), you: z.boolean(), hidden: z.boolean() }),
  kind: z.enum(LAST_KINDS),
  excerpt: z.string().nullable(),
  fileName: z.string().nullable().catch(null),
  // How many photos the last message brought, and a voice message's length.
  files: z.number().int().optional().catch(undefined),
  seconds: z.number().optional().catch(undefined),
  // owr-s1-c4b (finish audit CHAT row 5): the last line is a quiet line — its key, args, who (name + you), whom, line (else absent).
  event: z
    .object({
      key: z.string(),
      args: z.record(z.string(), z.union([z.string(), z.number()])),
      count: z.number().int().min(1),
      who: z.object({ name: z.string(), you: z.boolean() }).nullable().optional(),
      whom: z.object({ name: z.string().nullable(), you: z.boolean().optional(), hidden: z.boolean().optional() }).nullable().optional(),
      line: z.object({ words: z.string(), pieces: z.number().int() }).nullable().optional(),
    })
    .nullable()
    .optional()
    .catch(undefined),
})

export const conversationRowSchema = z.object({
  key: chatKeySchema,
  threadId: z.string().nullable(),
  /** Office only (absent on the portal). */
  companyId: z.string().nullable().optional(),
  party: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  kind: z.enum(['ORDER', 'GENERAL', 'GROUP']),
  title: chatTitleSchema,
  picture: chatPictureSchema,
  life: z.object({ life: z.string(), note: z.string().nullable() }).nullable().catch(null),
  memberCount: z.number().nullable().catch(null),
  last: lastLineSchema.nullable(),
  unread: z.number().catch(0),
  mentioned: z.boolean().optional().catch(false),
})

export const conversationsSchema = z.object({ rows: z.array(conversationRowSchema), nextCursor: z.string().nullable(), unreadChats: z.number().catch(0) })
export const chatCountSchema = z.object({ unread: z.number(), mentions: z.number().catch(0), capped: z.boolean().catch(false) })

export const peopleSchema = z.object({
  kind: z.enum(['ORDER', 'GROUP', 'GENERAL']),
  people: z.array(faceSchema.extend({ madeIt: z.boolean(), mentionable: z.boolean(), mayTakeOut: z.boolean(), /* the designer's wall (the office's read, a factory designer's row): their contact with this chat's customer */ contact: z.enum(CONTACT_STEPS).optional().catch(undefined) })),
  everybody: z.boolean(),
  may: z.object({ addPeople: z.boolean() }),
  /** Session 5 N23: a chat the office opened with the floor; the order as THIS reader knows it (null: all orders). Absent: any other chat. */
  floorChat: z.object({ orderRef: z.string().nullable() }).optional().catch(undefined),
})
export const pickListSchema = z.object({ people: z.array(faceSchema) })
export const groupAnswerSchema = z.object({ group: z.object({ key: chatKeySchema, version: z.number() }), row: conversationRowSchema })
export const deleteAnswerSchema = z.object({ messageId: z.string(), for: z.enum(['EVERYONE', 'ME']), mailed: z.boolean(), words: words.nullable() })

/** AttachmentView (th/contract.ts:76): read loosely here — the thread's own parts draw a file. */
const attachmentSchema = z.object({ id: z.string() }).passthrough()

export const searchSchema = z.object({
  chats: z.array(conversationRowSchema),
  hits: z.array(
    z.object({
      key: chatKeySchema,
      title: chatTitleSchema,
      picture: chatPictureSchema,
      message: z.object({ id: z.string(), at: z.string(), author: faceSchema, kind: z.enum(['TEXT', 'PHOTO', 'FILE', 'VOICE']), excerpt: z.string(), file: attachmentSchema.nullable() }),
    }),
  ),
  from: z.array(faceSchema),
  nextCursor: z.string().nullable(),
  capped: z.boolean().catch(false),
})
export const thumbnailsSchema = z.object({ items: z.array(z.object({ fileId: z.string(), url: z.string().nullable(), expiresAt: z.string().nullable() })) })
export const infoSchema = z.object({
  kind: z.enum(['ORDER', 'GROUP', 'GENERAL']),
  title: chatTitleSchema,
  picture: chatPictureSchema,
  life: z.object({ life: z.string(), note: z.string().nullable() }).nullable().catch(null),
  memberCount: z.number().nullable().catch(null),
  counts: z.object({ photos: z.number(), files: z.number(), voice: z.number() }),
  madeBy: faceSchema.nullable(),
  problem: z.boolean().nullable().catch(null),
  /** S1-contract § info (added 2026-11-30): a group's version for rename / picture / delete; null for any other chat. */
  version: z.number().nullable().optional().catch(null),
  /** Office only: the chat's party (the pick list's `?partyId=`); null on the portal. */
  party: z.object({ id: z.string(), name: z.string() }).nullable().optional().catch(null),
  /** Who may open this chat without being put into it: what they do, never their names; on the portal the factory is one yes or no. */
  alsoReads: z.object({ office: z.array(words), officeReads: z.boolean(), customer: z.array(words) }).optional().catch(undefined),
  /** owr-s1-9 (S1-contract § info, added 2026-11-30): the messages of the chat the reader may read — the group delete window's "{n} messages". */
  messageCount: z.number().nullable().optional().catch(null),
  may: z.object({ rename: z.boolean(), picture: z.boolean(), delete: z.boolean(), addPeople: z.boolean(), openOrder: z.boolean() }),
})
export const mediaSchema = z.object({ items: z.array(z.object({ messageId: z.string(), at: z.string(), author: faceSchema, file: attachmentSchema })), nextCursor: z.string().nullable() })
export const personSchema = z.object({ face: faceSchema, chats: z.array(conversationRowSchema), mayFindMessages: z.boolean() })
/** The office New group's Customer select: today's parties list (fa/modules/parties/contract.ts:36), read for its names only. */
export const customersSchema = z.object({ parties: z.array(z.object({ id: z.string(), legalName: z.string(), tradeName: z.string().nullable().catch(null) }).passthrough()) })
