import { CUSTOMER_NUMBER_KINDS } from '@nexus/factory-domain/sales/customer-numbers'
import { nowOrderSchema, talkBeforeSchema } from '../../lib/record-thread/talk/model'
import { APPROVAL_KINDS } from '@nexus/factory-domain/approvals-out/kinds'
import { z } from 'zod'
import { oksSchema } from '../../lib/record-thread/oks'
import { CHAT_WAIT_PROBLEMS, CHAT_WAIT_STATES } from '@nexus/factory-domain/threads/chat/waiting'
import { partnerSearchAnswer, type PartnerSearchAnswer } from '@nexus/factory-domain/search/partner/contracts'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'

/**
 * Every call the portal frame makes (B-W2b-173), each answer checked against what the API's contracts say (apps/factory-api
 * platform/auth/portal, platform/auth/partners, platform/portal/{tasks,notifications,threads,search}). The web reads only what
 * it uses: a field the API adds never breaks the frame. Words the API gives in both languages (a task's verb, a notification's
 * sentence, an e-mail topic) are factory-domain's own catalogue, said in the page's language; an error's English never is.
 */

const words = z.object({ it: z.string(), en: z.string() })
const legalBlock = z.object({ name: z.string(), lines: z.array(z.string()) })

export const portalMeSchema = z.object({
  user: z.object({ id: z.string(), email: z.string(), displayName: z.string(), locale: z.string(), partnerKind: z.string().nullable(), accessUntil: z.string().nullable(), /** "Confirm it's you" may ask for the password. */ hasPassword: z.boolean().optional() }),
  party: z.object({ id: z.string(), name: z.string(), code: z.string(), kinds: z.array(z.string()) }),
  company: z.object({ id: z.string(), code: z.string(), name: z.string(), timeZone: z.string().optional(), legal: z.object({ it: legalBlock, en: legalBlock }) }),
  session: z.object({ id: z.string(), createdAt: z.string(), idleExpiresAt: z.string(), absoluteExpiresAt: z.string(), stepUpUntil: z.string().nullable(), /** "Keep me signed in" on this device. */ kept: z.boolean().optional() }),
  preview: z.boolean(),
  terms: z.object({ noticeId: z.string(), label: z.string(), acknowledged: z.boolean() }).nullable(),
  termsDue: z.boolean(),
  permissions: z.array(z.string()),
  /** The company shows packages to its customers; absent (an older answer): no. */
  packages: z.boolean().optional(),
  /** Photos and files can be added here; absent (an older answer): yes, and the server says it if not. */
  filesOpen: z.boolean().optional(),
  /** Mail can leave the company's address; absent (an older answer): yes. */
  mailGoes: z.boolean().optional(),
})
export type PortalMe = z.infer<typeof portalMeSchema>

export const fetchPortalMe = (api: ApiClient, signal?: AbortSignal): Promise<PortalMe> => api.get('/portal/me', { schema: portalMeSchema, signal })

const times = z.object({ idleExpiresAt: z.string(), absoluteExpiresAt: z.string() })
/** "Stay signed in": the idle end moves now. */
export const refreshSession = (api: ApiClient) => api.post('/portal/sessions/refresh', { body: {}, schema: times })
/** Ends this browser's portal session (only the portal cookie; an office tab keeps working). */
export const signOutPortal = (api: ApiClient) => api.post('/portal/sign-out', { body: {} })
/** The person's own language (SCM-101). */
export const changeLocale = (api: ApiClient, locale: 'it' | 'en') => api.post('/portal/me/locale', { body: { locale }, schema: z.object({ locale: z.string(), changed: z.boolean() }), idempotencyKey: newIdempotencyKey() })

