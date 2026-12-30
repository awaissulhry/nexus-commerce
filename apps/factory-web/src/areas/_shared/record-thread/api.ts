import { nowOrderSchema, talkBeforeSchema } from '../../../lib/record-thread/talk/model'
import { withAnyway } from '../../../lib/window-shell/ask-anyway'
import { z } from 'zod'
import { oksSchema } from '../../../lib/record-thread/oks'
import { CONTACT_STEPS } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall
import { CHAT_WAIT_PROBLEMS, CHAT_WAIT_STATES } from '@nexus/factory-domain/threads/chat/waiting'
import { ABOUT_KINDS } from '../../../lib/record-thread/composer/model'
import { browserAddress } from '../../../lib/api/browser-address' // F-OP-126: a store address through the browser's path
import type { ApiClient } from '../../../lib/api/client'
import { attachmentSchema, messageSchema, presignedSchema, threadSchema, type RecordKey } from '../../../record-panels/api'
import { CHECK_WARNINGS, RECIPIENT_KINDS, type SendCheck } from '../../../lib/record-thread/send-check/model'
import { floorSiteFor, visibilityTo } from '../../../lib/record-thread/files-view/model' // owr-s1-20: S2's ONE floor-site rule (owr-s2-38)
import type { FileAudience } from '../../../record-panels/model'

/**
 * The office thread's own calls (B-TH-212), beside the record panels' (record-panels/api.ts: emails, files, people, timeline,
 * uploads, status), through the ONE client. Each answer is checked against the shape the thread reads. Writes carry the caller's
 * Idempotency-Key, so "Retry" after a lost answer sends the SAME key and never posts twice (T3-F13).
 */

const enc = encodeURIComponent
export const threadPath = (record: RecordKey) => `/threads/${enc(record.type)}/${enc(record.id)}`

/** A page of messages (the top of the list as the person scrolls up; the API allows up to 200), newest first. */
export const THREAD_PAGE = 50
// pt-w1 W1.4: a jump's page and its limit (JUMP_PAGE 200, JUMP_LIMIT 1000) live with the jump both doors run (lib/record-thread/jump.ts).

// ---- B-TH-229: the reader's own reading (B-TH-027) and the office head — who answers, what waits (B-TH-028)
export const readingSchema = z.object({ lastReadMessageId: z.string().nullable(), newCount: z.number().int(), firstNewMessageId: z.string().nullable() })
export type Reading = z.infer<typeof readingSchema>
const ownerSchema = z.object({ id: z.string(), name: z.string(), active: z.boolean(), source: z.enum(['SET', 'ASSIGNEE', 'SUPERVISOR', 'MAKER']) })
export const headSchema = z.object({
  owner: ownerSchema.nullable(),
  waiting: z.object({ on: z.enum(['US', 'CUSTOMER']), since: z.string(), workingMinutes: z.number().int(), calendar: z.boolean(), amber: z.boolean(), thresholdDays: z.number().int() }).nullable(),
})
export type ThreadHead = z.infer<typeof headSchema>
// ---- end B-TH-229

// ---- B-TH-255 (B-TH-079; T3-F14, T3-F15, T4-F10): the office read's depth — a message erased after a privacy request, an inbound mail's
// files not kept (never a signature logo), and the mail for this conversation that waits for a person. Codes stay strings here (an
// unknown one is said plainly, never a failed read): the card and the feed name each in words.
const skippedSchema = z.object({ name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), reason: z.string() })
export const officeMessageSchema = messageSchema.extend({
  // owr-s1-c2 (S5's look18 N10): the thread the message is on — an order chat also shows its work orders' floor notes, and a read mark
  // names a message of the order's OWN thread only (else the server answers 400).
  threadId: z.string().optional(),
  erased: z.boolean().optional(),
  // ---- owr-s1-5 (S1-contract § 3–4; owr-s1-2 / -3): deleted for everyone (`deleted.at`; the owner's `byName` and `deletedText`, D1 a), a floor
  // note of the order's work order (`withFloor=true`), the writer's profile key. Optional: an older API never breaks the read.
  deleted: z.object({ at: z.string(), byName: z.string().nullable().optional() }).nullable().optional().catch(undefined),
  deletedText: z.string().nullable().optional().catch(undefined),
  floor: z.object({ workOrderId: z.string(), workOrderNumber: z.string(), basketCode: z.string().nullable(), open: z.boolean().optional() /* it still takes a note for the floor */ }).nullable().optional().catch(undefined),
  authorFaceKey: z.string().nullable().optional().catch(undefined),
  oks: oksSchema.optional().catch(undefined), // "OK" and "Later" with one tap
  seen: z.boolean().optional().catch(undefined), // somebody of the customer opened the chat since
  floorKind: z.enum(['UPDATE', 'QUESTION']).nullable().optional().catch(undefined), // session 5 N24: what a floor post is
  skippedAttachments: z.array(skippedSchema).optional(),
  // F-SA-265 (B-SA-061): office only — the part of its order the message is about (null: none, or a work order out of the reader's reach).
  about: z.object({ kind: z.string(), id: z.string() }).nullable().optional(),
  // tw- W2.2 (tw-s part 7; B7, Z2): office only — an INBOUND email's headers and sender checks (null: no mail row). The verdicts stay
  // strings here (an unknown one is "not checked", never a failed read): the Email details window says each in words.
  mail: z
    .object({
      from: z.object({ address: z.string().nullable(), name: z.string().nullable() }),
      to: z.array(z.string()),
      cc: z.array(z.string()),
      subject: z.string().nullable(),
      verdicts: z.object({ spf: z.string(), dkim: z.string(), dmarc: z.string() }),
    })
    .nullable()
    .optional(),
  /** Office only: a mail that one of us put in by hand, and who. */
  broughtBy: z.object({ id: z.string(), name: z.string().nullable() }).optional().catch(undefined),
  // owb-f1d (server po2.3 + f1b): a quiet line's key, args and grouped count, and — office feed only — who made the change (null: the side).
  // owr-s1-4 (look r10, walk 110; S1-contract § 1): a line's quiet line also answers the line's words and pieces (office feed only, no price).
  event: z.object({ key: z.string(), args: z.record(z.string(), z.union([z.string(), z.number()])), count: z.number().int().min(1), who: z.string().nullable().optional(), whoId: z.string().nullable().optional().catch(undefined) /* owr-s1-14: "You …" */, line: z.object({ words: z.string(), pieces: z.number() }).nullable().optional().catch(undefined), whom: z.object({ name: z.string().nullable(), you: z.boolean().optional(), hidden: z.boolean().optional() }).passthrough().nullable().optional().catch(undefined) /* owr-s1-5: a person line's face */ }).nullable().optional().catch(undefined),
})
export type OfficeMessage = z.infer<typeof officeMessageSchema>
export const waitingMailSchema = z.object({ count: z.number().int(), reasons: z.array(z.string()), mayReview: z.boolean() })
export type WaitingMail = z.infer<typeof waitingMailSchema>
// ---- end B-TH-255

