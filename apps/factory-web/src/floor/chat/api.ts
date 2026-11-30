import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { uploadTo } from '../basket/help/api'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owr-s5-3 (lane owr-, S5; plan § 1 "Floor chat", D13; R1 C14) — the floor chat's calls, on owr-s5-1's server
 * (`A/platform/threads/floor/contract.ts`, routes in `A/modules/production/floornotes/`). This web's own zod: only what the page reads
 * is required; an unknown face reads as the nameless floor, an unknown kind as words, so a new value never breaks the page.
 *
 *   state      GET  /floor/chat/state                      { on }: the site's FLOOR_CHAT gate (never refused)
 *   list       GET  /floor/chat                            "Floor · everybody" first, then the baskets; NO unread (the device's own)
 *   messages   GET  /floor/chat/:key/messages?after=       oldest first; no `after`: the newest page (`more`: older ones exist)
 *   post       POST /floor/chat/:key/messages              { clientEventId, text?, fileIds?, mention?, occurredAt? } — a resend of
 *                                                          the same clientEventId is the same message (the device's waiting texts)
 *   files      POST /floor/chat/:key/files (+ /:fileId/complete): a photo (image/…) or a voice message (audio/…, ≤ 120 s)
 * Every route but the state asks the gate first: 409 `gate/FLOOR_CHAT` (a conflict without a rule's code) reads as "off".
 * Nothing here carries a price, a customer's name or a person's id (the server's wall; the page renders only these fields).
 */

export const EVERYBODY = 'everybody'

export const FLOOR_FACES = ['YOU', 'OFFICE', 'WORKER', 'FLOOR'] as const
export type FloorFace = (typeof FLOOR_FACES)[number]
export const MENTIONS = ['DESIGNER', 'TEAM_LEADER'] as const
export type Mention = (typeof MENTIONS)[number]
export const MESSAGE_KINDS = ['TEXT', 'PHOTO', 'VOICE'] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]

const face = z.enum(FLOOR_FACES).catch('FLOOR')
const mention = z.enum(MENTIONS).nullable().catch(null)
const kind = z.enum(MESSAGE_KINDS).catch('TEXT')
const name = z.string().nullable().catch(null)

export const stateSchema = z.object({ on: z.boolean() })

const lastSchema = z.object({ face, name, kind, text: z.string().catch(''), mention, erased: z.boolean().catch(false), at: z.string() })
const pictureSchema = z.object({ fileId: z.string(), src: z.string(), expiresAt: z.string().nullable().catch(null) })

export const chatRowSchema = z.object({
  key: z.string(),
  kind: z.enum(['EVERYBODY', 'BASKET']),
  /** The basket's code; null for "Floor · everybody". */
  title: z.string().nullable(),
  /** The customer's CODE · what the basket is; null for "Floor · everybody". */
  sub: z.string().nullable(),
  basketId: z.string().nullable(),
  picture: pictureSchema.nullable().catch(null),
  last: lastSchema.nullable().catch(null),
  lastAt: z.string().nullable(),
})
export const listSchema = z.object({ chats: z.array(chatRowSchema) })

/** A photo or a voice message: `src` a short link (60 s) only for a checked file, else null (the held tile); `expiresAt` its end. */
const fileSchema = z.object({ id: z.string(), kind: z.enum(['PHOTO', 'AUDIO']), src: z.string().nullable().catch(null), expiresAt: z.string().nullable().catch(null) })
const quoteSchema = z.object({ id: z.string(), face, name, kind, text: z.string().catch(''), erased: z.boolean().catch(false) })

export const messageSchema = z.object({
  id: z.string(),
  at: z.string(),
  face,
  name,
  kind,
  text: z.string().catch(''),
  cut: z.boolean().catch(false),
  files: z.array(fileSchema).catch([]),
  quote: quoteSchema.nullable().catch(null),
  mention,
  erased: z.boolean().catch(false),
})
export const messagesSchema = z.object({ key: z.string(), messages: z.array(messageSchema), more: z.boolean().catch(false) })

const postSchema = z.object({ key: z.string(), messageId: z.string(), at: z.string(), ask: z.object({ existing: z.boolean() }).nullable().catch(null) })

export type ChatState = z.infer<typeof stateSchema>
export type FloorChatRow = z.infer<typeof chatRowSchema>
export type FloorChatList = z.infer<typeof listSchema>
export type FloorChatFile = z.infer<typeof fileSchema>
export type FloorMessage = z.infer<typeof messageSchema>
export type FloorMessages = z.infer<typeof messagesSchema>
export type Posted = z.infer<typeof postSchema>

export const readChatState = (api: ApiClient): Promise<TaskOutcome<ChatState>> => floorRead(api, '/floor/chat/state', { schema: stateSchema })

export const readChatList = (api: ApiClient): Promise<TaskOutcome<FloorChatList>> => floorRead(api, '/floor/chat', { schema: listSchema })

/** One chat's messages: the newest page, or (`after`) what came since that message. */
export const readChatMessages = (api: ApiClient, key: string, after?: string | null): Promise<TaskOutcome<FloorMessages>> =>
  floorRead(api, `/floor/chat/${seg(key)}/messages`, { query: after ? { after } : {}, schema: messagesSchema })

export interface PostBody {
  /** The device's own id for the message: the same id on a resend (`crypto.randomUUID()` fits CLIENT_SCAN_ID). */
  readonly clientEventId: string
  readonly text?: string
  readonly fileIds?: readonly string[]
  readonly mention?: Mention
  /** When it was written (a waiting text keeps its own time). */
  readonly occurredAt?: string
}

/** What a post sends: only the fields given (an empty text is left out). */
export function postBodyOf(body: PostBody): Record<string, unknown> {
  const text = body.text?.trim() ?? ''
  return {
    clientEventId: body.clientEventId,
    ...(text ? { text } : {}),
    ...(body.fileIds && body.fileIds.length > 0 ? { fileIds: [...body.fileIds] } : {}),
    ...(body.mention ? { mention: body.mention } : {}),
    ...(body.occurredAt ? { occurredAt: body.occurredAt } : {}),
  }
}

/** One message; the Idempotency-Key is the message's own id, so a lost answer and a resend are one message. */
export const postChatMessage = (api: ApiClient, key: string, body: PostBody): Promise<TaskOutcome<Posted>> =>
  floorWrite(api, 'POST', `/floor/chat/${seg(key)}/messages`, { body: postBodyOf(body), schema: postSchema, idempotencyKey: body.clientEventId })

/** A photo or a voice message up to the chat's own record (announce, PUT to the store, complete): today's floornotes pattern. */
export const uploadChatFile = (api: ApiClient, key: string, file: Blob, fileName: string, durationSeconds?: number) => uploadTo(api, `/floor/chat/${seg(key)}/files`, file, fileName, durationSeconds)

/** A read refused by the gate (409 `gate/FLOOR_CHAT`: a conflict with no rule's code). */
export const gateClosed = (outcome: TaskOutcome<unknown>): boolean => !outcome.ok && outcome.problem.kind === 'conflict'