// ── the one task list (B-W2b-167) ────────────────────────────────────────────────────────────────────────────────────────
export const portalTaskSchema = z.object({
  id: z.string(),
  kind: z.string(),
  verb: words,
  words,
  // owr-s1-19 (lead 04's ask 2026-12-01; owr-s3-21, build/notes/owr-s3-21.md § 4): `record.words` — the label in both languages. Optional
  // until that server lands (absent: undefined); nothing reads it yet (S2's Home will).
  record: z.object({ type: z.string(), id: z.string(), label: z.string(), words: words.optional() }),
  dueAt: z.string().nullable(),
  due: z.enum(['OVERDUE', 'TODAY', 'SOON', 'LATER', 'NONE']),
  askedBy: z.string().nullable(),
  status: z.string(),
  area: z.string(),
  version: z.number(),
  link: z.string(),
  canMarkDone: z.boolean(),
  canUndo: z.boolean(),
  // owr-s1-19 (owr-s3-21 § 4, not landed yet; optional: absent = undefined): the CUSTOMER's own number the label names (never SO- / QT- /
  // RQ-; null: none, or none yet) and what the label says after it (null: nothing). Read by nobody yet (S2's Home will).
  yours: z.object({ kind: z.enum(CUSTOMER_NUMBER_KINDS), seq: z.number(), words }).nullable().optional(),
  detail: words.nullable().optional(),
  // owr-s2-43 (S1's yes; owr-s3-22 #2514): the approval's kind (its code) when the task answers one of the party's own approvals; ABSENT on
  // every other task (no key). The order page reads it (order-tasks: its rows); nothing guesses the kind from the label's words any more.
  approval: z.enum(APPROVAL_KINDS).optional(),
  /** The deposit a task asks to pay; absent on every other task. */
  depositRequestId: z.string().optional(),
})
export type PortalTask = z.infer<typeof portalTaskSchema>

// owr-s1-19: the answer's `badges` (the rail's and the phone bar's counts by area) are not read any more — no part of the frame draws a
// task count (the design's rail and phone bar have none); zod drops the field. The server still sends it (GET /portal/tasks, /portal/home).
export const portalTasksSchema = z.object({
  asOf: z.string(),
  items: z.array(portalTaskSchema),
  counts: z.object({ open: z.number(), overdue: z.number(), dueSoon: z.number() }),
  live: z.object({ events: z.array(z.string()) }),
})
export type PortalTasks = z.infer<typeof portalTasksSchema>

export const fetchTasks = (api: ApiClient, signal?: AbortSignal) => api.get('/portal/tasks', { query: { state: 'OPEN' }, schema: portalTasksSchema, signal })
const oneTask = z.object({ task: portalTaskSchema })
export const markTaskDone = (api: ApiClient, task: Pick<PortalTask, 'id' | 'version'>) => api.post(`/portal/tasks/${encodeURIComponent(task.id)}/done`, { body: { version: task.version }, schema: oneTask, idempotencyKey: newIdempotencyKey() })
export const undoTask = (api: ApiClient, taskId: string) => api.post(`/portal/tasks/${encodeURIComponent(taskId)}/undo`, { body: {}, schema: oneTask, idempotencyKey: newIdempotencyKey() })

// ── the bell (B-W2b-167) ─────────────────────────────────────────────────────────────────────────────────────────────────
export const portalNotificationSchema = z.object({
  id: z.string(),
  record: z.object({ type: z.string(), id: z.string(), label: z.string() }),
  sentence: words,
  link: z.string(),
  read: z.boolean(),
  createdAt: z.string(),
  group: z.object({ key: z.string(), count: z.number(), ids: z.array(z.string()) }),
})
export type PortalNotification = z.infer<typeof portalNotificationSchema>

const notificationsSchema = z.object({ asOf: z.string(), unread: z.number(), complete: z.boolean(), items: z.array(portalNotificationSchema), nextCursor: z.string().nullable() })
export type PortalNotifications = z.infer<typeof notificationsSchema>
const countsSchema = z.object({ asOf: z.string(), unread: z.number(), complete: z.boolean() })

export const fetchNotifications = (api: ApiClient, signal?: AbortSignal) => api.get('/portal/notifications', { query: { limit: 30 }, schema: notificationsSchema, signal })
export const fetchUnread = (api: ApiClient, signal?: AbortSignal) => api.get('/portal/notifications/counts', { schema: countsSchema, signal })
export const markRead = (api: ApiClient, body: { ids: string[] } | { all: true }) => api.post('/portal/notifications/read', { body: { ...body, read: true }, schema: z.object({ changed: z.number() }), idempotencyKey: newIdempotencyKey() })

