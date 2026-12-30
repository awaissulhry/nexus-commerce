import { partnerFeedOf, partnerUnreadOf, type PartnerNames, type PortalQuote, type PortalThreadMessage } from '../../lib/record-thread/partner/model'
import { senderTone, tonesFor, type SenderTone } from '../../lib/record-thread/parts/tones'
import type { PartnerLinkRead, PartnerMessageRead, PartnerWaiting } from './api'
import { WAIT_REASON, waitingCardId } from '../../lib/record-thread/waiting'
import { MAX_BODY } from '../../lib/record-thread/composer/model'

/**
 * The record conversation's rules the frame says in its own words (B-W2b-168's composer reasons; pure, held by
 * model.vitest.test.ts against factory-domain's constants: the domain's thread rules reach `node:crypto`, so a browser module
 * never imports them).
 */

/** The longest message (factory-domain threads/rules MAX_BODY_LENGTH) — pt-t T.2: the ONE limit the shared composer row counts toward. */
export const THREAD_BODY_LIMIT = MAX_BODY

/** Why the person may not write here, as the words' key (factory-domain threads/partner COMPOSER_REASONS). */
export function threadHeldKey(reason: string | null): string {
  if (reason === 'PREVIEW' || reason === 'NO_COMMENT' || reason === 'CLOSED') return `thread.held.${reason}`
  return 'thread.held.other'
}

/** The record types a portal person can open (factory-domain search/partner views, THREAD_RECORDS), by their words' key. */
// B-W2b-197: a customer's return and complaint (their own partner views: Messages, search).
export const RECORD_TYPE_WORDS: readonly string[] = [
  'SalesOrder',
  'Quote',
  'Shipment',
  'Invoice',
  'Ddt',
  'PurchaseOrder',
  'SupplierClaim',
  'SubcontractOrder',
  'ShipNotice',
  'Party',
  'ReturnAuthorisation',
  'Complaint',
  // ---- B-TH-253 (threads plan TH-5): a project the person was added to; B-TH-073: the brand's own style and sample round, each
  // discussed on its own page (their partner views, search group `samples`).
  'Project',
  'Style',
  'SampleRound',
  // ---- end B-TH-253
]

/** The words' key of a record type ("Order", "Purchase order"); an unknown type is "Record". */
export const recordTypeKey = (type: string): string => (RECORD_TYPE_WORDS.includes(type) ? `record.type.${type}` : 'record.type.other')

// ---- F-CP-156 (customer page plan C7, D12; 12 §5; B-CP-079): "Ask <name>, factory designer" under the portal thread ----------------
// pt-w2 (lane pt-, A5): in the partner face's chips row, ONE checkbox drawn as a chip "Ask Giulia Verdi, factory designer" (its rule in
// the ⓘ and its tooltip). While "@" is typed the same chip completes "@Giulia Verdi " and ticks — never another name, never a list of
// our people; the name typed whole ticks it too. No name (none named for the customer) or a record the customer cannot ask on: no box. After Send:
// "We asked Giulia Verdi." — never whether she read it (no "seen by", Statuto art. 4). A 409 keeps the text, with its words.

/** The records whose thread may ask the factory designer (factory-domain threads/designer DESIGNER_ASK_RECORD_TYPES; a draft order too). */
export const DESIGNER_ASK_RECORDS: readonly string[] = Object.freeze(['PortalOrderRequest', 'SalesOrder', 'Inquiry', 'SampleRound', 'Project', 'Party', 'ReturnAuthorisation', 'Complaint'])

/** The box shows: a name to ask, a record the customer may ask on, and a box to write in (a held composer has no ask). */
export const designerBoxShows = (input: { readonly name: string | null; readonly type: string; readonly canPost: boolean }): boolean =>
  input.name !== null && input.name.trim() !== '' && input.canPost && DESIGNER_ASK_RECORDS.includes(input.type)

/** The "@" being typed at the end of the text ("…can the stripes @Gi"), or null: the chip shows while one is typed. */
const TRAILING_AT = /(^|\s)@([^\s@]*)$/

/**
 * Whether the ONE chip shows: an "@" is being typed at the end of the text and what follows it still matches the name (case and accents
 * aside); never once the name is in the text already.
 */
export function designerChipShows(text: string, name: string | null): boolean {
  if (!name) return false
  if (text.includes(`@${name}`)) return false
  const typed = TRAILING_AT.exec(text)
  if (!typed) return false
  const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return fold(name).startsWith(fold(typed[2] ?? ''))
}

/** Pressing the chip: the "@…" being typed becomes "@<name> " (the text before it stays as it is). */
export function withDesignerMention(text: string, name: string): string {
  const typed = TRAILING_AT.exec(text)
  if (!typed) return `${text}${text === '' || /\s$/.test(text) ? '' : ' '}@${name} `
  return `${text.slice(0, typed.index + typed[1]!.length)}@${name} `
}

