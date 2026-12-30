import { isApiError, issuePath, type ApiError } from '../../../lib/api/errors'
import type { DraftFile } from '../../../lib/record-thread/attachments/model'
import { audienceOf, type ComposerDraft, type FloorWork, type SwitchNote } from '../../../lib/record-thread/composer/model'
import { settleOutbox, type OutboxItem } from '../../../lib/record-thread/model'
import type { Recipient } from '../../../lib/record-thread/send-check/model'
import type { MailOf } from '../../../lib/mail-now/view/MailNowLine'
import type { ApiMessage, MailNames } from '../../../record-panels/api'
import type { Reading, ThreadHead } from './api'
import type { OfficeMessage, WaitingMail } from './api' // B-TH-255
import type { ThreadDone } from './api' // B-TH-288
import type { NowOrder, TalkBefore } from '../../../lib/record-thread/talk/model'
import type { WaitingMessage } from './waiting'
import type { ContactStep } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall

/**
 * The office thread's state and its pure steps (B-TH-212): what the server said (the messages, page by page) and what the person
 * is doing (the draft, its files and recipients, the outbox) are kept APART, so a live re-read replaces the first and never touches
 * the second (T4-F06: "a live read never drops the draft"). Errors become this app's words here.
 */

export interface ServerThread {
  status: 'loading' | 'ready' | 'error' | 'forbidden'
  /** tw- W2.4 (B6): forbidden only until the person confirms it is them (the second step): the feed says how. */
  stepUp?: boolean
  /** owr-s1-c2 (N10): + its id — a read mark names a message of THIS thread only. */
  thread: { id?: string; status: 'OPEN' | 'CLOSED'; version: number; partyId: string | null } | null
  /** Oldest first. B-TH-255: the office read's messages (erased, an inbound mail's files not kept). */
  messages: OfficeMessage[]
  cursor: string | null
  more: boolean
  older: 'idle' | 'loading' | 'failed'
  // ---- B-TH-229: the reader's own reading (B-TH-027) and the office head (B-TH-028), as the newest read said
  reading?: Reading | null
  head?: ThreadHead
  // ---- end B-TH-229
  /** B-TH-255 (B-TH-079, T4-F10): the mail for this conversation that waits for a person, as the newest read said (null: none). */
  waitingMail?: WaitingMail | null
  /** B-TH-288 (B-TH-093, T1-F13): marked done — when and by whom (null: open work; undefined: the read did not say). Office only. */
  done?: ThreadDone | null
  /** F-SA-244 (B-SA-048): the record whose conversation this is, when it is another record's (a change request's: its order's). */
  place?: { type: string; id: string } | null
  /** The designer's wall: a factory designer's contact with this record's customer (undefined: no designer, or not read yet). */
  contact?: ContactStep
  /** An order's page: whom a message for the floor can reach now (undefined: another record, or not read yet). */
  floorWork?: { readonly state: 'NOT_STARTED' | 'OVER' | 'RUNS'; readonly work: readonly FloorWork[] }
  /** The talk before this order, and the order a sent order is now (lib/record-thread/talk): each only where it is so. */
  before?: TalkBefore
  now?: NowOrder
  /** Nobody of the customer can sign in to the portal now, as the newest read said. */
  noPortal?: true
  /** The reader's own messages for the customer that have not gone (./waiting.ts). */
  waiting?: readonly WaitingMessage[]
}

export interface Work {
  draft: ComposerDraft
  notes: readonly SwitchNote[]
  files: DraftFile[]
  to: Recipient[]
  cc: Recipient[]
  subject: string
  outbox: OutboxItem[]
  /** B-TH-289 (B-TH-096): "Remind me in 3 days if no answer" ticked for the message being written (to the customer only). */
  followUp?: boolean
}

export const EMPTY_SERVER: ServerThread = { status: 'loading', thread: null, messages: [], cursor: null, more: false, older: 'idle' }

const byTime = (a: ApiMessage, b: ApiMessage) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at < b.at ? -1 : 1)

/**
 * The newest page read again (on arrival, after a send, on a live hint): the newest messages are replaced, the older pages the
 * person already loaded stay; the work is not part of it.
 */