// ── e-mail settings (B-W2b-167, COL-063) ─────────────────────────────────────────────────────────────────────────────────
export const EMAIL_FREQUENCIES = ['INSTANT', 'DAILY', 'WEEKLY', 'OFF'] as const
export type EmailFrequency = (typeof EMAIL_FREQUENCIES)[number]
export const emailSettingsSchema = z.object({
  topics: z.array(z.object({ topic: z.string(), frequency: z.enum(EMAIL_FREQUENCIES), locked: z.boolean(), stored: z.boolean(), words, reason: words.nullable() })),
  nonEssentialOff: z.boolean(),
})
export type EmailSettings = z.infer<typeof emailSettingsSchema>
export const fetchEmailSettings = (api: ApiClient, signal?: AbortSignal) => api.get('/portal/email-settings', { schema: emailSettingsSchema, signal })
export const saveEmailSettings = (api: ApiClient, body: { topics?: { topic: string; frequency: EmailFrequency }[]; nonEssential?: EmailFrequency }) =>
  api.request('PUT', '/portal/email-settings', { body, schema: emailSettingsSchema, idempotencyKey: newIdempotencyKey() })

// ── My access (B-W2b-162) ────────────────────────────────────────────────────────────────────────────────────────────────
export const myAccessSchema = z.object({
  kind: z.string().nullable(),
  role: z.object({ key: z.string(), name: z.string(), seesPrices: z.boolean(), admin: z.boolean() }).nullable(),
  capabilities: z.array(z.string()),
  allows: z.array(z.object({ permission: z.string() })),
  accessUntil: z.string().nullable(),
  accessEndsSoon: z.boolean(),
  admins: z.array(z.object({ id: z.string(), displayName: z.string() })),
  preview: z.boolean(),
})
export type MyAccess = z.infer<typeof myAccessSchema>
export const fetchMyAccess = (api: ApiClient, signal?: AbortSignal) => api.get('/portal/access', { schema: myAccessSchema, signal })

// ── search (B-W2b-168, SAL-084) ──────────────────────────────────────────────────────────────────────────────────────────
export const searchPortal = (api: ApiClient, q: string, signal?: AbortSignal): Promise<PartnerSearchAnswer> => api.get('/portal/search', { query: { q }, schema: partnerSearchAnswer, signal })

