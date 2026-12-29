import type { MessageOks } from '../card/view/OkPills'
import { FROM_DESIGNER_WORDS } from '@nexus/factory-domain/threads/designer/passes'
import { isFloorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge' // session 5 N23
import type { FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import type { CardAction, CardFile, CardLink } from '../card/model'
import { cardFiles } from '../card/model'
import type { RowModel } from '../card/view/MessageRow'
import type { BarPin } from '../head/pins-bar'
import type { SenderTone } from '../parts/tones'
import { senderTone } from '../parts/tones'
import type { PortalQuietEvent } from './quiet' // owb-po6.4; owr-s1-c2: the portal's event (who, line)

/**
 * pt-w2 W2.1 (lane pt-, S1, S6, S7; ONE SHARED THREAD): the partner face's model — what a customer, a supplier, a workshop, an
 * accountant or a link's guest reads, mapped onto the shared row, list, quote and pinned bar. Pure.
 *
 * THE WALL: a portal message has two sides only — our company and the partner — and NO office field: no audience, no note, no author
 * id, no mail, no amount (the server never sends them to a portal reader; this type has nowhere to put them). Names follow ONE rule
 * (the author rule, ported from the DS PartnerThread, never imported): "You" for the reader's own, the person's name, our company for
 * our unnamed message, "Your team" for an unnamed colleague — never one of the office's fallback names. A quote is drawn
 * ONLY from the message's own `replyTo` (the server's, for THIS reader), never looked up among the loaded messages. A locked (priced)
 * file is counted "locked", with no name and no link.
 */

/** Who wrote it: our company (by mail or in the app) or the partner (a reply by mail, or in the portal). */
export type PartnerSide = 'company' | 'partner'
/** How it came: our mail or their reply to it, written in the portal, or by us in the app. */
export type PartnerChannel = 'email' | 'portal' | 'app'

/** A file of a portal message as the reader may see it. */
export interface PortalThreadFile {
  readonly id: string
  readonly name: string
  /** Its size in the page's words ("84 KB"), when the bytes are not known. */
  readonly size?: string | undefined
  readonly sizeBytes?: number | undefined
  /** Where it downloads (`/api/files/:id/download`); absent: not opened from here. */
  readonly href?: string | undefined
  readonly contentType?: string | undefined
  /** A file that shows prices to a reader who does not see prices: counted "locked", never named, never opened. */
  readonly locked?: boolean | undefined
  /** owr-s1-25: a voice note's kept length in whole seconds (the portal's read; absent when it kept none). */
  readonly seconds?: number | undefined
}

/** The message a portal message answers, as the server sends it for THIS reader (its own link; never an author id, never an audience). */
export interface PortalQuote {
  readonly id: string
  /** Null: our company's unnamed message, or erased. */
  readonly authorName: string | null
  /** PARTY: the partner's side; USER / SYSTEM (and anything else): ours. */
  readonly authorKind?: 'USER' | 'PARTY' | 'WORKER' | 'SYSTEM' | undefined
  readonly excerpt: string
  readonly at: string
  readonly erased?: boolean | undefined
  /** owr-s1-5 (5.4): the quoted message was deleted for everyone. */
  readonly deleted?: boolean | undefined
  /** The reader wrote it. */
  readonly mine?: boolean | undefined
  readonly fileCount?: number | undefined
  readonly firstFile?: { readonly id: string; readonly kind: string; readonly contentType: string } | null | undefined
}

/**
 * A message as the portal reads it — the shape of the DS PartnerThread's message (the design fixtures' own type fits it) with what the
 * read carries besides: the message it answers, the newest that corrects it, erased, a file's type and lock.
 */
export interface PortalThreadMessage {
  readonly id: string
  readonly side: PartnerSide
  readonly channel: PartnerChannel
  /** `fromDesigner`: the factory wrote it for one of its designers — said beside the writer, never who. */
  readonly author: { readonly name: string | null; readonly mine: boolean; readonly fromDesigner?: boolean | undefined }
  /** The text, plain, with its line breaks. */
  readonly body: string
  readonly attachments?: readonly PortalThreadFile[] | undefined
  /** ISO instant (UTC). */
  readonly at: string
  /** The old face's written time (kept for its fixtures); the row says the time itself. */
  readonly atText?: string | undefined
  readonly replyTo?: PortalQuote | null | undefined
  readonly correctedBy?: { readonly id: string; readonly at: string } | null | undefined
  /** Erased after a privacy request: "Message removed after a privacy request", no name. */
  readonly erased?: boolean | undefined
  /** owb-po6.4: a quiet line (its key, args and grouped count): drawn as a small line in the middle, never a bubble; null: a message. */
  readonly event?: PortalQuietEvent | null | undefined
  /** owr-s1-5 (5.4; D1 a): deleted for everyone — "This message was deleted" (never its old text on the portal). */
  readonly deleted?: boolean | undefined
  /** owr-s1-5 (r19, r20; owr-s1-2): the writer's profile key (a Face.key); null: no profile button ("The factory" opens its lock note). */
  readonly authorFaceKey?: string | null | undefined
  /** owr-s1-c2 (walk W3; prototype ui.js:97): a named factory writer's role in words ("Designer"); null / absent: none. */
  readonly authorRole?: { readonly en: string; readonly it: string } | null | undefined
  /**
   * owr-s1-7b (S1-contract § 4 "Mentions"): the people of the chat the message names, by the face rule (a hidden face: no name), `you` the
   * reader. Absent: it names nobody.
   */
  readonly mentions?: readonly { readonly name: string | null; readonly you: boolean }[] | undefined
  /** Session 5 N24: what a post of the factory floor is ("Update" · "Question"). */
  readonly floorKind?: FloorKind | undefined
  /** Session 5 N23: a paper of the factory floor waits for the office's check — said, never its name. */
  readonly fileWaits?: boolean | undefined
  /** A mail of theirs that the factory put into the chat by hand. */
  readonly byHand?: boolean | undefined
  /** Somebody of the factory opened the chat since (the company, never who): two ticks. */
  readonly seen?: boolean | undefined
  /** What people said under it with one tap (the reader's colleagues by name, the factory's only counted). */
  readonly oks?: MessageOks | undefined
  /** The reader's own message that has not gone yet: in its ten seconds, on its way, or not sent (its reason's words). */
  readonly unsent?: { readonly state: 'waiting'; readonly until: number } | { readonly state: 'sending' } | { readonly state: 'failed'; readonly reason: string } | undefined
}

/** A pin of a message shared with the reader, as the portal reads it (never who pinned). */
export interface PortalPin {
  readonly messageId: string
  readonly pinnedAt: string
  readonly authorName: string | null
  readonly excerpt: string
  readonly files: number
  readonly removed: boolean
}

/** The author rule's words: the reader's own, an unnamed colleague of theirs, our company's name. */
export interface PartnerNames {
  readonly you: string
  readonly yourTeam: string
  readonly company: string
  /**
   * owr-s1-14 (look cv-C1; prototype core.js:445 `whoFace` on the portal: `{ name:'The factory', init:'F', tone:'slate' }`): the name of
   * our side's writer the reader may not name — the server answers `name: null, hidden: true` for every factory person not given to the
   * brand (platform/threads/partner/service.ts `messageViewOf`): "The factory", the letter F on slate, no company line. Absent: our
   * company's name, as before (a host that has no such word).
   */
  readonly factory?: string
}

/** The design's letter of "The factory" (core.js:445 `init:'F'`; cp/profile's `faceLetters` draws the same). */
export const FACTORY_LETTER = 'F'

/** owr-s1-14 (cv-C1): our side's writer with no name for this reader — "The factory" (only where the host gives the word). */
export function partnerHidden(message: { readonly side: PartnerSide; readonly author: { readonly name: string | null; readonly mine: boolean } }, names: PartnerNames): boolean {
  return names.factory !== undefined && !message.author.mine && message.side === 'company' && !message.author.name?.trim()
}

/** The face's kinds: a record's messages (orders, requests, projects, …), the account's, a link's guest (no Reply, no quote: A10). */
export const PARTNER_KINDS = ['record', 'account', 'link'] as const
export type PartnerKind = (typeof PARTNER_KINDS)[number]

/** The author rule: You · the person · our company · Your team. */
export function partnerWho(message: { readonly side: PartnerSide; readonly author: { readonly name: string | null; readonly mine: boolean } }, names: PartnerNames): string {
  if (message.author.mine) return names.you
  const name = message.author.name?.trim()
  if (name) return name
  return message.side === 'company' ? (names.factory ?? names.company) : names.yourTeam
}

/** "Sales · Seed Factory A · from our designer" (the designer's wall: a message of the factory's designer comes from the office). */
const withDesignerWords = (org: string | null, from: boolean, locale?: string): string | null => (from ? [...(org ? [org] : []), FROM_DESIGNER_WORDS[locale === 'it' ? 'it' : 'en']].join(' · ') : org)

/** Sides by the reader: theirs on the right, everyone else — us and their own colleagues — on the left (the WhatsApp rule). */
export const partnerSideOf = (message: { readonly author: { readonly mine: boolean } }): 'mine' | 'others' => (message.author.mine ? 'mine' : 'others')

/** The sender's ONE key in the portal: side + name (the read carries no author id: the wall). Runs and the person's colour hang on it. */
export const partnerSenderKey = (side: PartnerSide | 'mine', who: string): string => `${side}~${who}`

/** The quote of a reply, from its OWN link: the writer by the author rule (PARTY their side, everyone else ours); erased: no name. */
export function partnerQuoteOf(quote: PortalQuote, names: PartnerNames): CardLink {
  const side: PartnerSide = quote.authorKind === 'PARTY' ? 'partner' : 'company'
  const mine = quote.mine === true
  const who = partnerWho({ side, author: { name: quote.authorName, mine } }, names)
  // owr-s1-14 (cv-C1; chat.js:51 the quote bar in `msgFace(q).tone`): "The factory" has no person colour — no sender key, so slate.
  const hidden = partnerHidden({ side, author: { name: quote.authorName, mine } }, names)
  return {
    id: quote.id,
    author: quote.erased ? null : who,
    excerpt: quote.excerpt,
    at: quote.at,
    // The kind only says the side; a quote always carries a name, so the shared quote never falls back to an office word.
    authorKind: side === 'partner' ? 'PARTY' : 'USER',
    ...(quote.erased || hidden ? {} : { senderKey: partnerSenderKey(mine ? 'mine' : side, who) }),
    ...(quote.erased ? { erased: true } : {}),
    ...(quote.deleted ? { deleted: true } : {}), // owr-s1-5
    ...(mine ? { mine: true } : {}),
    ...(quote.fileCount !== undefined ? { fileCount: quote.fileCount } : {}),
    ...(quote.firstFile !== undefined ? { firstFile: quote.firstFile } : {}),
  }
}

/** The pinned bar's pins (newest pin first): only shared messages', never who pinned; the writer by the author rule ("You", our company). */
export function partnerPinsOf(pins: readonly PortalPin[], names: PartnerNames, mine: ReadonlySet<string> = new Set()): BarPin[] {
  return pins
    .map((pin) => ({
      messageId: pin.messageId,
      pinnedAt: pin.pinnedAt,
      author: pin.removed ? null : mine.has(pin.messageId) ? names.you : pin.authorName?.trim() || (names.factory ?? names.company),
      hidden: false,
      excerpt: pin.removed ? '' : pin.excerpt,
      office: false,
      files: pin.files,
      removed: pin.removed,
    }))
    .sort((a, b) => (a.pinnedAt === b.pinnedAt ? a.messageId.localeCompare(b.messageId) : a.pinnedAt < b.pinnedAt ? 1 : -1))
}

const PICTURE_TYPE = /^image\//
const SIZE_TEXT = /^([\d.,]+)\s*(B|KB|MB|GB)$/i

/** A size in the page's words back to bytes ("84 KB" → 86016); unknown: 0. */
export function bytesOf(size: string | undefined): number {
  const found = SIZE_TEXT.exec((size ?? '').trim())
  if (!found) return 0
  // Italian writes "1,5" (its dot groups thousands); English "1.5".
  const raw = found[1]!
  const value = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw)
  const power = ['B', 'KB', 'MB', 'GB'].indexOf(found[2]!.toUpperCase())
  return Number.isFinite(value) ? Math.round(value * 1024 ** power) : 0
}

/** A message's files as the shared row draws them: the ones the reader opens, and how many are locked (counted, never named). */
export function partnerFilesOf(attachments: readonly PortalThreadFile[] | undefined): { readonly files: CardFile[]; readonly locked: number } {
  const open = (attachments ?? []).filter((file) => !file.locked)
  return {
    files: open.map((file): CardFile => ({ id: file.id, name: file.name, sizeBytes: file.sizeBytes ?? bytesOf(file.size), contentType: file.contentType ?? (PICTURE_TYPE.test(file.name) ? 'image/jpeg' : 'application/octet-stream'), status: 'AVAILABLE', ...(file.seconds !== undefined ? { seconds: file.seconds } : {}) })),
    locked: (attachments ?? []).length - open.length,
  }
}

/** The message's menu: Reply (when the person may write and the kind answers: not a link's guest) · Copy text (words to copy). */
export function partnerMenuOf(message: Pick<PortalThreadMessage, 'body' | 'erased'> & Partial<Pick<PortalThreadMessage, 'deleted'>>, may: { readonly reply: boolean; readonly delete?: boolean | undefined }): CardAction[] {
  // owr-s1-5 (5.4): a deleted message has no menu on the portal (its old text is the owner's alone).
  if (message.deleted) return []
  const rows: CardAction[] = []
  if (may.reply) rows.push('reply')
  if (!message.erased && message.body.trim() !== '') rows.push('copyText')
  if (may.delete) rows.push('delete') // owr-s1-5: the buyer's bin (own messages for everyone, any for me)
  return rows
}

/** What the list's rows carry for one portal message: the run's fields, the quote and files as drawn, and the message itself. */
export interface PartnerFeedMessage {
  readonly id: string
  readonly at: string
  /** Theirs (the partner wrote it) or ours (our company): its CSS look only — a run never mixes a note, and there is none here. */
  readonly kind: 'theirs' | 'ours'
  readonly senderKey: string
  readonly mine: boolean
  readonly replyTo: CardLink | null
  readonly files: readonly CardFile[]
  readonly source: PortalThreadMessage
}

/** The list's messages, in the order given (oldest first). A link's guest reads no quote (A10: its read carries none). */
export function partnerFeedOf(messages: readonly PortalThreadMessage[], names: PartnerNames, options: { readonly quotes: boolean }): PartnerFeedMessage[] {
  return messages.map((message): PartnerFeedMessage => {
    const who = partnerWho(message, names)
    return {
      id: message.id,
      at: message.at,
      kind: message.side === 'partner' ? 'theirs' : 'ours',
      senderKey: partnerSenderKey(message.author.mine ? 'mine' : message.side, who),
      mine: message.author.mine,
      replyTo: options.quotes && message.replyTo ? partnerQuoteOf(message.replyTo, names) : null,
      files: partnerFilesOf(message.attachments).files,
      source: message,
    }
  })
}

/** owr-s1-c2: "Designer · Seed Factory A" — the role in the reader's language (Italian when it reads Italian), else the company alone. */
export function orgOf(role: { readonly en: string; readonly it: string } | null | undefined, company: string, locale?: string): string {
  const said = role ? (locale === 'it' ? role.it : role.en).trim() : ''
  return said ? `${said} · ${company}` : company
}

/**
 * The shared row of one portal message: the side by the reader, the name by the author rule (with our company's name beside our
 * people's — the company shows when it is not the reader's own), the words or "erased", the quote from its own link, its files.
 */
export function partnerRowOf(message: PartnerFeedMessage, input: { readonly names: PartnerNames; readonly tones?: ReadonlyMap<string, SenderTone> | undefined; readonly label: string; /* owr-s1-c2 */ readonly locale?: string | undefined; /** The newest one of the other side, not answered yet. */ readonly offerOk?: boolean | undefined; readonly pinned?: boolean | undefined; /** "Seen by <company>", for a message they opened. */ readonly seenWord?: string | undefined }): RowModel {
  const source = message.source
  const who = partnerWho(source, input.names)
  const counted = partnerFilesOf(source.attachments)
  // owr-s1-14 (look cv-C1; core.js:445): "The factory" — its tile the letter F on slate, no company line under the name.
  const hidden = partnerHidden(source, input.names)
  return {
    id: message.id,
    at: message.at,
    kindClass: `is-${message.kind}`,
    ariaLabel: input.label,
    who,
    face: hidden ? FACTORY_LETTER : who,
    // owr-s1-c2 (walk W3; prototype ui.js:97 msgFace `role + ' · Seed Factory A'`): a named factory writer's role before the company.
    // Session 5 N23: a person of the factory floor is their shown name alone ("Team leader · Molding"), never a company line.
    org: withDesignerWords(!hidden && !isFloorFaceKey(source.authorFaceKey ?? '') && source.side === 'company' && !source.author.mine && who !== input.names.company ? orgOf(source.authorRole, input.names.company, input.locale) : null, source.author.fromDesigner === true, input.locale),
    tone: hidden ? 'slate' : (input.tones?.get(message.senderKey) ?? senderTone(message.senderKey)),
    words: source.erased ? 'erased' : source.body.trim() === '' ? null : { text: source.body, quoted: null },
    replyTo: message.replyTo,
    correctedBy: source.correctedBy ?? null,
    files: cardFiles(message.files, true, true, { priced: counted.locked }),
    ...(input.pinned ? { pinned: true } : {}),
    ...(source.deleted ? { deleted: true } : {}), // owr-s1-5 (5.4)
    ...(source.unsent ? { waits: source.unsent.state === 'waiting', pending: source.unsent.state === 'sending', failed: source.unsent.state === 'failed' } : {}),
    ...(source.seen && input.seenWord ? { seen: input.seenWord } : {}),
    ...partnerMentionsOf(source), // owr-s1-7b
    ...(source.oks ? { oks: source.oks } : {}),
    ...(input.offerOk ? { offerOk: true } : {}),
  }
}

/** owr-s1-7b: the @names a portal message colours (the named faces' names) and the reader's own (highlighted, the bubble's bar). */
export function partnerMentionsOf(source: Pick<PortalThreadMessage, 'mentions'>): { names?: readonly string[]; atMe?: string } {
  const named = (source.mentions ?? []).filter((face): face is { readonly name: string; readonly you: boolean } => face.name !== null && face.name.trim() !== '')
  if (named.length === 0) return {}
  const me = named.find((face) => face.you)
  return { names: named.map((face) => face.name), ...(me ? { atMe: me.name } : {}) }
}

/**
 * pt-fx1 F-2 (walk W-01): the reader's OWN messages are never unread. The band goes above the first new message that is not theirs
 * (none: no band); its count — and the down button's on arrival — leaves out their own messages among the loaded new ones. The
 * server's reading may count them (a later server job); the face never shows them as new. `messages`: oldest first.
 */
export function partnerUnreadOf(messages: readonly Pick<PortalThreadMessage, 'id' | 'author'>[], reading: { readonly firstNewId: string | null; readonly newCount: number } | null | undefined): { readonly firstNewId: string | null; readonly newCount: number } {
  if (!reading || reading.newCount <= 0 || reading.firstNewId === null) return { firstNewId: null, newCount: 0 }
  // The first new one may be older than the loaded page: then every loaded message is new (the band sits above the page's first).
  const at = messages.findIndex((message) => message.id === reading.firstNewId)
  const fresh = messages.slice(at === -1 ? 0 : at)
  const theirs = fresh.filter((message) => !message.author.mine)
  const first = theirs[0]
  if (!first) return { firstNewId: null, newCount: 0 }
  return { firstNewId: first.id, newCount: Math.max(0, reading.newCount - (fresh.length - theirs.length)) }
}