export function applyNewest(server: ServerThread, page: { thread: ServerThread['thread']; messages: readonly OfficeMessage[]; nextCursor: string | null; noPortal?: true | undefined; reading?: Reading | null; head?: ThreadHead; /* B-TH-255 */ waitingMail?: WaitingMail | null; /* the designer's wall */ contact?: ContactStep; /* B-TH-288 */ done?: ThreadDone | null; /* F-SA-244 */ place?: { type: string; id: string } | null; floorWork?: ServerThread['floorWork']; before?: TalkBefore | undefined; now?: NowOrder | undefined; waiting?: readonly WaitingMessage[] }): ServerThread {
  const fresh = new Map(page.messages.map((message) => [message.id, message]))
  const oldestFresh = page.messages.length > 0 ? [...page.messages].sort(byTime)[0].at : null
  const kept = server.status === 'ready' && oldestFresh !== null ? server.messages.filter((message) => !fresh.has(message.id) && message.at < oldestFresh) : []
  const loadedOlder = kept.length > 0
  return {
    status: 'ready',
    thread: page.thread,
    messages: withCorrections([...kept, ...page.messages].sort(byTime)), // tw- W1.4 (Z8)
    cursor: loadedOlder ? server.cursor : page.nextCursor,
    more: loadedOlder ? server.more : page.nextCursor !== null,
    older: 'idle',
    // B-TH-229
    reading: page.reading === undefined ? server.reading : page.reading,
    head: page.head ?? server.head,
    // B-TH-255: a read that says nothing of it keeps what the last one said.
    waitingMail: page.waitingMail === undefined ? server.waitingMail : page.waitingMail,
    // B-TH-288: the same for Done.
    done: page.done === undefined ? server.done : page.done,
    // F-SA-244: every read says where the conversation is (none named: its own).
    place: page.place ?? null,
    ...(page.contact ? { contact: page.contact } : {}),
    ...(page.floorWork ? { floorWork: page.floorWork } : {}),
    ...(page.before ? { before: page.before } : {}),
    ...(page.now ? { now: page.now } : {}),
    ...(page.noPortal ? { noPortal: page.noPortal } : {}),
    // The newest page says them all: one it no longer names went, or was taken back.
    waiting: page.waiting ?? [],
  }
}

/** An older page (the top of the list, or a jump's pages at once): added at the top. */
export function applyOlder(server: ServerThread, page: { messages: readonly OfficeMessage[]; nextCursor: string | null }): ServerThread {
  const ids = new Set(server.messages.map((message) => message.id))
  return { ...server, messages: withCorrections([...page.messages.filter((message) => !ids.has(message.id)), ...server.messages].sort(byTime)), cursor: page.nextCursor, more: page.nextCursor !== null, older: 'idle' }
}

// ---- tw- W1.4 (Z8, 13-backend §1.4; B10, 10-design §6) -------------------------------------------------------------------------
/**
 * A correction that arrives live names the message it corrects; that message may sit on an older page the live re-read keeps as it
 * was — so it says "Corrected" at once from the new message (no read). The newest correction wins; a newer one the server named stays.
 */
export function withCorrections(messages: readonly OfficeMessage[]): OfficeMessage[] {
  const latest = new Map<string, { id: string; at: string }>()
  for (const message of messages) {
    const corrected = message.corrects?.id
    if (!corrected) continue
    const known = latest.get(corrected)
    if (!known || known.at < message.at) latest.set(corrected, { id: message.id, at: message.at })
  }
  if (latest.size === 0) return [...messages]
  return messages.map((message) => {
    const by = latest.get(message.id)
    if (!by || (message.correctedBy && message.correctedBy.at >= by.at)) return message
    return { ...message, correctedBy: by }
  })
}
// ---- end tw- W1.4

/**
 * A message taken back before it went stands in the box again: its words first, then what was typed since; its files with the ones there now; whom it
 * answered. What was typed since for the office or the floor is asked about before it goes to the customer with it (`crossed`).
 */
export function backInBox(work: Work, kept: Pick<Work, 'draft' | 'files'>): Work {
  const typed = work.draft.body.trim()
  const from = audienceOf(work.draft)
  return {
    ...work,
    draft: { ...kept.draft, body: [kept.draft.body, typed].filter(Boolean).join('\n'), ...(typed && from !== 'customer' ? { crossed: from } : {}) },
    notes: [],
    files: [...kept.files, ...work.files.filter((file) => !kept.files.some((one) => one.key === file.key || (one.fileId !== undefined && one.fileId === file.fileId)))],
  }
}