// ── a record's conversation (B-W2b-168, COL-059, COL-060) ────────────────────────────────────────────────────────────────
// TH-5 follow-up (B-TH-253): + the record's date as its partner view gives it (a project's target date), kept, not dropped.
const partnerRecord = z.object({ type: z.string(), id: z.string(), theirRef: z.string().nullable(), ourRef: z.string().nullable(), subtitle: z.string().nullable(), status: z.string().nullable(), date: z.string().nullable().optional() })
export type PartnerRecord = z.infer<typeof partnerRecord>
// ---- pt-w2 W2.1 (lane pt-, S1, S6): what the server's partner read sends besides (apps/factory-api platform/threads/partner/contract.ts)
// — a file's kind, type, state and lock; the shared message a message answers or corrects and the newest that corrects it (their quote
// as THIS reader may read it: who wrote it by kind, erased, mine, the files it may open). Every new field optional: an older answer
// still reads. The schema names no office field (no author id, no audience, no mail, no amount): zod drops what it does not name.
const partnerLink = z.object({
  id: z.string(),
  authorName: z.string().nullable(),
  excerpt: z.string(),
  at: z.string(),
  authorKind: z.string().optional(),
  erased: z.boolean().optional(),
  deleted: z.boolean().optional().catch(undefined), // owr-s1-5 (S1-contract § 1): the quoted message was deleted for everyone
  mine: z.boolean().optional(),
  fileCount: z.number().int().optional(),
  firstFile: z.object({ id: z.string(), kind: z.string(), contentType: z.string() }).nullable().optional(),
})
export type PartnerLinkRead = z.infer<typeof partnerLink>
// ---- end pt-w2 W2.1
const partnerMessage = z.object({
  id: z.string(),
  side: z.enum(['COMPANY', 'PARTNER']),
  channel: z.string(),
  author: z.object({ name: z.string().nullable(), mine: z.boolean(), /** The factory wrote it for one of its designers (never who). */ fromDesigner: z.boolean().optional().catch(undefined) }),
  body: z.string(),
  attachments: z.array(
    z.object({
      id: z.string(),
      originalName: z.string(),
      sizeBytes: z.number(),
      // pt-w2 W2.1: its kind, type and state; `locked` (PRICED, MEASUREMENTS): counted "locked", never named, never opened.
      kind: z.string().optional(),
      contentType: z.string().optional(),
      status: z.string().optional(),
      locked: z.string().optional(),
      // owr-s1-25 (the Owner's 2A): a voice note's kept length in whole seconds (absent when it kept none).
      seconds: z.number().int().positive().optional(),
    }),
  ),
  // B-TH-273 (B-TH-079, thread-G09): its writer was erased after a privacy request ("Message removed after a privacy request").
  erased: z.boolean().optional(),
  // pt-w2 W2.1: the message it answers / corrects (its own links), the newest that corrects it. pt-fx1 R-4 (defence in depth): a link
  // the web cannot read is dropped — the thread still reads, and nothing it does not name reaches the face.
  replyTo: partnerLink.nullable().optional().catch(undefined),
  corrects: partnerLink.nullable().optional().catch(undefined),
  correctedBy: z.object({ id: z.string(), at: z.string() }).nullable().optional().catch(undefined),
  at: z.string(),
  // owb-po6.4 (server po2.3): a quiet line — a SYSTEM line of the factory's or your team's change, drawn from its key and args (no bubble).
  event: z.object({ key: z.string(), args: z.record(z.string(), z.union([z.string(), z.number()])), count: z.number().int().min(1), whom: z.object({ name: z.string().nullable(), you: z.boolean().optional(), hidden: z.boolean().optional() }).passthrough().nullable().optional().catch(undefined) /* owr-s1-5: a person line's face (never args.whom on the portal) */, who: z.object({ name: z.string().nullable(), you: z.boolean().optional(), hidden: z.boolean().optional() }).passthrough().nullable().optional().catch(undefined) /* owr-s1-c2: who made it, when the portal may name them */, line: z.object({ words: z.string(), pieces: z.number().int() }).nullable().optional().catch(undefined) /* owr-s1-c2 */ }).nullable().optional().catch(undefined),
  // owr-s1-5 (S1-contract § 3; owr-s1-2): deleted for everyone (`deleted: { at }`; never its old text on the portal) and the writer's profile key.
  deleted: z.object({ at: z.string() }).nullable().optional().catch(undefined),
  authorFaceKey: z.string().nullable().optional().catch(undefined),
  authorRole: z.object({ en: z.string(), it: z.string() }).nullable().optional().catch(undefined), // owr-s1-c2 (walk W3): a named factory writer's role
  // Session 5 (N23 N24): what a post of the factory floor is; a paper of theirs that waits for the office (its name never comes here).
  floorKind: z.enum(['UPDATE', 'QUESTION']).optional().catch(undefined),
  fileWaits: z.literal(true).optional().catch(undefined),
  byHand: z.literal(true).optional().catch(undefined),
  // Somebody of the factory opened the chat since (the company, never who).
  seen: z.literal(true).optional().catch(undefined),
  oks: oksSchema.optional().catch(undefined), // "OK" and "Later" with one tap: colleagues by name, the factory's people only counted
  // owr-s1-7b (S1-contract § 4 "Mentions"): the people of this chat the message names, as faces (a hidden face carries no name).
  mentions: z.array(z.object({ name: z.string().nullable().catch(null), you: z.boolean().catch(false), hidden: z.boolean().catch(false) }).passthrough()).optional().catch(undefined),
})
export type PartnerMessageRead = z.infer<typeof partnerMessage>
/** One message of the person in its ten seconds on the server (lib/record-thread/waiting). */
const partnerWaiting = z.object({
  id: z.string(),
  state: z.enum(CHAT_WAIT_STATES),
  body: z.string(),
  attachments: z.array(z.object({ id: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number(), seconds: z.number().optional() })),
  at: z.string(),
  inMs: z.number(),
  problem: z.enum(CHAT_WAIT_PROBLEMS).nullable().catch('OTHER'),
  messageId: z.string().nullable(),
  replyToMessageId: z.string().nullable(),
})
export interface PartnerWaiting extends z.infer<typeof partnerWaiting> {
  /** The moment it goes, by this screen's clock. */
  readonly until: number
}
export const partnerWaitingFrom = (read: z.infer<typeof partnerWaiting>, now: number = Date.now()): PartnerWaiting => ({ ...read, until: now + read.inMs })