// ---- B-TH-288 (B-TH-093; T1-F13): Done — a work state apart from Close, office only: when and by whom (null: open work).
export const doneSchema = z.object({ at: z.string(), by: z.object({ id: z.string(), name: z.string().nullable() }) })
export type ThreadDone = z.infer<typeof doneSchema>
// ---- end B-TH-288

/** One message of the reader for the customer that has not gone (./waiting.ts): how it stands, and how long it still waits by the server's clock. */
export const waitingSchema = z.object({
  id: z.string(),
  state: z.enum(CHAT_WAIT_STATES),
  body: z.string(),
  attachments: z.array(attachmentSchema),
  at: z.string(),
  inMs: z.number(),
  problem: z.enum(CHAT_WAIT_PROBLEMS).nullable().catch('OTHER'),
  messageId: z.string().nullable(),
  replyToMessageId: z.string().nullable(),
  correctsMessageId: z.string().optional().catch(undefined),
  about: z.object({ kind: z.enum(ABOUT_KINDS), id: z.string() }).optional().catch(undefined),
  /** The writer is reminded so many days after it went, unless the customer answers. */
  remindInDays: z.number().optional().catch(undefined),
})
export type WaitingRead = z.infer<typeof waitingSchema>

const page = z.object({
  thread: threadSchema.nullable(),
  messages: z.array(officeMessageSchema /* B-TH-255 */),
  nextCursor: z.string().nullable(),
  reading: readingSchema.nullable().optional(),
  head: headSchema.optional(),
  waitingMail: waitingMailSchema.nullable().optional() /* B-TH-255 */,
  done: doneSchema.nullable().optional() /* B-TH-288 */,
  /** The reader's own messages for the customer that have not gone (./waiting.ts; absent: none). */
  waiting: z.array(waitingSchema).optional().catch(undefined),
  // The designer's wall: a factory designer's contact with this record's customer (absent: no designer). Below WRITE the page holds the
  // office's words alone, and the box writes to the office.
  contact: z.enum(CONTACT_STEPS).optional().catch(undefined),
  // The talk before this order, for who may open it; and, on a sent order that is an order now, that order: nothing new is written here.
  before: talkBeforeSchema,
  /** Nobody of the customer can sign in to the portal now. */
  noPortal: z.literal(true).optional().catch(undefined),
  now: nowOrderSchema,
  // An order's page: whom a message for the floor can reach now (nobody yet, nobody any more, or the work that is being made).
  floorWork: z.object({ state: z.enum(['NOT_STARTED', 'OVER', 'RUNS']), work: z.array(z.object({ id: z.string(), number: z.string(), name: z.string(), baskets: z.array(z.object({ id: z.string(), name: z.string() })) })) }).optional().catch(undefined),
  // F-SA-244 (B-SA-048): a record whose conversation is another record's (a customer's change request: its order's) answers that
  // thread and names it — the docked thread shows a door to it.
  place: z.object({ type: z.string(), id: z.string() }).optional(),
})
export type ThreadPageAnswer = z.infer<typeof page>

export function readThreadPage(api: ApiClient, record: RecordKey, cursor: string | null, signal?: AbortSignal, limit: number = THREAD_PAGE): Promise<ThreadPageAnswer> {
  return api.get(threadPath(record), { query: threadQueryOf(record, cursor, limit), schema: page, signal })
}

/**
 * owr-s1-5 (5.5; S1-contract § 4 `withFloor=true`): an ORDER's thread page also holds the floor notes of its work orders (each with its
 * `floor` tag); no other record asks for them.
 */
export function threadQueryOf(record: RecordKey, cursor: string | null, limit: number): Record<string, string | number | boolean | undefined> {
  return { cursor: cursor ?? undefined, limit, ...(record.type === 'SalesOrder' ? { withFloor: true } : {}) }
}

// ---- owr-s1-5 (S1-contract § 4): a voice note's announce (the chat's 120 s; the length only for the server's check, never stored) and
// a floor note on an order (the order's work order thread; `PICK_WORK_ORDER` lists the work orders in `issues`). -------------------------
const voiceAnnounced = z.object({ file: z.object({ id: z.string(), kind: z.string(), originalName: z.string(), sizeBytes: z.number(), status: z.string() }), upload: presignedSchema })
export interface VoiceAnnounce {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly durationSeconds: number
  readonly audience: 'OFFICE' | 'PARTNER'
}
export function announceVoice(api: ApiClient, record: RecordKey, body: VoiceAnnounce): Promise<z.infer<typeof voiceAnnounced>> {
  return api.post(`/chat/threads/${enc(record.type)}/${enc(record.id)}/voice`, { body, schema: voiceAnnounced, idempotencyKey: globalThis.crypto.randomUUID() })
}
export interface FloorNoteInput {
  readonly body: string
  /** Whom: one work order, one of its baskets, or everybody on the order. */
  readonly workOrderId?: string
  readonly basketId?: string | undefined
  readonly all?: true
  readonly attachments?: readonly string[]
  readonly replyToMessageId?: string
}
export async function postFloorNote(api: ApiClient, orderId: string, input: FloorNoteInput, idempotencyKey: string): Promise<{ workOrderId: string; messageId: string }> {
  const answer = await api.post(`/chat/threads/SalesOrder/${enc(orderId)}/floor-notes`, {
    body: { body: input.body, ...(input.workOrderId ? { workOrderId: input.workOrderId } : {}), ...(input.basketId ? { basketId: input.basketId } : {}), ...(input.all ? { all: true } : {}), ...(input.attachments && input.attachments.length > 0 ? { attachments: [...input.attachments] } : {}), ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}) },
    schema: z.object({ workOrderId: z.string(), message: z.object({ id: z.string() }).passthrough() }),
    idempotencyKey,
  })
  return { workOrderId: answer.workOrderId, messageId: answer.message.id }
}
/** A worker's question answered from the order's chat: the words and the pictures stand on the basket that was asked for. */
export async function answerFloorAsk(api: ApiClient, orderId: string, callId: string, body: { readonly answer: string; readonly fileIds: readonly string[] }, idempotencyKey: string): Promise<void> {
  await api.post(`/sales/orders/${enc(orderId)}/floor-asks/${enc(callId)}/answer`, { body: { answer: body.answer, fileIds: [...body.fileIds] }, idempotencyKey })
}
/** The chat's small previews of photos (S1-contract § 4: ≤ 60 ids; `url` null = locked, not a picture, or not yours). */
export async function chatThumbnails(api: ApiClient, fileIds: readonly string[]): Promise<{ items: Array<{ fileId: string; url: string | null; expiresAt: string | null }> }> {
  const answer = await api.post('/chat/thumbnails', { reread: true /* PR-14: a read */, body: { fileIds: [...fileIds] }, schema: z.object({ items: z.array(z.object({ fileId: z.string(), url: z.string().nullable(), expiresAt: z.string().nullable() })) }) })
  // owr-s1-w1 (finish walk 12-03): a local store's preview is a path on the API (`/local-files?token=…`): through the app's /api.
  return { items: answer.items.map((item) => ({ ...item, url: item.url === null ? null : browserAddress(item.url) })) }
}