/** After a re-read: the outbox items the server now lists leave; the draft, files and recipients stay as they are. */
export function afterRead(work: Work, server: ServerThread): Work {
  const ids = new Set(server.messages.map((message) => message.id))
  const outbox = settleOutbox(work.outbox, ids)
  return outbox.length === work.outbox.length ? work : { ...work, outbox }
}

// ---- B-TH-229 (T1-F04): marking the thread read for the person, forward only, once --------------------------------------------

const ahead = (a: { id: string; at: string }, b: { id: string; at: string } | null): boolean => b === null || a.at > b.at || (a.at === b.at && a.id > b.id)

export interface ReadMarker {
  /** A message was on screen for a second: mark read up to it when it is later than the mark (one call at a time; the latest wins). */
  seen: (message: { id: string; at: string }) => void
  /** The mark the server holds (its reading's last read message), so an older message never sends. */
  known: (message: { id: string; at: string } | null) => void
}

/**
 * The person's read mark as the container moves it: only forward, never twice for the same message, one call in flight (a later
 * message seen meanwhile goes right after). A failed call is forgotten quietly (the next message seen tries again): a mark is the
 * reader's own convenience, never a "seen by" record.
 */
/** tw- fx2 (walk: up to 25 `POST …/read` a session): at most one mark in this many ms. */
export const READ_MARK_GAP_MS = 5_000

export function readMarker(
  send: (messageId: string) => Promise<void>,
  // tw- fx2: the clock and the timer, for the 5 s gap (a test passes its own; gapMs 0: no gap).
  options: { readonly gapMs?: number; readonly now?: () => number; readonly later?: (run: () => void, ms: number) => unknown } = {},
): ReadMarker {
  const gapMs = options.gapMs ?? READ_MARK_GAP_MS
  const now = options.now ?? (() => Date.now())
  const later = options.later ?? ((run: () => void, ms: number) => setTimeout(run, ms))
  let mark: { id: string; at: string } | null = null
  let flying: { id: string; at: string } | null = null
  let next: { id: string; at: string } | null = null
  // tw- fx2: the newest message ever sent (never sent twice, even after a failed call) and when; a wait for the gap in progress.
  let lastSent: string | null = null
  let lastAt = Number.NEGATIVE_INFINITY
  let waiting = false
  const go = (target: { id: string; at: string }) => {
    if (target.id === lastSent) return
    const wait = lastAt + gapMs - now()
    if (wait > 0) {
      next = ahead(target, next) ? target : next
      if (!waiting) {
        waiting = true
        later(() => {
          waiting = false
          const queued = next
          next = null
          if (queued && ahead(queued, mark) && !flying) go(queued)
        }, wait)
      }
      return
    }
    flying = target
    lastSent = target.id
    lastAt = now()
    send(target.id)
      .then(() => {
        if (ahead(target, mark)) mark = target
      })
      .catch(() => undefined)
      .finally(() => {
        flying = null
        if (waiting) return
        const queued = next
        next = null
        if (queued && ahead(queued, mark)) go(queued)
      })
  }
  return {
    seen: (message) => {
      if (!ahead(message, mark)) return
      if (flying || waiting) {
        if ((!flying || ahead(message, flying)) && ahead(message, next)) next = message
        return
      }
      go(message)
    },
    known: (message) => {
      if (message && ahead(message, mark)) mark = message
    },
  }
}
// ---- end B-TH-229

/** A failed first read: no right (the thread is not drawn) or a fault (Try again; the box keeps the text). */
export const readStatusOf = (error: unknown): 'forbidden' | 'error' => (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'step_up') ? 'forbidden' : 'error')
/** tw- W2.4 (B6): the read waits for the second step (403 `stepUp`), not for a right. */
export const stepUpOf = (error: unknown): boolean => isApiError(error) && error.kind === 'step_up'

const paths = (error: ApiError) => error.issues.map((issue) => issuePath(issue).replace(/\./g, '/'))

export const NO_MAIL_NAMES: MailNames = Object.freeze({ goesOn: [], companies: [] })
/**
 * In whose name the mail in the box goes (a customer that all companies share): the company of the mail it answers, corrects or whose
 * answer it answers; else the one of this page. Null: the record has its own company, or it is not read yet.
 */
export function inWhoseName(names: MailNames, page: string | null, linked: string | null): MailOf | null {
  const goesOn = linked === null ? undefined : names.goesOn.find((one) => one.messageId === linked)?.companyId
  const company = names.companies.find((one) => one.id === (goesOn ?? page))
  return company ? { name: company.name, from: company.from, mayWrite: company.mayWrite, who: company.who, answers: goesOn !== undefined } : null
}