export const partnerThreadSchema = z.object({
  record: partnerRecord,
  thread: z.object({ id: z.string(), status: z.string() }).nullable(),
  messages: z.array(partnerMessage),
  nextCursor: z.string().nullable(),
  /** The person's own messages that have not gone yet (absent: none). */
  waiting: z.array(partnerWaiting).optional().catch(undefined),
  composer: z.object({ canPost: z.boolean(), reason: z.string().nullable(), words: z.string().nullable(), replyByEmail: z.boolean(), hint: z.string().nullable() }),
  // B-TH-229 (B-TH-027): the person's own reading — what is new to them since their own last visit (never anyone else's).
  reading: z.object({ lastReadMessageId: z.string().nullable(), newCount: z.number().int(), firstNewMessageId: z.string().nullable() }).nullable().optional(),
  // The factory's designers who write with the customer on this order (first names); absent: none.
  designers: z.array(z.string()).optional().catch(undefined),
  // The talk before this order; and the order a sent order is now (then nothing new is written here).
  before: talkBeforeSchema,
  now: nowOrderSchema,
})
export type PartnerThreadRead = z.infer<typeof partnerThreadSchema>

const recordPath = (type: string, id: string) => `/portal/threads/${encodeURIComponent(type)}/${encodeURIComponent(id)}`
/** The conversation's page (older pages on scroll). */
export const THREAD_PAGE = 50
/** A page of the conversation, newest first (pt-w2 W2.3: a jump reads pages of 200, the API's most). */
export const fetchThread = (api: ApiClient, type: string, id: string, cursor?: string | null, signal?: AbortSignal, limit: number = THREAD_PAGE) =>
  api.get(recordPath(type, id), { query: { limit, ...(cursor ? { cursor } : {}) }, schema: partnerThreadSchema, signal })
export const postMessage = (api: ApiClient, type: string, id: string, body: string, idempotencyKey: string, options: { askFactoryDesigner?: boolean; replyToMessageId?: string | null; mentions?: readonly string[]; /** The files that stand in the box, already up. */ attachments?: readonly string[] } = {}) =>
  api.post(`${recordPath(type, id)}/messages`, {
    // F-CP-156 (B-CP-079): the ask rides on the post only when ticked (the body names no person: the slot is the office's).
    // pt-w2 W2.3 (S.6): Reply sends the message it answers (a refusal is a 409 in words, nothing written); never a correction.
    // owr-s1-7b: the people of the chat the text names (ids still written in it, at most 20); none: no key.
    body: { body, ...(options.askFactoryDesigner ? { askFactoryDesigner: true } : {}), ...(options.replyToMessageId ? { replyToMessageId: options.replyToMessageId } : {}), ...(options.mentions && options.mentions.length > 0 ? { mentions: [...options.mentions] } : {}), ...(options.attachments && options.attachments.length > 0 ? { attachments: [...options.attachments] } : {}) },
    schema: z.object({ message: partnerMessage, designerAsk: designerAskSchema.nullable().optional() }),
    idempotencyKey,
  })