/** The API's refusal of an ask (409, nothing posted: the text stays) by its issues' paths, as the words' key; null: not one of these. */
export function designerRefusalKey(issuePaths: readonly string[]): string | null {
  const paths = issuePaths.map((path) => path.replace(/\./g, '/'))
  if (paths.includes('refusal/DESIGNER_NOT_HERE')) return 'thread.designer.notHere'
  return null
}

/** What the page says after a post that asked: "We asked <name>.", that our team has it (the office asks its designer), or — the day's asks used up — that the message reached the team. */
export function designerAskedOf(answer: { readonly asked: boolean; readonly name: string | null } | null | undefined): { key: string; name?: string } | null {
  if (!answer) return null
  if (answer.asked) return answer.name ? { key: 'thread.designer.asked', name: answer.name } : { key: 'thread.designer.toOffice' }
  return { key: 'thread.designer.capped' }
}
// ---- end F-CP-156

// ---- pt-w2 W2.3 (lane pt-, S1, S6; ONE SHARED THREAD): the read as the partner face draws it; a refused reply ---------------------------

const QUOTE_KINDS: readonly NonNullable<PortalQuote['authorKind']>[] = ['USER', 'PARTY', 'WORKER', 'SYSTEM']

/** A quote as the server sent it for this reader (its own link): who wrote it by kind (an unknown kind: ours), erased, mine, its files. */
export function portalQuoteOf(link: PartnerLinkRead): PortalQuote {
  const kind = QUOTE_KINDS.find((one) => one === link.authorKind)
  return {
    id: link.id,
    authorName: link.authorName,
    ...(kind ? { authorKind: kind } : {}),
    excerpt: link.excerpt,
    at: link.at,
    ...(link.erased ? { erased: true } : {}),
    ...(link.deleted ? { deleted: true } : {}), // owr-s1-5
    ...(link.mine ? { mine: true } : {}),
    ...(link.fileCount !== undefined ? { fileCount: link.fileCount } : {}),
    ...(link.firstFile !== undefined ? { firstFile: link.firstFile } : {}),
  }
}

/**
 * A message of the read as the face draws it: the sides and channel in its words, the reader's own flag, the text, its files (a locked
 * one — a price for a reader without prices — counted, never named, no link; the others open at `/api/files/:id/download`), the quote
 * from its own link, the newest that corrects it, erased.
 */
export function portalMessageOf(message: PartnerMessageRead, locale: string): PortalThreadMessage {
  return {
    id: message.id,
    side: message.side === 'COMPANY' ? 'company' : 'partner',
    channel: message.channel === 'EMAIL' ? 'email' : message.channel === 'PORTAL' ? 'portal' : 'app',
    author: message.author,
    body: message.body,
    attachments: message.attachments.map((file) =>
      file.locked
        ? { id: file.id, name: '', locked: true }
        : { id: file.id, name: file.originalName, sizeBytes: file.sizeBytes, size: sizeText(file.sizeBytes, locale), contentType: file.contentType, href: `/api/files/${encodeURIComponent(file.id)}/download`, ...(file.seconds !== undefined ? { seconds: file.seconds } : {}) },
    ),
    at: message.at,
    replyTo: message.replyTo ? portalQuoteOf(message.replyTo) : null,
    correctedBy: message.correctedBy ?? null,
    erased: message.erased === true,
    event: message.event ?? null, // owb-po6.4: a quiet line
    ...(message.deleted ? { deleted: true } : {}), // owr-s1-5 (5.4): "This message was deleted"
    ...(message.floorKind ? { floorKind: message.floorKind } : {}), // session 5 N24
    ...(message.fileWaits ? { fileWaits: true } : {}), // session 5 N23
    ...(message.byHand ? { byHand: true } : {}),
    ...(message.seen ? { seen: true } : {}),
    ...(message.oks ? { oks: message.oks } : {}),
    ...(message.authorFaceKey ? { authorFaceKey: message.authorFaceKey } : {}), // owr-s1-5 (r19, r20)
    // owr-s1-7b: whom it names (a hidden face never by name), the reader as `you`.
    ...(message.mentions && message.mentions.length > 0 ? { mentions: message.mentions.map((face) => ({ name: face.hidden ? null : face.name, you: face.you })) } : {}),
  }
}

/** The person's own message that has not gone yet, as the chat draws it at its end: with the message it answers, where the page has that one. */
export function waitingMessageOf(item: PartnerWaiting, locale: string, loaded: readonly PartnerMessageRead[] = []): PortalThreadMessage {
  const answers = item.replyToMessageId ? loaded.find((message) => message.id === item.replyToMessageId && !message.erased && !message.deleted) : undefined
  return {
    id: waitingCardId(item.id),
    ...(answers
      ? {
          replyTo: {
            id: answers.id,
            authorName: answers.author.name,
            authorKind: answers.side === 'COMPANY' ? ('USER' as const) : ('PARTY' as const),
            excerpt: answers.body.trim().slice(0, 200),
            at: answers.at,
            ...(answers.author.mine ? { mine: true } : {}),
            fileCount: answers.attachments.length,
          },
        }
      : {}),
    side: 'partner',
    channel: 'portal',
    author: { name: null, mine: true },
    body: item.body,
    attachments: item.attachments.map((file) => ({ id: file.id, name: file.originalName, sizeBytes: file.sizeBytes, size: sizeText(file.sizeBytes, locale), contentType: file.contentType, href: `/api/files/${encodeURIComponent(file.id)}/download`, ...(file.seconds !== undefined ? { seconds: file.seconds } : {}) })),
    at: item.at,
    unsent: item.state === 'FAILED' ? { state: 'failed', reason: WAIT_REASON[item.problem ?? 'OTHER'] } : item.state === 'WAITS' ? { state: 'waiting', until: item.until } : { state: 'sending' },
  }
}