/** Why a message did not go, as a card says it (a key of record-thread-card `reason.*`). */
export function sendReason(error: unknown): string {
  if (!isApiError(error)) return 'reason.network'
  if (paths(error).includes('refusal/NO_SENDER')) return 'reason.noSender' // glitch hunt C10: no mail can go from here yet
  if (paths(error).includes('refusal/NO_PRICES')) return 'reason.noPrices'
  if (error.kind === 'conflict' && paths(error).some((path) => path === 'refusal/OTHER_PARTY' || path === 'refusal/HIDDEN_OUTSIDE')) return 'reason.outside'
  switch (error.kind) {
    case 'unavailable':
      return 'reason.unavailable'
    case 'forbidden':
    case 'step_up':
    case 'signed_out':
      return 'reason.forbidden'
    case 'conflict':
      return 'reason.conflict'
    case 'invalid':
      return 'reason.refused'
    default:
      return 'reason.failed'
  }
}

/**
 * A refused reply that needs the person to change it goes back into the box with the notice (record-thread-send `notice.*`): another
 * customer's address without the tick, a blind copy outside, a refused address. Anything else stays in the feed as "Not sent ·
 * Retry" (a lost answer, a fault: the same key is sent again).
 */
export function replyRefusal(error: unknown): string | null {
  if (!isApiError(error)) return null
  const where = paths(error)
  // Glitch hunt C10: no mail can go from here yet (no ready sending address) — the text back in the box, never a Retry that fails the same way.
  if (where.includes('refusal/NO_SENDER')) return 'notice.noSender'
  if (where.includes('refusal/NO_PRICES')) return 'notice.noPrices'
  if (where.includes('refusal/NOT_THIS_COMPANY')) return 'notice.notThisCompany'
  if (where.includes('refusal/OTHER_COMPANY_PAPER')) return 'notice.otherCompanyPaper'
  if (error.kind === 'conflict' && where.includes('refusal/OTHER_PARTY')) return 'notice.outside'
  if (error.kind === 'conflict' && where.includes('refusal/HIDDEN_OUTSIDE')) return 'notice.hidden'
  if (error.kind === 'invalid' && where.some((path) => /^body\/(to|cc|bcc)(\/|$)/.test(path))) return 'notice.badRecipient'
  return null
}

/** The check's problem in the send catalogue's words, and whether a retry may help. */
export function checkProblemOf(error: unknown): { problem: string; retry: boolean } {
  if (!isApiError(error)) return { problem: 'problem.failed', retry: true }
  switch (error.kind) {
    case 'forbidden':
    case 'step_up':
    case 'signed_out':
      return { problem: 'problem.forbidden', retry: false }
    case 'not_found':
      return { problem: 'problem.notFound', retry: false }
    case 'unavailable':
    case 'rate_limited':
      return { problem: 'problem.unavailable', retry: true }
    default:
      return { problem: 'problem.failed', retry: true }
  }
}

/** Why an upload failed (a key of record-thread-attach `failed.*`). */
export function uploadReason(error: unknown, storeFailed: boolean): string {
  if (storeFailed) return 'failed.store'
  if (!isApiError(error)) return 'failed.failed'
  if (error.kind === 'invalid') return paths(error).includes('body/partyId') ? 'failed.otherParty' : 'failed.refused'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'failed.forbidden'
  return 'failed.failed'
}

// ---- B-TH-236 / B-TH-237: refusals in this app's words, by the API's code at `refusal/<CODE>` -----------------------------------

/** The code of a refusal at `refusal/<CODE>` (a 409 or 403 with words), or null. */
export function refusalCode(error: unknown): string | null {
  if (!isApiError(error)) return null
  const path = paths(error).find((one) => one.startsWith('refusal/'))
  return path ? path.slice('refusal/'.length) : null
}

/**
 * B-TH-237 (B-TH-044): why a portal reply did not go, as a key of record-thread `notice.portal.*`, or null (a fault: Retry).
 * F-SA-282a (B-SA-073): NAMES_OTHER_CUSTOMER — the text names another customer of ours (the API never says whom).
 */