/** What a post says beside its words. */
export type PostOptions = Parameters<typeof postMessage>[5]
const waitingAnswer = z.object({ waiting: partnerWaiting })
const waitingPath = (id: string, act: 'undo' | 'send') => `/portal/threads/waiting/${encodeURIComponent(id)}/${act}`
/** The box's Send: checked as a post, then it waits its ten seconds on the server before the factory reads it. */
export const writeMessage = async (api: ApiClient, type: string, id: string, body: string, idempotencyKey: string, options: NonNullable<PostOptions> = {}) => {
  const answer = await api.post(`${recordPath(type, id)}/messages/waiting`, {
    body: { body, ...(options.askFactoryDesigner ? { askFactoryDesigner: true } : {}), ...(options.replyToMessageId ? { replyToMessageId: options.replyToMessageId } : {}), ...(options.mentions && options.mentions.length > 0 ? { mentions: [...options.mentions] } : {}), ...(options.attachments && options.attachments.length > 0 ? { attachments: [...options.attachments] } : {}) },
    schema: waitingAnswer.extend({ designerAsk: designerAskSchema.nullable().optional() }),
    idempotencyKey,
  })
  return { waiting: partnerWaitingFrom(answer.waiting), designerAsk: answer.designerAsk ?? null }
}
export const takeBackMessage = async (api: ApiClient, id: string, idempotencyKey: string): Promise<PartnerWaiting> => partnerWaitingFrom((await api.post(waitingPath(id, 'undo'), { body: {}, schema: waitingAnswer, idempotencyKey })).waiting)
export const sendWaitingMessage = async (api: ApiClient, id: string): Promise<PartnerWaiting> => partnerWaitingFrom((await api.post(waitingPath(id, 'send'), { body: {}, schema: waitingAnswer })).waiting)

// ---- what waits for the customer's answer in a chat, as cards; one tap says yes (some seconds with Undo) -----------------
const chatCard = z.object({
  id: z.string(),
  kind: z.enum(['DESIGN', 'CHANGE', 'PRICE', 'DATE', 'OTHER']).catch('OTHER'),
  requests: z.array(z.object({ id: z.string(), version: z.number(), files: z.array(z.string()).optional() })),
  about: z.object({ it: z.string(), en: z.string() }).nullable(),
  question: z.string().nullable(),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  pictures: z.array(z.object({ id: z.string(), originalName: z.string(), contentType: z.string() })),
  files: z.number(),
  priced: z.boolean(),
  /** Absent: this person sees no prices (the API leaves it out). */
  money: z.object({ currency: z.string(), now: z.number(), before: z.number().nullable(), extra: z.boolean() }).nullable().optional(),
  answers: z.enum(['YOU', 'COLLEAGUE']),
  who: z.array(z.string()),
  oneTap: z.boolean(),
  dueAt: z.string(),
})
export type ChatCardRead = z.infer<typeof chatCard>
const cardsPath = (type: string, id: string) => `/portal/chat/threads/${encodeURIComponent(type)}/${encodeURIComponent(id)}/cards`
const chatSaid = z.object({ holdIds: z.array(z.string()), yes: z.number(), change: z.number(), inMs: z.number() })
export type ChatSaidRead = z.infer<typeof chatSaid>
/** The open questions of the chat, and what this person answered there a moment ago (the answer itself: customer/answers, one way for every page). */
export const fetchChatCards = (api: ApiClient, type: string, id: string, signal?: AbortSignal): Promise<{ cards: ChatCardRead[]; said: ChatSaidRead | null }> =>
  api.get(cardsPath(type, id), { schema: z.object({ cards: z.array(chatCard), said: chatSaid.nullable().default(null) }), signal })