// ---- B-TH-255 (B-TH-079, T1-F05): how many messages new to the reader the Head's View hides — the timeline read with the view's
// audience and kinds (one entry is enough: only `hiddenNew` is used; the entries are the timeline's own page).
const hiddenAnswer = z.object({ hiddenNew: z.number().int() })
export async function readHiddenNew(api: ApiClient, record: RecordKey, query: { audience: 'ALL' | 'PARTNER' | 'OFFICE'; kinds: 'message' | 'change' }, signal?: AbortSignal): Promise<number> {
  const answer = await api.get(`${threadPath(record)}/timeline`, { query: { audience: query.audience, kinds: query.kinds, limit: 1 }, schema: hiddenAnswer, signal })
  return answer.hiddenNew
}
// ---- end B-TH-255

// ---- B-TH-229 (B-TH-027 / B-TH-028): the person's own read mark; who answers the thread ---------------------------------------
/** POST …/read: the person read the thread up to this message (the mark only moves forward); their reading after it. `onScreen`: messages that name them and stood on their screen: what told them of these is done. */
export async function markThreadRead(api: ApiClient, record: RecordKey, messageId: string, onScreen: readonly string[] = []): Promise<Reading> {
  const answer = await api.post(`${threadPath(record)}/read`, { body: { messageId, ...(onScreen.length > 0 ? { onScreen: [...onScreen] } : {}) }, schema: z.object({ reading: readingSchema }), idempotencyKey: globalThis.crypto.randomUUID() })
  return answer.reading
}

/** PUT …/owner: who answers the thread (an office person who reads it), or null: the record's own (assignee, supervisor, maker). */
export async function setThreadOwner(api: ApiClient, record: RecordKey, ownerId: string | null): Promise<ThreadHead['owner']> {
  const answer = await api.request('PUT', `${threadPath(record)}/owner`, { body: { ownerId }, schema: z.object({ owner: ownerSchema.nullable() }), idempotencyKey: globalThis.crypto.randomUUID() })
  return answer.owner
}
// ---- end B-TH-229

const posted = z.object({ message: z.object({ id: z.string() }).passthrough() }).passthrough()
// B-TH-236 (B-TH-048): the answer names the mail and until when its sender may take it back.
const sent = z.object({ messageId: z.string(), email: z.object({ id: z.string(), undoUntil: z.string().nullable().optional() }).passthrough().optional() }).passthrough()

/** B-TH-236 (B-TH-050): what a new message answers or corrects (one at most; a message of this conversation). */
export interface MessageLinks {
  replyToMessageId?: string
  correctsMessageId?: string
  /** F-SA-265 (B-SA-061): the part of its order the message is about (a sales order's thread only; never a work order to the customer). */
  about?: { kind: string; id: string } | null
}

/**
 * POST …/notes with the caller's key: an Office note (never reaches a customer; a work order's may go to the floor). B-TH-236: the
 * amount in its own field (price readers only, never with "For the floor") and the message it answers or corrects.
 */
export async function postNoteKeyed(
  api: ApiClient,
  record: RecordKey,
  input: { body: string; mentions: readonly string[]; attachments: readonly string[]; forFloor: boolean; amount?: { value: number; currency: string } | null; /* F-CP-147 */ pricesInWordsOk?: boolean } & MessageLinks,
  idempotencyKey: string,
): Promise<string> {
  const answer = await api.post(`${threadPath(record)}/notes`, {
    body: {
      body: input.body,
      mentions: [...input.mentions],
      attachments: [...input.attachments],
      ...(input.forFloor ? { forFloor: true } : {}),
      ...(input.amount ? { amount: input.amount } : {}),
      ...(input.pricesInWordsOk ? { pricesInWordsOk: true } : {}), // F-CP-147 (B-CP-020): "Send anyway" after the price warning
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
      ...(input.correctsMessageId ? { correctsMessageId: input.correctsMessageId } : {}),
      ...(input.about ? { about: { kind: input.about.kind, id: input.about.id } } : {}), // F-SA-265
    },
    schema: posted,
    idempotencyKey,
  })
  return answer.message.id
}

/**
 * POST …/emails with the caller's key: the reply to the record's customer, To and Cc apart, with the recorded tick when given.
 * B-TH-236: the message it answers or corrects; the answer's mail and its Undo time (10 seconds after Send).
 */