/** What was taken back stands before what was typed since. */
export const backInText = (taken: string, now: string): string => [taken.trim(), now.trim()].filter(Boolean).join('\n')

/** S.6: the API refused a reply (409, nothing written: the text and the reply bar stay) by its issues' paths, as the words' key. */
export function replyRefusalKey(issuePaths: readonly string[]): string | null {
  return issuePaths.map((path) => path.replace(/\./g, '/')).includes('refusal/REPLY_REFUSED') ? 'thread.reply.refused' : null
}

/** owr-s1-7b: a post naming somebody outside the chat (400 refusal/MENTION_NOT_IN_CHAT, nothing posted), as the words' key; else null. */
export function mentionRefusalKey(issuePaths: readonly string[]): string | null {
  return issuePaths.map((path) => path.replace(/\./g, '/')).includes('refusal/MENTION_NOT_IN_CHAT') ? 'thread.mention.notInChat' : null
}

/** Session 5 N23: words that look like a price in a chat the factory floor reads (409 refusal/BRIDGE_PRICE, nothing posted), as the words' key; else null. */
export function bridgePriceKey(issuePaths: readonly string[]): string | null {
  return issuePaths.map((path) => path.replace(/\./g, '/')).includes('refusal/BRIDGE_PRICE') ? 'thread.bridge.price' : null
}

/** Why a jump did not reach its message (lib/record-thread/jump `jumpRefusal`), in the portal's words. */
export function jumpWordsKey(refusal: { readonly key: string }): string {
  if (refusal.key === 'older.failed') return 'thread.failed.more'
  return refusal.key === 'notice.messageGone' ? 'thread.jump.tooFar' : 'thread.jump.outOfReach'
}

/** A file's size in the page's language ("673 KB"). */
export function sizeText(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'it-IT', { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value)} ${units[unit]}`
}
// ---- end pt-w2 W2.3

/**
 * pt-fx2 (walk W-01b): the record frame's "Messages (n new)" — the face's own count (`partnerUnreadOf`, the band's and the down
 * button's rule: the reader's own messages are never new), never the server's, which counts them. `newestFirst`: the loaded messages
 * as the API pages them. `after` (a mark that moved): only what is newer than the marked message can still be new; what is not loaded
 * yet is counted when its read arrives.
 */
export function frameNewCount(
  newestFirst: readonly Pick<PortalThreadMessage, 'id' | 'author'>[],
  reading: { readonly firstNewMessageId?: string | null | undefined; readonly newCount: number } | null | undefined,
  after?: string,
): number {
  if (!reading) return 0
  const cut = after === undefined ? -1 : newestFirst.findIndex((message) => message.id === after)
  const loaded = cut === -1 ? newestFirst : newestFirst.slice(0, cut)
  return partnerUnreadOf(loaded.slice().reverse(), { firstNewId: reading.firstNewMessageId ?? null, newCount: reading.newCount }).newCount
}

/**
 * owr-s1-10 (look r28; prototype chat.js chatModal delmsg `avatar(f, 36)`): the colour of the writer's face on the "Delete this message?"
 * card — the bubble's own: the partner face's sender key (side + name: the read carries no person id) and ONE colour per person inside
 * the list (PartnerColumn's `tonesFor` over the same messages, tw- fx2 G-7). Slate when the message is not in the list.
 */
export function deleteCardTone(messages: readonly PortalThreadMessage[], messageId: string, names: PartnerNames): SenderTone {
  const feed = partnerFeedOf(messages, names, { quotes: true })
  const key = feed.find((message) => message.id === messageId)?.senderKey
  if (!key) return senderTone(undefined)
  return tonesFor(feed.map((message) => message.senderKey)).get(key) ?? senderTone(key)
}

/**
 * owr-s1-10 (item 5, look r6 phone; the prototype draws the chat again at its newest message after every act): after Reply (the bar
 * above the box) and after a send, the thread's list shows its newest message — the shared list's scroller (`.fw-rt-feed`) at its end.
 * Touches only the list inside `root`; no list: nothing.
 */
export function listToNewest(root: { querySelector(selector: string): { scrollTop: number; readonly scrollHeight: number } | null } | null | undefined): void {
  const list = root?.querySelector('.fw-rt-feed')
  if (list) list.scrollTop = list.scrollHeight
}