// ---- F-CP-156 (customer page plan C7, D12; 12 §5; B-CP-078, B-CP-079): "Ask <name>, factory designer" ------------------------------
// GET /portal/factory-designer → the ONE name the customer may ask (the designer while active, else the backup; null: none) — never an
// id, an e-mail, a role, or whether two names exist (W-CP-5). A post's answer says whether the designer was asked (asked: the name;
// not asked: the day's asks are used up and the message reached the team); its words are the API's, the page says its own.
const designerAskSchema = z.object({ asked: z.boolean(), name: z.string().nullable(), words: z.string() })
export type DesignerAskRead = z.infer<typeof designerAskSchema>
export const fetchFactoryDesigner = (api: ApiClient, signal?: AbortSignal): Promise<string | null> =>
  api.get('/portal/factory-designer', { schema: z.object({ name: z.string().nullable() }), signal }).then((answer) => answer.name)
// ---- end F-CP-156
// ---- B-TH-286 (B-TH-091; wall W08): the conversation's pins as a portal reader may see them — only the pins of messages shared with its
// own customer (the API's partner policy), never an office note's pin and never who pinned it.
const partnerPin = z.object({
  messageId: z.string(),
  pinnedAt: z.string(),
  message: z.object({ authorName: z.string().nullable(), excerpt: z.string(), at: z.string(), attachmentCount: z.number().int(), removed: z.boolean() }),
})
export type PartnerPinRead = z.infer<typeof partnerPin>
export const fetchPins = (api: ApiClient, type: string, id: string, signal?: AbortSignal) =>
  api.get(`/threads/${encodeURIComponent(type)}/${encodeURIComponent(id)}/pins`, { schema: z.object({ pins: z.array(partnerPin) }), signal }).then((answer) => answer.pins)
// ---- end B-TH-286
// B-TH-229: the person read the conversation up to a message (a preview of the portal by the office writes nothing: the API's rule).
export const markThreadRead = (api: ApiClient, type: string, id: string, messageId: string) =>
  api.post(`${recordPath(type, id)}/read`, { body: { messageId }, schema: z.object({ reading: z.object({ newCount: z.number().int(), firstNewMessageId: z.string().nullable().optional() }).passthrough() }), idempotencyKey: newIdempotencyKey() })

// ── the portal terms (B-W2b-159) ─────────────────────────────────────────────────────────────────────────────────────────
export const termsSchema = z.object({
  notice: z.object({ id: z.string(), label: z.string(), versionNo: z.number(), publishedAt: z.string().nullable(), locale: z.string(), body: z.string(), languages: z.array(z.string()), languageReady: z.boolean() }).nullable(),
  acknowledged: z.boolean(),
})
export type PortalTerms = z.infer<typeof termsSchema>
export const fetchTerms = (api: ApiClient, locale: string, signal?: AbortSignal) => api.get('/portal/terms', { query: { locale }, schema: termsSchema, signal })

// ---- owr-s1-7 step 7.4 (P1; prototype ui.js:136 `pageCount('orders')`): the menu's Orders row counts the orders the reader may see —
// the orders list's own count over every chip (`chip=ALL`), one row read (`limit=1`); only the count is kept. A failed read: no count.
// owr-s2-fl3 (plan row 8; prototype ui.js:137 counts drafts): + `drafts=true` — a draft keeper's Draft orders count too (the API's rule:
// anyone without the draft right counts as before).
const orderCountSchema = z.object({ count: z.number() })
export const fetchOrderCount = (api: ApiClient, signal?: AbortSignal): Promise<number> =>
  api.get('/portal/sales-orders', { query: { chip: 'ALL', limit: 1, drafts: 'true' }, schema: orderCountSchema, signal }).then((answer) => answer.count)

// owr-s4-f3 (PRODUCTS row 12; prototype ui.js:145, :161 `pageCount('prices')`): the menu's Prices row carries the red count of the lines
// not equal — S4's ONE count (GET /portal/pricing/prices/not-equal: the Prices sheet's own build and compare; 403 without the price grain).
const notEqualSchema = z.object({ notEqual: z.number() })
export const fetchPricesNotEqual = (api: ApiClient, signal?: AbortSignal): Promise<number> =>
  api.get('/portal/pricing/prices/not-equal', { schema: notEqualSchema, signal }).then((answer) => answer.notEqual)