export async function sendReplyKeyed(
  api: ApiClient,
  record: RecordKey,
  body: { to: string[]; cc?: string[]; subject?: string; body: string; attachments: string[]; sendOutside?: true } & MessageLinks,
  idempotencyKey: string,
): Promise<{ messageId: string; email: { id: string; undoUntil: string | null } | null }> {
  const answer = await api.post(`${threadPath(record)}/emails`, { body, schema: sent, idempotencyKey })
  return { messageId: answer.messageId, email: answer.email ? { id: answer.email.id, undoUntil: answer.email.undoUntil ?? null } : null }
}

// ---- B-TH-237 (B-TH-044): a reply the customer reads in its portal, no e-mail ----------------------------------------------------
/**
 * POST …/replies with the caller's key: OUTBOUND on the PORTAL channel; files already shared with the record's customer.
 * F-SA-282a (B-SA-073): `namesNoOtherCustomer` — the writer ticked "This text names no other customer" after the API held the text.
 * F-SA-282 (B-TH-045, B-SA-073): `batchId` — Reply to N's one batch (the same id on each order's reply; one customer, at most 50).
 */
export async function postPortalReplyKeyed(api: ApiClient, record: RecordKey, input: ReplyBody & { /* F-SA-282 */ batchId?: string }, idempotencyKey: string): Promise<string> {
  const answer = await api.post(`${threadPath(record)}/replies`, { body: { ...replyBodyOf(input), ...(input.batchId ? { batchId: input.batchId } : {}) /* F-SA-282 */ }, schema: posted, idempotencyKey })
  return answer.message.id
}

/** What a message to the customer says: at once (Reply to N), or from the box, where it waits its ten seconds first (./waiting.ts). */
export type ReplyBody = { body: string; attachments: readonly string[]; namesNoOtherCustomer?: boolean; /** A file the factory has already is right for this customer. */ sameFileOk?: boolean; /* F-CP-147 */ pricesInWordsOk?: boolean; /* owr-s1-7b */ mentions?: readonly string[] } & MessageLinks
export const replyBodyOf = (input: ReplyBody) => ({
  body: input.body,
  attachments: [...input.attachments],
  ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
  ...(input.correctsMessageId ? { correctsMessageId: input.correctsMessageId } : {}),
  ...(input.namesNoOtherCustomer ? { namesNoOtherCustomer: true } : {}), // F-SA-282a
  ...(input.sameFileOk ? { sameFileOk: true } : {}),
  ...(input.pricesInWordsOk ? { pricesInWordsOk: true } : {}), // F-CP-147 (B-CP-020): "Send anyway" after the price warning
  ...(input.about ? { about: { kind: input.about.kind, id: input.about.id } } : {}), // F-SA-265
  // owr-s1-7b (S1-contract § 4): the people of the chat the reply names (400 refusal/MENTION_NOT_IN_CHAT for anyone outside it).
  ...(input.mentions && input.mentions.length > 0 ? { mentions: [...input.mentions] } : {}),
})
// ---- end B-TH-237

// ---- B-TH-236 (B-TH-048): take a mail back in its 10 seconds; its text comes back for the box --------------------------------
const takenBack = z.object({
  email: z.object({ id: z.string(), status: z.string() }).passthrough(),
  text: z.object({
    to: z.array(z.string()),
    cc: z.array(z.string()),
    bcc: z.array(z.string()),
    subject: z.string(),
    body: z.string(),
    attachments: z.array(z.string()),
    replyToMessageId: z.string().nullable().optional(),
    correctsMessageId: z.string().nullable().optional(),
  }),
})
export type TakenBack = z.infer<typeof takenBack>

/** POST …/emails/<emailId>/undo (its sender, in the window): WITHDRAWN; the text, recipients, files and links of the mail. */
export function takeBackMail(api: ApiClient, record: RecordKey, emailId: string): Promise<TakenBack> {
  return api.post(`${threadPath(record)}/emails/${enc(emailId)}/undo`, { body: {}, schema: takenBack, idempotencyKey: globalThis.crypto.randomUUID() })
}
// ---- end B-TH-236

const organisation = z.object({ id: z.string(), name: z.string() })
const checkSchema = z.object({
  party: organisation.nullable(),
  recipients: z.array(z.object({ address: z.string(), kind: z.enum(RECIPIENT_KINDS), source: z.string().nullable(), organisation: organisation.nullable(), personName: z.string().nullable() })),
  warnings: z.array(z.object({ code: z.enum(CHECK_WARNINGS), items: z.array(z.string()) })),
  attachments: z.array(z.object({ id: z.string(), name: z.string(), sizeBytes: z.number().int(), audience: z.enum(['PARTY', 'OFFICE']) })),
  outsideCustomer: z.array(z.string()).default([]),
})

/** POST …/emails/check: the mis-send read of what would go (every address of To and Cc, the text, the files). Changes nothing. */
export function checkReply(api: ApiClient, record: RecordKey, draft: { addresses: readonly string[]; subject: string; body: string; attachments: readonly string[] }, signal?: AbortSignal): Promise<SendCheck> {
  const subject = draft.subject.trim()
  return api.post(`${threadPath(record)}/emails/check`, {
    body: { to: [...draft.addresses], ...(subject ? { subject } : {}), body: draft.body, attachments: [...draft.attachments] },
    schema: checkSchema,
    signal,
  })
}

const deliveries = z.object({
  messages: z.array(z.object({ messageId: z.string().nullable(), task: z.object({ id: z.string(), status: z.enum(['OPEN', 'DONE', 'CANCELLED']) }).nullable() }).passthrough()),
})

/** GET /email/delivery-status: each mail's delivery and the task its bounce made (office only; never an address). */
export function readDeliveries(api: ApiClient, record: RecordKey, signal?: AbortSignal): Promise<z.infer<typeof deliveries>> {
  return api.get('/email/delivery-status', { query: { recordType: record.type, recordId: record.id }, schema: deliveries, signal })
}

const party = z.object({ party: z.object({ id: z.string(), contacts: z.array(z.object({ name: z.string(), email: z.string().nullable(), status: z.string() }).passthrough()).default([]) }).passthrough() })