export function portalRefusal(error: unknown): string | null {
  const code = refusalCode(error)
  if (code === 'NO_PARTY' || code === 'NO_PORTAL' || code === 'CLOSED' || code === 'NOT_SHAREABLE' || code === 'BY_MAIL_ONLY' || /* F-SA-282a */ code === 'NAMES_OTHER_CUSTOMER' || /* owr-s1-7b */ code === 'MENTION_NOT_IN_CHAT' || code === 'NO_SHARE_RIGHT' || code === 'SAME_FILE_HERE' || code === 'PICTURE_STAYS' || /* session 5 N23: a chat with the floor */ code === 'FLOOR_PRICE') return `notice.portal.${code}`
  if (isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict')) return 'notice.portal.other'
  return null
}

/** B-TH-236 (B-TH-049): a note for the floor held by the API's price check (409 refusal/FLOOR_PRICE). */
export const floorPriceRefused = (error: unknown): boolean => refusalCode(error) === 'FLOOR_PRICE'

/** B-TH-236 (B-TH-048): why a mail was not taken back, as a key of record-thread-send `notice.undo.*` (else `notice.undoFailed`). */
export function undoRefusalKey(error: unknown): string {
  const code = refusalCode(error)
  return code === 'NO_WINDOW' || code === 'LEFT' || code === 'NOT_SENT' || code === 'NOT_YOURS' ? `notice.undo.${code}` : 'notice.undoFailed'
}

/** B-TH-237: the record types whose thread is never shared with a customer (factory-api platform/threads/records NOT_SHAREABLE). */
export const NOT_SHAREABLE_TYPES: ReadonlySet<string> = new Set(['WorkOrder', 'QualityHold', 'Nonconformance'])
// ---- end B-TH-236 / B-TH-237

// ---- B-TH-286 (B-TH-091): why a pin was refused, as a key of record-thread `notice.pin.*` (the API's refusal/<CODE>), else a fault.
export function pinRefusalKey(error: unknown): string {
  const code = refusalCode(error)
  if (code === 'HELD' || code === 'FULL') return `notice.pin.${code}`
  if (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'step_up')) return 'notice.pin.forbidden'
  if (isApiError(error) && error.kind === 'not_found') return 'notice.pin.gone'
  return 'notice.pin.failed'
}
// ---- end B-TH-286

// ---- owr-s1-13 (look r8): the box a visit starts with, before anybody touched it --------------------------------------------------
/** The box as every visit starts it and nobody has touched yet: an Office note, no words, files, reply, About or amount. */
export function untouchedStart(work: Pick<Work, 'draft' | 'files'>): boolean {
  const { draft } = work
  return draft.mode === 'note' && draft.body === '' && !draft.forFloor && !draft.link && !draft.about && draft.amount === undefined && work.files.length === 0
}

/** A box with nothing in it, whoever it is for: it may turn to the floor when the chat is opened beside a worker's question. */
export function emptyBox(work: Pick<Work, 'draft' | 'files'>): boolean {
  const { draft } = work
  return draft.body.trim() === '' && !draft.link && !draft.about && draft.amount === undefined && work.files.length === 0
}

/** Nothing typed, added or answered yet, whoever the box names as its reader. */
export const nothingInBox = (work: Pick<Work, 'draft' | 'files'>): boolean => untouchedStart({ ...work, draft: { ...work.draft, mode: 'note' } })

/**
 * Who comes from one message (a notice, a task, a search) answers where that message stands: a worker's message, or one for the floor, is answered to the
 * floor while its work is being made; an office note, and a floor whose work is over, by an office note. Null: a message of the customer's own talk —
 * the box starts as every chat does. The customer is never the reader of an answer that was meant for the house.
 */
export function readerOfDoor(record: { readonly type: string }, message: { readonly forFloor?: boolean | undefined; readonly floor?: { readonly open?: boolean | undefined } | null | undefined }, kind: string): 'floor' | 'office' | null {
  const onFloor = record.type === 'SalesOrder' ? message.floor != null : record.type === 'WorkOrder' && (kind === 'floor' || message.forFloor === true)
  if (onFloor) return message.floor?.open === false ? 'office' : 'floor'
  return kind === 'note' || kind === 'floor' ? 'office' : null
}

/** Messages naming the reader that were told as seen less than a minute ago: the notice of one may be made only now. */
export const TELL_AGAIN_MS = 60_000
export const toTellAgain = (told: ReadonlyMap<string, number>, now: number): string[] => [...told].filter(([, at]) => now - at < TELL_AGAIN_MS).map(([id]) => id)