/** GET /parties/<id>: the record's customer's active contacts with an address (To's suggestions, W21). */
export async function readContacts(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<Array<{ name: string; email: string }>> {
  const answer = await api.get(`/parties/${enc(partyId)}`, { schema: party, signal })
  return answer.party.contacts.flatMap((contact) => (contact.email && contact.status === 'ACTIVE' ? [{ name: contact.name, email: contact.email }] : []))
}

const fileAnswer = z.object({ file: z.object({ id: z.string(), version: z.number().int(), visibility: z.array(z.string()) }).passthrough() })

/** owr-s1-20: a share that keeps FLOOR while the order has no ONE floor site — nothing is sent (the server would refuse the act). */
export class FloorSiteHeld extends Error {
  constructor() {
    super('A file that keeps the floor needs the order\'s one floor site.')
    this.name = 'FloorSiteHeld'
  }
}

/**
 * PUT /files/<id>/visibility: share a file of the record with its customer ("Share with <customer>", files.manage). The API shares
 * a file only with its own record's customer (B-TH-003) and records who did it.
 * owr-s1-20 (S2's find, LF2/shared-asks.md 2026-12-01): a file that keeps FLOOR names the order's floor site — the server asks it
 * whenever FLOOR is in — by S2's ONE rule (`floorSiteFor`, `visibilityTo`; never a copy). FLOOR kept and no ONE site: `FloorSiteHeld`,
 * and nothing is sent.
 */
export async function shareWithParty(api: ApiClient, file: { id: string; version: number; visibility: readonly string[] }, partyId: string, floorSiteId: string | null = null): Promise<void> {
  const visibility = visibilityTo(file.visibility as readonly FileAudience[], 'CUSTOMER')
  const floor = floorSiteFor(visibility, floorSiteId)
  if (!floor) throw new FloorSiteHeld()
  await withAnyway((override) => api.request('PUT', `/files/${enc(file.id)}/visibility`, { body: { visibility: [...visibility], partyId, ...(floor.site ? { floorSiteId: floor.site } : {}), version: file.version, ...(override ? { override } : {}) }, schema: fileAnswer, idempotencyKey: globalThis.crypto.randomUUID() }))
}

// ---- B-TH-300: the Files view's bulk work (the API checks each file's record and right again) ----

/** PUT /files/<id>/visibility to the office only ("Make office only", files.manage): no customer, floor or link sees it any more. */
export async function officeOnly(api: ApiClient, file: { id: string; version: number }): Promise<void> {
  await api.request('PUT', `/files/${enc(file.id)}/visibility`, { body: { visibility: ['OFFICE'], partyId: null, version: file.version }, schema: fileAnswer, idempotencyKey: globalThis.crypto.randomUUID() })
}

// F-OF-303 (D4, S3): "Delete" on every record's Files window deletes the WHOLE document with a reason (file-acts-api deleteDocument);
// the old DELETE /files/<id> call went with the bulk bar's direct delete.

// ---- B-TH-231: carry a file to another record (B-TH-024) and the records it may go to (same customer or none) ----
const targetsAnswer = z.object({
  tooShort: z.boolean(),
  targets: z.array(z.object({ recordType: z.string(), recordId: z.string(), number: z.string().nullable(), title: z.string(), subtitle: z.string().nullable(), area: z.string(), partyId: z.string().nullable() })),
})

/** GET /files/<id>/use-on/targets?q=: the records of the file's customer, or of none, the person may add files to. */
export function readUseOnTargets(api: ApiClient, fileId: string, q: string, signal?: AbortSignal): Promise<z.infer<typeof targetsAnswer>> {
  return api.get(`/files/${enc(fileId)}/use-on/targets`, { query: { q }, schema: targetsAnswer, signal })
}

/**
 * POST /files/<id>/use-on: a copy onto the chosen record (kind and category kept, naming its source); the office only, or also
 * the target's own customer (files.manage). The caller's key: "Retry" after a lost answer never copies twice.
 */
export async function useFileOn(api: ApiClient, fileId: string, target: { recordType: string; recordId: string; share: boolean }, idempotencyKey: string): Promise<{ id: string }> {
  const answer = await withAnyway((override) =>
    api.post(`/files/${enc(fileId)}/use-on`, {
      body: { recordType: target.recordType, recordId: target.recordId, visibility: target.share ? ['OFFICE', 'PARTNER'] : ['OFFICE'], ...(override ? { override } : {}) },
      schema: z.object({ file: z.object({ id: z.string() }).passthrough() }),
      idempotencyKey,
    }),
  )
  return { id: answer.file.id }
}
// ---- end B-TH-231

// ---- B-TH-286 (B-TH-091; T2-F07 "2 pinned", T3-F12 "Pin for everyone"): pins — a message pinned for everyone on the record (a pointer,
// never a copy of its words). The office reads every pin and who pinned it; each write answers the conversation's pins again.
export const pinSchema = z.object({
  messageId: z.string(),
  pinnedAt: z.string(),
  pinnedBy: z.object({ id: z.string(), name: z.string().nullable() }).optional(),
  message: z.object({
    authorName: z.string().nullable(),
    excerpt: z.string(),
    at: z.string(),
    audience: z.enum(['OFFICE', 'PARTNER']).optional(),
    attachmentCount: z.number().int(),
    removed: z.boolean(),
    // tw- W2.1 (tw-s S.2): the writer's kind, office only; a hidden floor worker is a WORKER with no name (R12).
    authorKind: z.enum(['USER', 'WORKER', 'PARTY', 'SYSTEM']).optional(),
  }),
})
export type ApiPin = z.infer<typeof pinSchema>
const pinsAnswer = z.object({ pins: z.array(pinSchema) })

/** GET …/pins: the conversation's pins, oldest pin first. */
export async function readPins(api: ApiClient, record: RecordKey, signal?: AbortSignal): Promise<ApiPin[]> {
  return (await api.get(`${threadPath(record)}/pins`, { schema: pinsAnswer, signal })).pins
}

/** PUT …/pins/<messageId> (threads.post): pinned for everyone; pinning one already pinned changes nothing. */
export async function pinMessage(api: ApiClient, record: RecordKey, messageId: string): Promise<ApiPin[]> {
  return (await api.request('PUT', `${threadPath(record)}/pins/${enc(messageId)}`, { schema: pinsAnswer, idempotencyKey: globalThis.crypto.randomUUID() })).pins
}

/** DELETE …/pins/<messageId> (threads.post): unpinned (the history keeps who did it). */
export async function unpinMessage(api: ApiClient, record: RecordKey, messageId: string): Promise<ApiPin[]> {
  return (await api.request('DELETE', `${threadPath(record)}/pins/${enc(messageId)}`, { schema: pinsAnswer, idempotencyKey: globalThis.crypto.randomUUID() })).pins
}

/** POST /threads/Inquiry/<id>/pins/note: the request's own note becomes a pinned office note (the field emptied, one command). */
export async function pinRequestNote(api: ApiClient, inquiryId: string): Promise<{ pins: ApiPin[]; messageId: string }> {
  return api.post(`/threads/Inquiry/${enc(inquiryId)}/pins/note`, { body: {}, schema: z.object({ pins: z.array(pinSchema), messageId: z.string() }), idempotencyKey: globalThis.crypto.randomUUID() })
}
// ---- end B-TH-286

// ---- B-TH-287 (B-TH-092; T5-F10, T8-F07): the composer's draft on the server — one per person and record, the person's own only
// (the API takes the person from the session), kept until sent (the send's own command clears it) or discarded.
// B-CP-014: a draft's file may also be locked PRICED (a file that shows prices, for a reader who does not see prices).
const draftAttachmentSchema = z.object({ id: z.string(), kind: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number().int(), status: z.string(), locked: z.enum(['MEASUREMENTS', 'PRICED']).optional() })
export const serverDraftSchema = z.object({
  recordType: z.string().nullable(),
  recordId: z.string().nullable(),
  audience: z.enum(['OFFICE', 'PARTNER']).nullable(),
  body: z.string(),
  fields: z.record(z.string(), z.unknown()),
  attachments: z.array(draftAttachmentSchema),
  savedAt: z.string(),
  version: z.number().int(),
})
export type ServerDraft = z.infer<typeof serverDraftSchema>

/** GET …/draft: the person's draft of this record, or null. */
export async function readServerDraft(api: ApiClient, record: RecordKey, signal?: AbortSignal): Promise<ServerDraft | null> {
  return (await api.get(`${threadPath(record)}/draft`, { schema: z.object({ draft: serverDraftSchema.nullable() }), signal })).draft
}

/** PUT …/draft with the version last read: the newest save wins (`replacedNewer`: another tab's newer draft was replaced). */
export async function saveServerDraft(
  api: ApiClient,
  record: RecordKey,
  body: { audience: 'OFFICE' | 'PARTNER'; body: string; fields: Record<string, unknown>; attachments: readonly string[]; version?: number },
): Promise<{ draft: ServerDraft; replacedNewer: boolean }> {
  return api.request('PUT', `${threadPath(record)}/draft`, {
    body: { audience: body.audience, body: body.body, fields: body.fields, attachments: [...body.attachments], ...(body.version !== undefined ? { version: body.version } : {}) },
    schema: z.object({ draft: serverDraftSchema, replacedNewer: z.boolean() }),
    idempotencyKey: globalThis.crypto.randomUUID(),
  })
}

/** DELETE …/draft: discarded (none: nothing changes). */
export async function discardServerDraft(api: ApiClient, record: RecordKey): Promise<void> {
  await api.request('DELETE', `${threadPath(record)}/draft`, { schema: z.object({ draft: z.null() }), idempotencyKey: globalThis.crypto.randomUUID() })
}

// B-TH-287 (B-TH-098): the customer's own language for what is written to them (`message`: their language when it is one of the five,
// else English) — the docked thread's Saved replies put it first.
export async function readMessageLanguage(api: ApiClient, partyId: string, signal?: AbortSignal): Promise<string | null> {
  const answer = await api.get('/templates/language', { query: { partyId }, schema: z.object({ message: z.object({ language: z.string() }).passthrough().optional() }).passthrough(), signal })
  return answer.message?.language ?? null
}
// ---- end B-TH-287

// ---- B-TH-288 (B-TH-093, B-TH-097; T1-F08, T1-F13): Done, and search inside the thread (office only) ---------------------------
/** PUT …/done (threads.post): marked done (true) or open work again (false); the customer can still write either way. */
export async function setThreadDone(api: ApiClient, record: RecordKey, done: boolean): Promise<ThreadDone | null> {
  return (await api.request('PUT', `${threadPath(record)}/done`, { body: { done }, schema: z.object({ done: doneSchema.nullable() }), idempotencyKey: globalThis.crypto.randomUUID() })).done
}

/**
 * GET /search?type=Message&recordType&recordId: the messages of THIS record's thread whose words or file names match (the server's
 * index, never a search over the messages loaded on screen); each hit was read again against its thread by the API.
 */
const threadHits = z.object({
  words: z.array(z.string()),
  tooShort: z.boolean(),
  results: z.array(
    z
      .object({
        recordId: z.string(),
        subtitle: z.string().nullable(),
        status: z.string().nullable(),
        indexedAt: z.string(),
        // tw- W2.4 (tw-s part 5; R10): when it was written and by whom — a floor writer the gate keeps back has no name.
        message: z.object({ at: z.string(), authorName: z.string().nullable(), authorKind: z.string() }).optional(),
      })
      .passthrough(),
  ),
  total: z.number().int(),
  nextOffset: z.number().int().nullable(),
})
export type ThreadHits = z.infer<typeof threadHits>
export function searchThread(api: ApiClient, record: RecordKey, q: string, signal?: AbortSignal): Promise<ThreadHits> {
  return api.get('/search', { query: { q, type: 'Message', recordType: record.type, recordId: record.id, limit: 20 }, schema: threadHits, signal })
}
// ---- end B-TH-288

// ── F-SA-237 (sales page plan N9, P14, R7): a sales order's files from its one walled read (the Files tab and this thread's window) ──
/** s3-files (contract § 4): what the reader may change on a file; `removedBy` the face (or plain words). */
export const fileChangeSchema = z.object({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() })
export const removedBySchema = z.union([z.object({ side: z.enum(['CUSTOMER', 'FACTORY']).nullable().optional().catch(undefined), name: z.string().nullable().optional() }), z.string()]).nullable()
const orderFileRef = z.object({ type: z.string(), id: z.string(), label: z.string() })
const orderFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  category: z.string().nullable(),
  contentType: z.string(),
  sizeBytes: z.number(),
  versionNo: z.number(),
  at: z.string(),
  // F-OF-101 (B-OF-003, S3): an annulled DDT's paper, an invoice's replaced file — optional until it lands.
  // F-OF-101 (B-OF-003, S3): + a DDT's paper names the shipment it travels with (drawn inside that shipment's block).
  from: orderFileRef.extend({
    state: z.enum(['ANNULLED', 'REPLACED']).nullable().optional(),
    shipment: z.object({ id: z.string(), label: z.string(), /* fx5w (W-12, fx5s) */ shippedOn: z.string().nullable().optional(), ddtNumber: z.string().nullable().optional() }).nullable().optional(),
    // s3-files (contract § 4; § 9 note: read INSIDE `from`): who sent it — absent or unreadable: not said.
    side: z.enum(['CUSTOMER', 'FACTORY']).nullable().optional().catch(undefined),
    name: z.string().nullable().optional().catch(undefined),
  }),
  line: z.object({ id: z.string(), seq: z.number() }).nullable(),
  audience: z.enum(['CUSTOMER_CAN_SEE', 'OFFICE_ONLY']),
  bodyData: z.boolean(),
  alsoOn: z.array(orderFileRef),
  alsoOnOther: z.number(),
  inThread: z.object({ messageId: z.string() }).nullable(),
  // F-OP-125 (B-OP-050): who added it — an office person or this order's customer by name; the floor never by a worker's name.
  addedBy: z.object({ kind: z.enum(['PERSON', 'FLOOR', 'CUSTOMER']), name: z.string().nullable() }).nullable().default(null),
  // ---- F-OF-101 (order FILES tab, W1): every field below is OPTIONAL until its server step lands (15-steps "the web never waits") ----
  // F2-B1: the tech pack's mark the read already sends (B-PT-013) — the version the request named, newer than it or not.
  techPack: z.object({ named: z.number(), newer: z.boolean() }).nullable().optional(),
  // B-OF-001 (S3): each file's lock, its versions, what keeps it, whether Nexus made it, its prices mark, its TRUE audiences.
  version: z.number().optional(),
  seriesId: z.string().nullable().optional(),
  versions: z.number().optional(),
  kept: z.object({ legalHold: z.boolean(), retainUntil: z.string().nullable() }).optional(),
  fiscal: z.boolean().optional(),
  made: z.enum(['GENERATED', 'INVOICE', 'POD', 'RETURN_LABEL']).nullable().optional(),
  bornPriced: z.boolean().optional(),
  priced: z.boolean().optional(),
  audiences: z.array(z.enum(['CUSTOMER', 'LINK', 'FLOOR'])).optional(),
  // ---- end F-OF-101
  // F-OF-201 (B-OF-033, S2; optional until it lands): the ask this file answered (arrived or accepted).
  askId: z.string().nullable().optional(),
  // owr-s2-16 (owr-s2-9c #2353): the earlier versions of an ORDER / LINES file's document, newest first (the design's Versions rows).
  earlier: z.array(z.object({ versionNo: z.number(), name: z.string(), at: z.string() })).optional().catch(undefined),
  // ---- s3-files (contract § 4; optional until the server half lands: then the web's own rule decides, tiles.ts tileChangeOf) ----
  canChange: fileChangeSchema.optional().catch(undefined),
  // `?removed=true`: a removed file, who removed it (the face, or words) and whether the reader may put it back.
  status: z.string().nullable().optional().catch(undefined),
  removedAt: z.string().nullable().optional().catch(undefined),
  removedBy: removedBySchema.optional().catch(undefined),
  canPutBack: z.boolean().optional().catch(undefined),
  // ---- end s3-files
})
// F-OF-102 (B-OF-002, S3): one of the reader's own uploads the virus scan holds (a card; never opened, never previewed).
const orderHeldSchema = z.object({ id: z.string(), name: z.string(), group: z.string(), at: z.string(), reason: z.enum(['SCAN_PENDING', 'INFECTED', 'SCAN_FAILED', 'OTHER']) })
// F-OF-101 (B-OF-001, S3): what the reader may do over THIS order's scope.
const orderFilesMaySchema = z.object({ upload: z.boolean(), delete: z.boolean(), share: z.boolean(), ask: z.boolean(), askCustomer: z.boolean() })
// ---- F-OF-201 (13-backend B-OF-033, S2): one open ask of the order as the read sends it (`words` null: priced, the reader sees no prices) ----
const askRef = z.object({ id: z.string(), seq: z.number(), name: z.string() })
const fileAskSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(['OPEN', 'ARRIVED']),
  words: z.string().nullable(),
  priced: z.boolean(),
  bodyData: z.boolean(),
  fileKind: z.string(),
  lands: z.object({ type: z.enum(['SalesOrder', 'SalesOrderLine', 'WorkOrder']), id: z.string(), label: z.string(), step: askRef.nullable() }),
  who: z.object({ kind: z.enum(['PERSON', 'OFFICE_ROLE', 'FLOOR_ROLE', 'FLOOR_TEAM', 'STEP']), label: z.string() }),
  forMe: z.boolean(),
  dueOn: z.string(),
  lateDays: z.number(),
  askedBy: z.object({ name: z.string() }),
  askedAt: z.string(),
  rounds: z.number(),
  lastReason: z.string().nullable(),
  chasedAt: z.string().nullable(),
  answered: z
    .object({
      at: z.string(),
      by: z.union([z.object({ kind: z.literal('OFFICE'), name: z.string() }), z.object({ kind: z.literal('FLOOR') })]),
      fileIds: z.array(z.string()),
      held: z.number(),
    })
    .nullable(),
  may: z.object({ answer: z.boolean(), decide: z.boolean(), change: z.boolean() }),
})
// S2 (#1881): a customer's portal ask says what it asks in both languages, as the groups' words do; its due day may be absent.
const customerAskSchema = z.object({ id: z.string(), words: z.object({ it: z.string(), en: z.string() }).nullable(), dueOn: z.string().nullable(), lateDays: z.number(), status: z.string() })
// ---- end F-OF-201
// owr-s2-f3 (rows 6, 13; the server's owr-s2-2 P10 `fromCustomer`, customer-file-asks officeFileAskView): the customer's OWN asks of us —
// OPEN "The customer asks for a file: {what}", ARRIVED "The customer checks our file: {what}". Read loosely: a field the web does not
// draw is dropped; a list it cannot read is absent (no row then).
const customerOwnAskSchema = z.object({ id: z.string(), what: z.string(), state: z.string(), askedAt: z.string() })
// F-OP-125 (B5): the newest MTM worksheet of each made-to-measure line (sent only with the measurements right; else counted).
const orderWorksheetSchema = z.object({ documentId: z.string(), profileId: z.string(), line: z.object({ id: z.string(), seq: z.number() }), version: z.number(), number: z.string().nullable(), language: z.string(), createdAt: z.string() })
export const orderFilesSchema = z.object({
  order: z.object({ id: z.string(), number: z.string() }),
  groups: z.array(z.object({ key: z.string(), words: z.object({ it: z.string(), en: z.string() }), files: z.array(orderFileSchema), /* F-OP-125 (B5) */ worksheets: z.array(orderWorksheetSchema).default([]), leftOut: z.number(), measurementsLeftOut: z.number(), /* F-CP-144 (B-CP-023): counted, never named */ pricedLeftOut: z.number().default(0), /* F-OF-102 (B-OF-002, S3) */ heldCount: z.number().optional() })),
  total: z.number(),
  truncated: z.boolean(),
  // ---- F-OF-101 / F-OF-102 (S3; optional until it lands) ----
  held: z.array(orderHeldSchema).optional(),
  may: orderFilesMaySchema.optional(),
  cap: z.number().optional(),
  // ---- end F-OF-101 / F-OF-102
  // ---- F-OF-201 (B-OF-033, S2; optional until it lands): the open asks of the order, those counted, and the customer's portal asks ----
  asks: z.array(fileAskSchema).optional(),
  asksLeftOut: z.number().optional(),
  customerAsks: z.array(customerAskSchema).optional(),
  // ---- end F-OF-201
  fromCustomer: z.array(customerOwnAskSchema).optional().catch(undefined), // owr-s2-f3 (rows 6, 13)
  // ---- owr-s2-16 (owr-s2-9c #2353, order-files.ts): where "Add a file" may land a file for Quality / Shipments (only where the reader may
  // upload: files.upload over the record's company + this customer, the record reached), and the site of the order's live work orders
  // when ONE (the Floor chip of "Who can see it"); absent in an older answer: no such chip.
  places: z
    .object({
      inspections: z.array(z.object({ id: z.string(), label: z.string(), companyId: z.string().nullable() })),
      shipments: z.array(z.object({ id: z.string(), label: z.string(), companyId: z.string().nullable() })),
    })
    .optional()
    .catch(undefined),
  floorSiteId: z.string().nullable().optional().catch(null),
  // ---- end owr-s2-16
})

/** GET /sales/orders/:orderId/files — every file of the order by where it comes from (orders.view + files.read per file). */
export function readOrderFiles(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<z.infer<typeof orderFilesSchema>> {
  return api.get(`/sales/orders/${enc(orderId)}/files`, { schema: orderFilesSchema, signal })
}

/** s3-files (contract § 4): GET /sales/orders/:orderId/files?removed=true — the order's REMOVED files only (the same walls). */
export function readRemovedOrderFiles(api: ApiClient, orderId: string, signal?: AbortSignal): Promise<z.infer<typeof orderFilesSchema>> {
  return api.get(`/sales/orders/${enc(orderId)}/files`, { query: { removed: true }, schema: orderFilesSchema, signal })
}

const openSchema = z.object({ open: z.object({ mode: z.enum(['inline', 'download']), method: z.literal('GET'), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: z.string() }) })

/** POST /sales/orders/:orderId/files/:fileId/open — ONE of them, found again in the same read (body data: the opening is recorded). */
export async function openOrderFile(api: ApiClient, orderId: string, fileId: string, mode: 'preview' | 'download'): Promise<{ mode: 'inline' | 'download'; url: string; /* F-OP-127: the viewer reads its bytes */ headers: Record<string, string>; expiresAt: string }> {
  const answer = await api.post(`/sales/orders/${enc(orderId)}/files/${enc(fileId)}/open`, { body: { mode }, schema: openSchema, idempotencyKey: globalThis.crypto.randomUUID() })
  return { mode: answer.open.mode, url: answer.open.url, headers: answer.open.headers, expiresAt: answer.open.expiresAt }
}
// ── end F-SA-237

// ── F-OP-126 (order page N7; review R-14; B-OP-050): the previews of the cards in view, in ONE call ──
const presignedAddress = z.object({ url: z.string(), expiresAt: z.string() })
export const orderFilePreviewsSchema = z.object({
  previews: z.array(
    z.object({
      fileId: z.string(),
      versionNo: z.number(),
      kind: z.enum(['PICTURE', 'PDF', 'OTHER', 'LOCKED']),
      /** PICTURE: the ~320 px small preview (never the original); null until it is made. */
      small: presignedAddress.nullable(),
      /** PDF: at most 3 MiB — page 1 drawn in the browser from `inline`. */
      pdfDrawable: z.boolean(),
      inline: presignedAddress.nullable(),
      /** This call's addresses were spent: ask for it again. */
      later: z.boolean(),
      /** F-OF-104 (B-OF-006, S3; optional until it lands): a picture that never gets a small (HEIC, GIF, TIFF) — stop asking. */
      never: z.boolean().optional(),
    }),
  ),
})
export type OrderFilePreview = z.infer<typeof orderFilePreviewsSchema>['previews'][number]

/**
 * POST /sales/orders/:orderId/files/previews {fileIds 1–24} (orders.view): the cards in view only — an id the reader may not open is
 * simply absent; body data never has an address. Never the generic /files/:id/preview. The addresses go through the browser's path.
 */
export async function readOrderFilePreviews(api: ApiClient, orderId: string, fileIds: readonly string[], signal?: AbortSignal): Promise<OrderFilePreview[]> {
  const answer = await api.post(`/sales/orders/${enc(orderId)}/files/previews`, { body: { fileIds: [...fileIds] }, schema: orderFilePreviewsSchema, signal, reread: true /* PR-14: a read */ })
  // A picture's small address is an <img> src (through the browser's path); a PDF's inline address is read as bytes by the store's reader.
  return answer.previews.map((preview) => ({ ...preview, small: preview.small ? { url: browserAddress(preview.small.url), expiresAt: preview.small.expiresAt } : null }))
}
// ── end F-OP-126
