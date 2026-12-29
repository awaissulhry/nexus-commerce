import { isFloorReadRoom } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { mentionsIn, withoutMention } from '../helpers/model'
import { CALL_LIMITS } from '@nexus/factory-domain/production/calls/rules'
import type { AskToAnswer } from '../../record-frame/chat-start'
import type { SenderTone } from '../parts/tones' // tw- W1.4: the reply bar's colour
// B-TH-236: the amount field and the floor's price check (B-TH-049).
import { amountProblem, floorPriceFound } from '../helpers/amount'

/**
 * B-TH-205 — the composer's audience switch (threads plan T5; picture 3, approved 2026-11-17): who reads what I write, safe by
 * default. Every visit starts on "Office note", so nothing reaches a customer by mistake (P3; owr-s1-13: in the chat panel the design's
 * "Customer sees it" — the portal — first, `startDraft`); one click (or R) switches to
 * "Reply to <customer>" — the customer's real name, only when the record has a customer and the person may send mail. The whole
 * box takes the audience's colour and Send names it ("Add note" / "Send to Brand Alpha"). Typed text survives a switch;
 * @mentions are taken out of a mail and named. A work order's note may tick "For the floor". Held states: closed, no right,
 * offline, a prospect ("Make the customer first"). Office only: the portal's box is the partner face's (partner/view/PartnerComposer, on the same ComposerRow). Pure.
 *
 * B-TH-237 (TH-3, G15): a third audience, "In the portal only" — a message the customer reads in its portal, no e-mail (POST
 * …/replies), offered when the record's customer may read it there. B-TH-236: Reply / Correct name the message they answer or
 * correct ("Replying to Alma, 14 Nov ×"); a correction goes the way the message went; the amount field (price readers, an office
 * note only) and the floor's price check hold Send with the reason. B-TH-287: drafts on the server (N6) — composer/server-draft.ts.
 *
 * F-SA-282a (sales page plan R7; B-SA-073): a message in the portal whose text names another customer of ours comes back from the API
 * (409 NAMES_OTHER_CUSTOMER, never naming whom): the box says why in words and offers the tick "This text names no other customer";
 * Send waits until the text changes or the tick is set, then goes again with the tick. Both go with a change of the text (the API
 * checks the new text again) and when the box leaves the portal; neither is kept with a draft.
 *
 * F-SA-282 (Reply to <customer> on N, the Orders sheet): the same box in N mode (`many`) — the portal only, one text for the own
 * conversation of each of N orders of one customer; the window (areas/sales/orders/list/view/ReplyManyDialog) gives no clip.
 */

export const COMPOSER_MODES = ['note', 'reply', 'portal'] as const
export type ComposerMode = (typeof COMPOSER_MODES)[number]

/** What the person may do (the API checks every call again). */
export interface ComposerAbilities {
  /** threads.post: an Office note. */
  post: boolean
  /** email.send: a mail to the record's customer. */
  email: boolean
  /** threads.manage: reopen a closed thread. */
  manage: boolean
  /** B-TH-236 (B-TH-049): money.price — the amount field on an office note. */
  price?: boolean
}

export interface ComposerPerson {
  id: string
  name: string
  /** owr-s1-31: the chat panel's @ word (the first name when unique in the list; helpers' withMentionWords). */
  word?: string
}

export interface ComposerContext {
  /** The record's model name: only a work order offers "For the floor". */
  recordType: string
  /** owr-s1-7b: the record's id — in the chat panel a message the customer reads names the people of THIS chat (ChatMentions). */
  recordId?: string | null
  /** The record's number, for the floor line ("The tablets of WO-2026-0311 show it"). */
  recordLabel: string
  /** The record's customer (or supplier): the reply's audience. */
  party: { name: string } | null
  /** A request from someone who is not a customer yet (Incoming): the reply waits for "Make the customer". */
  prospect?: { name: string } | null
  can: ComposerAbilities
  /** The thread is closed: by whom and when, when the history says so. */
  closed?: { by: string | null; at: string | null } | null
  /** No network: Send waits, the text stays on this device. */
  offline?: boolean
  /** Who a note may mention (the person themself left out). */
  people: readonly ComposerPerson[]
  /**
   * B-TH-237 (B-TH-044): "In the portal only" is offered — the record has a customer, the person may post, the record is shared
   * with its customer, and the API has not said that nobody of the customer reads it in the portal (NO_PORTAL).
   */
  portal?: boolean
  /** Nobody of the customer can sign in to the portal, and mail can go: what is written for the customer begins as an e-mail. The portal stays a choice in the "+". */
  byMailFirst?: boolean
  /** The record is about one person: no chat with the customer, an e-mail to that person goes. `before`: something was written in that chat before. */
  byMailOnly?: { readonly before: boolean }
  /** The designer's wall: what this person writes for the customer goes to the office first, which sends it (their contact is "the office passes it on"). */
  passOn?: boolean
  /**
   * False: this person's files stay the office's (showing one to a customer needs its own right), so none is offered for the customer. 'OWN': only what
   * they put into the box themselves goes, no other file of the record. Absent: they go.
   */
  showsFiles?: boolean | 'OWN'
  /** What the server says about the files in the box, before the press (absent: nothing to ask). */
  sameFile?: SameFile | undefined
  // ---- F-SA-282 (sales page plan R7; the Orders sheet's Reply to N): N mode — the same words go into the own conversation of each of
  // N records of ONE customer, in the portal only (an office note on N records is Note to N…; a mail goes per record).
  many?: boolean
  /** An order's chat: why the floor reads nothing now (its work has not started, or is over); absent: it reads. */
  floorHeld?: FloorHeld | null
  /** An order's chat: the work that is being made, with its baskets — whom a message for the floor may go to. */
  floorWork?: readonly FloorWork[]
}

/** One work order of the order that is being made: what it makes in words, and its baskets. */
export interface FloorWork {
  readonly id: string
  readonly number: string
  /** What it makes ("Race suit"), else its number. */
  readonly name: string
  readonly baskets: readonly { readonly id: string; readonly name: string }[]
}

/** Whom on the floor a message goes to: everybody of the order, everybody of one work order, or one basket's people. */
export type FloorTo = { readonly all: true } | { readonly workOrderId: string; readonly basketId?: string | undefined }

/** Why an order's chat reaches nobody on the floor now. */
export type FloorHeld = 'notStarted' | 'over'

/** B-TH-236 (B-TH-050): the message a draft answers or corrects, as the box names it ("Replying to Alma, 14 Nov ×"). */
export interface DraftLink {
  kind: 'reply' | 'correct'
  messageId: string
  /** Who wrote it (null: a floor worker kept back); "your message" for one's own correction. */
  who: string | null
  at: string
  /** A correction goes the way the message went: a note, a mail, the portal. */
  way?: ComposerMode
  /**
   * The note corrected was on the floor's tablets: the correction goes there too. On a reply in an ORDER's chat: it answers a message of the
   * floor (which stands on a work order's thread), so it can only go to the floor — another reader lets the link go (said).
   */
  forFloor?: boolean
  /** The work order of the floor message it answers takes no new note (finished, cancelled): Send waits, said before the press. */
  floorOver?: boolean
  // ---- tw- W1.4 (D4, R4): who reads the message a reply answers — an office note's quote never goes to the customer — and the
  // reply bar's words (the quoted sender's name and colour, "You", one line). Absent (a draft kept on the server): as before.
  audience?: 'note' | 'shared'
  quote?: { readonly name: string | null; readonly you?: boolean; readonly tone: SenderTone; readonly line: string }
  // ---- end tw- W1.4
  /** tw- fx2 (walk G-24): the audience the box had before Reply — × on the bar puts it back (the safe default). */
  before?: ComposerMode
}

export interface ComposerDraft {
  mode: ComposerMode
  body: string
  /** A work order's note the tablets read too: off by default. */
  forFloor: boolean
  // ---- B-TH-236: the amount as typed (absent: the field is folded), its currency, and what the message answers or corrects.
  amount?: string
  currency?: string
  link?: DraftLink
  // ---- end B-TH-236
  // ---- th-backend-g step 1 (threads plan §0.5, counts do not leak): a saved reply filled for an office note names the office's numbers
  // (INQ-…, SO-…); these are the pairs it named (POST …/fill `numbers`), swapped for the customer's own ("#7") when the note becomes a
  // text to the customer.
  numbers?: readonly NumberSwap[]
  // ---- F-SA-282a (B-SA-073): the API held this text in the portal — it names another customer of ours (`namesOther`) — and the
  // writer's tick "This text names no other customer" (`namesNoOtherCustomer`), sent with the next try.
  namesOther?: boolean
  namesNoOtherCustomer?: boolean
  /** The writer said that the files the factory has already are right for this customer: for these files (`sameFileKey`), not for others. */
  sameFileOk?: string
  // ---- F-CP-147 (B-CP-020): the API held these words once — they look like a price (409 NAMES_A_PRICE); the next Send of the SAME
  // words is "Send anyway" (pricesInWordsOk). A change of the words, of the audience, or a saved reply lets it go (checked again).
  namesPrice?: boolean
  // ---- F-SA-265 (Discuss): what the message is about — the chip "About: …" above the text, removable (×).
  about?: DraftAbout
  /**
   * These words were written for a reader inside the factory and now stand in the customer's box: asked once before they go ("You wrote this
   * for the office. Send it to Seed Racing?"). Never kept with a draft; emptied words, or the way back, let it go.
   */
  crossed?: 'office' | 'floor'
  /** A message for the floor of an order: whom it goes to, once picked. Never kept with a draft. */
  floorTo?: FloorTo
  /** The worker's question this floor note answers ("Chat" beside it): it goes to that question's basket. Another reader lets it go. */
  ask?: AskToAnswer
}

// ---- F-SA-265 (sales page plan N2, N4; picks P2, P9, R10; 10-order-page §6.4; B-SA-061) ------------------------------------------
/** The parts of an order a message may be about (the API's ABOUT_KINDS, B-SA-061). */
export const ABOUT_KINDS = ['SalesOrderLine', 'Shipment', 'Invoice', 'DepositRequest', 'OrderGate', 'OrderChangeRequest', 'WorkOrder'] as const
export type AboutKind = (typeof ABOUT_KINDS)[number]

/**
 * The kinds whose chip stays in office notes: a work order (the API's own rule: never shared with a customer) and — stricter here, the
 * money rows (10-order-page §6.4 M2–M4; sa-14 D1) — a deposit request and an invoice. Switching to a reply drops their chip, said.
 */
export const OFFICE_ONLY_ABOUT: ReadonlySet<AboutKind> = new Set<AboutKind>(['WorkOrder', 'DepositRequest', 'Invoice'])

/**
 * What a draft is about (Discuss on a row): the part it names (kept with the message: "Show on the page" jumps back) or none (a part
 * the conversation cannot keep: its words go as the note's first line), and the chip's words for each audience — the office's own
 * ("SO-2026-0142 · line 2"), the customer's own ("your order · line 2": never a price, never a work-order number), null: office only.
 */
export interface DraftAbout {
  readonly ref: { readonly kind: AboutKind; readonly id: string } | null
  /** Empty words (both): only the part is known, the box says its kind. */
  readonly office: string
  readonly customer: string | null
  /** A part with no ref: the office note's first line, in words ("About: Cut start planned · 22 Nov"). */
  readonly line?: string
}

/** The about as the box keeps it: an office-only kind (and a part with no ref) never has words for the customer. */
export function aboutOf(about: DraftAbout): DraftAbout {
  const officeOnly = !about.ref || OFFICE_ONLY_ABOUT.has(about.ref.kind)
  return officeOnly && about.customer !== null ? { ...about, customer: null } : about
}

/** The chip's words in the box's audience (null: no chip). */
export function aboutWords(draft: Pick<ComposerDraft, 'mode' | 'about'>): string | null {
  if (!draft.about) return null
  return draft.mode === 'note' ? draft.about.office : draft.about.customer
}

/** Discuss: the box on Office note (rule 34) with the chip — what was typed stays, the earlier chip is replaced. */
export function withAbout(draft: ComposerDraft, about: DraftAbout, people: readonly ComposerPerson[]): { draft: ComposerDraft; notes: SwitchNote[] } {
  const onNote = draft.mode === 'note' ? { draft, notes: [] as SwitchNote[] } : switchMode(draft, 'note', people)
  return { draft: { ...onNote.draft, about: aboutOf(about) }, notes: onNote.notes }
}

/** The chip's × (the reference goes; the text stays). */
export function withoutAbout(draft: ComposerDraft): ComposerDraft {
  if (draft.about === undefined) return draft
  const { about: _about, ...rest } = draft
  void _about
  return rest
}

/** What the message sends as its `about` (null: none) — never an office-only chip in a message to the customer. */
export function aboutRefOf(draft: Pick<ComposerDraft, 'mode' | 'about'>): { kind: AboutKind; id: string } | null {
  const about = draft.about
  if (!about?.ref) return null
  if (draft.mode !== 'note' && about.customer === null) return null
  return { kind: about.ref.kind, id: about.ref.id }
}

/** The text sent: a part with no ref puts its words as the office note's first line. */
export function bodyWithAbout(draft: Pick<ComposerDraft, 'mode' | 'about' | 'body'>): string {
  const about = draft.about
  if (!about || about.ref || !about.line || draft.mode !== 'note') return draft.body
  return draft.body.trim() === '' ? about.line : `${about.line}\n${draft.body}`
}
// ---- end F-SA-265

/** th-backend-g step 1: one record number as the office writes it and as its customer reads it (null: none of its own yet). */
export interface NumberSwap {
  office: string
  customer: string | null
}

/**
 * th-backend-g step 1: the office's numbers in a text swapped for the customer's own ("INQ-2026-0042" → "#7"; one the customer has no
 * number for is taken out), and the swaps made, for the switch note. Only whole numbers are swapped (never inside a longer word).
 */
export function swapNumbers(body: string, numbers: readonly NumberSwap[]): { body: string; swapped: string[] } {
  let text = body
  const swapped: string[] = []
  for (const pair of numbers) {
    if (!pair.office) continue
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}-])${escape(pair.office)}(?![\\p{L}\\p{N}])`, 'gu')
    const next = text.replace(pattern, (_all, before: string) => `${before}${pair.customer ?? ''}`)
    if (next === text) continue
    text = next
    swapped.push(pair.customer ? `${pair.office} → ${pair.customer}` : pair.office)
  }
  return { body: text, swapped }
}

/** The longest text (the API's own: threads rules MAX_BODY_LENGTH). */
export const MAX_BODY = 20_000
/** The tablet shows the first 1000 characters of a floor note (production dispatch FLOOR_MESSAGES.text). */
export const FLOOR_TEXT = 1000
/** The counter shows this close to the limit. */
export const COUNTER_FROM = 18_000

/**
 * The modes offered, in order: a note needs threads.post; a reply needs email.send AND a customer (or a prospect, held);
 * B-TH-237: "In the portal only" needs threads.post, a customer, and the record offered to the portal (`portal`).
 */
/** tw- W2.3 (D5, Z3): Enter sends in one thread; in Reply to N (`many`) only ⌘/Ctrl+Enter does — a post to N records has no Undo. */
export const enterSends = (context: Pick<ComposerContext, 'many'>): boolean => context.many !== true

export function composerModes(context: Pick<ComposerContext, 'can' | 'party' | 'prospect'> & Partial<Pick<ComposerContext, 'portal' | 'many'>>): ComposerMode[] {
  // F-SA-282: N mode offers the portal only (and nothing when the record's customer may not read it there).
  if (context.many) return context.portal && context.can.post && context.party ? ['portal'] : []
  const modes: ComposerMode[] = []
  if (context.can.post) modes.push('note')
  if (context.can.email && (context.party !== null || context.prospect)) modes.push('reply')
  if (context.portal && context.can.post && context.party) modes.push('portal')
  return modes
}

/** Files go up as the office's own; those of a message to the customer, in the chat or by e-mail, are shown to the customer when it goes. */
export const trayModeOf = (mode: ComposerMode): 'note' | 'mail' => (mode === 'reply' ? 'mail' : 'note')

/** What is written now goes to the customer, and this person's own files cannot go with it. */
export const filesStay = (draft: Pick<ComposerDraft, 'mode' | 'forFloor'>, context: Pick<ComposerContext, 'showsFiles'>): boolean => context.showsFiles === false && toCustomer(draft.mode) && !draft.forFloor

/** What the server says about the files in the box before the press: one the factory has already is asked about once, or does not go as a new one. */
export interface SameFile {
  readonly word: 'ASK' | 'STAYS'
  /** Which files it was said about: other files are asked about again. */
  readonly key: string
}
/** Whether the box asks it now: the customer reads this message, and its files are the ones that were looked at. */
export const sameFileAsked = (draft: Pick<ComposerDraft, 'mode' | 'forFloor'>, context: Pick<ComposerContext, 'sameFile'>): SameFile | null => (toCustomer(draft.mode) && !draft.forFloor ? (context.sameFile ?? null) : null)
export const sameFileSaid = (draft: Pick<ComposerDraft, 'mode' | 'forFloor' | 'sameFileOk'>, context: Pick<ComposerContext, 'sameFile'>): boolean => {
  const asked = sameFileAsked(draft, context)
  return asked?.word === 'ASK' && draft.sameFileOk === asked.key
}

/** The name in the empty box's hint, short enough for one line of a phone: whole words, never half of one. The tab above says it whole. */
export function hintName(name: string): string {
  if (name.length <= HINT_NAME) return name
  const cut = name.slice(0, HINT_NAME + 1)
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut.slice(0, HINT_NAME)).replace(/[\s,.;:&–-]+$/, '')
}
const HINT_NAME = 20

/** What is written now goes to the customer, and of the record's files only this person's own new ones go with it. */
export const ownFilesOnly = (draft: Pick<ComposerDraft, 'mode' | 'forFloor'>, context: Pick<ComposerContext, 'showsFiles'>): boolean => context.showsFiles === 'OWN' && toCustomer(draft.mode) && !draft.forFloor

/** B-TH-237: the modes that reach the customer (a reply by e-mail, a message in the portal). */
export const toCustomer = (mode: ComposerMode): boolean => mode === 'reply' || mode === 'portal'

// ---- th-backend-g step 1 (threads plan §0.5, counts do not leak) ------------------------------------------------------------
/** The reader a saved reply is filled for (POST …/fill `audience`): the office in an office note, else the customer (its own numbers). */
export const replyAudienceOf = (mode: ComposerMode): 'CUSTOMER' | 'OFFICE' => (toCustomer(mode) ? 'CUSTOMER' : 'OFFICE')

/**
 * A saved reply's filled text added to the draft (after what is typed, a blank line between). Filled for an office note, the office's
 * numbers it named are kept with the draft, so a switch to the customer swaps them for the customer's own (switchMode).
 */
export function withSavedReply(draft: ComposerDraft, filled: { body: string; audience?: 'CUSTOMER' | 'OFFICE' | undefined; numbers?: readonly { office: string; customer: string | null }[] | undefined }): ComposerDraft {
  const body = draft.body.trim() ? `${draft.body}\n\n${filled.body}` : filled.body
  const named = filled.audience === 'OFFICE' ? (filled.numbers ?? []).filter((pair) => pair.office !== pair.customer) : []
  // F-SA-282a: new words — the API checks them again, so the hold and the tick go. F-CP-147: so does the price warning.
  return { ...withoutNamesPrice(withoutNamesOther(draft)), body, ...(named.length > 0 ? { numbers: [...(draft.numbers ?? []), ...named.map(({ office, customer }) => ({ office, customer }))] } : {}) }
}
// ---- end th-backend-g step 1

/**
 * Every visit starts on Office note (P3); a person who may only send mail starts on the reply. owr-s1-13 (look r8; prototype core.js
 * defaultUI `thread:'customer'`, chat.js :131): in the chat panel (`chat`) the box starts on "Customer sees it" — the customer's portal,
 * when it is offered; on the e-mail only where nobody of the customer can sign in to the portal and mail can go (`byMailFirst`); else it stays on Office note.
 * `floor`: the chat was opened beside a worker's question (record-frame/chat-start), so the box starts on "For the floor".
 */
export function startDraft(context: Pick<ComposerContext, 'can' | 'party' | 'prospect'> & Partial<Pick<ComposerContext, 'portal' | 'many' | 'byMailFirst'>> /* F-SA-282 */, place: { readonly chat?: boolean; readonly floor?: boolean; readonly ask?: AskToAnswer | null } = {}): ComposerDraft {
  const modes = composerModes(context)
  if (place.floor && modes.includes('note')) return withAsk({ mode: 'note', body: '', forFloor: true }, place.ask ?? null)
  return { mode: place.chat ? (customerWay(modes, context.byMailFirst) ?? modes[0] ?? 'note') : (modes[0] ?? 'note'), body: '', forFloor: false }
}

/** How the box first writes to the customer: in the portal when that is offered; by e-mail where nobody reads the portal. Null: neither. */
function customerWay(modes: readonly ComposerMode[], byMailFirst: boolean | undefined): 'portal' | 'reply' | null {
  if (byMailFirst && modes.includes('reply')) return 'reply'
  return modes.includes('portal') ? 'portal' : null
}

/** The floor note answers this question (null: no question, a note for the work order). */
export function withAsk(draft: ComposerDraft, ask: AskToAnswer | null): ComposerDraft {
  const { ask: _before, ...rest } = draft
  void _before
  return ask ? { ...rest, ask } : rest
}

/** The longest answer a worker reads on a basket (the API's: calls rules CALL_LIMITS.resolutionNote). */
export const ASK_ANSWER_MAX = CALL_LIMITS.resolutionNote

/** What stands in place of the box: the closed thread, no right to write, or the box itself. */
export function boxState(context: Pick<ComposerContext, 'can' | 'party' | 'prospect' | 'closed'> & Partial<Pick<ComposerContext, 'portal' | 'many'>> /* F-SA-282 */): 'closed' | 'noRight' | 'open' {
  if (context.closed) return 'closed'
  if (composerModes(context).length === 0) return 'noRight'
  return 'open'
}

/** "For the floor" is offered on a work order's note only (B-W2b-F5; the API refuses it elsewhere). */
export const floorOffered = (context: Pick<ComposerContext, 'recordType'>, mode: ComposerMode): boolean => mode === 'note' && context.recordType === 'WorkOrder'

/** The reply's audience: the customer, or the prospect. */
export const audienceName = (context: Pick<ComposerContext, 'party' | 'prospect'>): string => context.party?.name ?? context.prospect?.name ?? ''

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The people a text @mentions, by TH-1c's one rule (helpers' mentionsIn: a whole name after "@", case aside, not inside a word). */
export function mentionsOf(body: string, people: readonly ComposerPerson[]): ComposerPerson[] {
  return mentionsIn(body, people).flatMap((id) => people.filter((person) => person.id === id))
}

/** A switch note: a key of record-thread-composer and its parameters. */
export interface SwitchNote {
  key: string
  params?: Record<string, string | number>
}

/**
 * A switch of audience. The text stays; leaving the note, each @mention is taken out of the text (mentions live only in Office
 * notes, T5-F05) and named; the floor tick goes (only a note goes to the floor). Files are the tray's: the tray marks an office-only
 * file in a reply and Send waits until it is shared or taken off (B-TH-206).
 */
/**
 * tw- fx2 (walk G-24): × on the bar — the draft without its reply (or correction). A reply puts the audience back to what the box had
 * before Reply (the safe default), when that audience is still offered; `notes` null: the box keeps the notes it shows.
 */
export function withoutLink(draft: ComposerDraft, modes: readonly ComposerMode[], people: readonly ComposerPerson[]): { draft: ComposerDraft; notes: SwitchNote[] | null } {
  const { link, ...rest } = draft
  const before = link?.kind === 'reply' ? link.before : undefined
  if (before && before !== draft.mode && modes.includes(before)) return switchMode(rest, before, people)
  return { draft: rest, notes: null }
}

export function switchMode(draft: ComposerDraft, to: ComposerMode, people: readonly ComposerPerson[]): { draft: ComposerDraft; notes: SwitchNote[] } {
  if (draft.mode === to) return { draft, notes: [] }
  // B-TH-236: a correction keeps the way of the message it corrects; leaving that way lets the correction go (said).
  const correction = draft.link?.kind === 'correct' && draft.link.way && draft.link.way !== to
  // tw- W1.4 (R4): a reply that quotes an office note going to the customer drops the quote (said); the server refuses it anyway.
  const quoteDropped = draft.link?.kind === 'reply' && (draft.link.audience === 'note' || draft.link.forFloor === true) && toCustomer(to)
  const keptLink = draft.link && !correction && !quoteDropped ? { link: draft.link } : {}
  const linkNotes: SwitchNote[] = correction ? [{ key: 'switch.correction' }] : quoteDropped ? [{ key: 'switch.quote' }] : []
  if (to === 'note') {
    // F-SA-282a: an office note is never checked for another customer's name: the portal's hold and its tick go.
    // F-CP-147: another audience, another check — the price warning goes too.
    const { link: _link, ...rest } = withoutNamesPrice(withoutNamesOther(draft))
    void _link
    return { draft: { ...rest, mode: to, ...keptLink }, notes: linkNotes }
  }
  const mentioned = mentionsOf(draft.body, people)
  let body = draft.body
  // owr-s1-31: both ways a person is written (the whole name, the panel's first-name word).
  for (const person of mentioned) body = withoutMention(body, person)
  const notes: SwitchNote[] = mentioned.length > 0 ? [{ key: 'switch.mentions', params: { names: mentioned.map((person) => `@${person.word ?? person.name}`).join(', ') } }] : []
  // B-TH-236: an amount stays on office notes: leaving the note takes it off (said).
  if (draft.amount !== undefined && draft.amount.trim() !== '') notes.push({ key: 'switch.amount' })
  // th-backend-g step 1 (§0.5): the office's numbers a saved reply put in the note become the customer's own (said).
  if (draft.numbers && draft.numbers.length > 0) {
    const swapped = swapNumbers(body, draft.numbers)
    body = swapped.body
    if (swapped.swapped.length > 0) notes.push({ key: 'switch.numbers', params: { numbers: swapped.swapped.join(', ') } })
  }
  // F-SA-265: the chip goes with the box when the customer has its own words for it; an office-only one stays in office notes (said).
  const keptAbout = draft.about && draft.about.customer !== null ? { about: draft.about } : {}
  if (draft.about && draft.about.customer === null) notes.push({ key: 'switch.about' })
  return { draft: { mode: to, body, forFloor: false, ...keptLink, ...keptAbout }, notes: [...notes, ...linkNotes] }
}

/**
 * Why Send waits (a key of record-thread-composer, and its parameters), or null: offline first (the text stays here), then a
 * send on its way, a prospect's reply, an empty message, a text too long; then the tray's or the recipients' own reason
 * (`extra`, already in words: "Waiting for 2 files").
 */
export function heldReason(
  draft: ComposerDraft,
  context: Pick<ComposerContext, 'offline' | 'prospect' | 'party'> & Partial<Pick<ComposerContext, 'sameFile' | 'floorHeld' | 'floorWork'>>,
  more: { sending?: boolean; hasFiles?: boolean } = {},
): { key: string; params?: Record<string, string | number> } | null {
  if (context.offline) return { key: 'held.offline' }
  if (more.sending) return { key: 'held.sending' }
  if (toCustomer(draft.mode) && !context.party && context.prospect) return { key: 'held.prospect' }
  if (draft.body.trim() === '' && !more.hasFiles) return { key: 'held.empty' }
  // An answer to a worker has words, with or without a picture.
  if (draft.ask && draft.body.trim() === '') return { key: 'held.empty' }
  const length = [...draft.body].length
  const most = draft.ask ? ASK_ANSWER_MAX : MAX_BODY
  if (length > most) return { key: 'held.tooLong', params: { count: length - most } }
  // ---- B-TH-236 (B-TH-049): the amount as typed, and a floor note whose words look like a price (held with what looked like one).
  if (draft.mode === 'note') {
    const problem = amountProblem(draft.amount, { forFloor: draft.forFloor })
    if (problem) return { key: problem.key === 'amount.floor' ? 'held.amountFloor' : 'held.amount' }
    const found = floorPriceFound(draft.body, draft.forFloor)
    if (found) return { key: 'held.floorPrice', params: { found } }
  }
  // ---- end B-TH-236
  if (answersFloor(draft) && draft.link?.floorOver) return { key: 'held.floorOver' }
  if (draft.forFloor && !answersFloor(draft) && context.floorHeld) return { key: `floor.${context.floorHeld}` }
  if (floorAsks(draft, context)) return { key: 'held.floorPick' }
  // ---- F-SA-282a (B-SA-073): the API held the text — it names another customer of ours — until it changes or the writer ticks it.
  if (namesOtherAsked(draft) && draft.namesNoOtherCustomer !== true) return { key: 'held.namesOther' }
  const same = sameFileAsked(draft, context)
  if (same?.word === 'STAYS') return { key: 'held.sameFileStays' }
  if (same && !sameFileSaid(draft, context)) return { key: 'held.sameFile', params: { party: context.party?.name ?? '' } }
  const crossed = crossedAsked(draft)
  if (crossed) return { key: `held.crossed.${crossed}`, params: { party: context.party?.name ?? '' } }
  return null
}

// ---- F-SA-282a (sales page plan R7; B-SA-073; the production notes' R-47 rule) --------------------------------------------------
/** The box offers the tick "This text names no other customer": the API held this text in the portal (409 NAMES_OTHER_CUSTOMER). */
export const namesOtherAsked = (draft: Pick<ComposerDraft, 'mode' | 'namesOther'>): boolean => draft.mode === 'portal' && draft.namesOther === true

/** The draft without the API's hold and the writer's tick (new words, another audience). */
export function withoutNamesOther(draft: ComposerDraft): ComposerDraft {
  if (draft.namesOther === undefined && draft.namesNoOtherCustomer === undefined) return draft
  const { namesOther: _held, namesNoOtherCustomer: _ticked, ...rest } = draft
  void _held
  void _ticked
  return rest
}

/** The text back in the box after the API held it: in the portal, held, the tick not set. */
export const heldForNamesOther = (draft: ComposerDraft): ComposerDraft => ({ ...withoutNamesOther(draft), mode: 'portal', namesOther: true, namesNoOtherCustomer: false })

/** A change of the draft in the box: a change of the words lets the hold and the tick go (the API checks the new words again). */
export function draftAfter(draft: ComposerDraft, next: Partial<ComposerDraft>): ComposerDraft {
  const changed = next.body !== undefined && next.body.trim() === '' ? withoutCrossed({ ...draft, ...next }) : { ...draft, ...next }
  // F-CP-147: new words are checked again for a price too (the warning goes with them).
  return next.body !== undefined && next.body !== draft.body ? withoutNamesPrice(withoutNamesOther(changed)) : changed
}

/** What the next try in the portal sends: the tick, only when the box asked for it and it is set. */
export const namesNoOtherCustomerOf = (draft: ComposerDraft): boolean => namesOtherAsked(draft) && draft.namesNoOtherCustomer === true
// ---- end F-SA-282a

// ---- F-CP-147 (customer page plan C4, the money wall L3; Owner O5 "warn, never block"; B-CP-020) ---------------------------------
/** The box warns that its words name a price (an office note, or a message in the portal): the API held exactly these words. */
export const namesPriceAsked = (draft: Pick<ComposerDraft, 'mode' | 'namesPrice'>): boolean => (draft.mode === 'note' || draft.mode === 'portal') && draft.namesPrice === true

/** The draft without the price warning (new words, another audience). */
export function withoutNamesPrice(draft: ComposerDraft): ComposerDraft {
  if (draft.namesPrice === undefined) return draft
  const { namesPrice: _held, ...rest } = draft
  void _held
  return rest
}

/** The text back in the box after the API held it for a price: the same words, the same audience, the warning on. */
export const heldForNamesPrice = (draft: ComposerDraft): ComposerDraft => ({ ...draft, namesPrice: true })

/** What the next Send carries: "Send anyway" — pricesInWordsOk — only when the box warned for these very words. */
export const pricesInWordsOkOf = (draft: ComposerDraft): boolean => namesPriceAsked(draft)
// ---- end F-CP-147

// ---- words that change their reader from inside the factory to the customer ------------------------------------------------------
/** The box asks once: these words were written for the office (or the floor) and now stand in the customer's box. */
export const crossedAsked = (draft: Pick<ComposerDraft, 'mode' | 'crossed' | 'body'>): 'office' | 'floor' | null => (toCustomer(draft.mode) && draft.body.trim() !== '' ? (draft.crossed ?? null) : null)

/** The draft without the question (answered with yes, or the words are gone). */
export function withoutCrossed(draft: ComposerDraft): ComposerDraft {
  if (draft.crossed === undefined) return draft
  const { crossed: _crossed, ...rest } = draft
  void _crossed
  return rest
}
// ---- end

/** Send names who gets it. B-TH-237: "Post to Brand Alpha" in the portal. */
export const sendKey = (mode: ComposerMode): string => (mode === 'note' ? 'send.note' : mode === 'portal' ? 'send.portal' : 'send.reply')

/** B-TH-236: the floor tick of a note that corrects a note on the floor's tablets is on and stays on (the floor reads the correction too). */
export const floorLocked = (draft: Pick<ComposerDraft, 'link'>): boolean => draft.link?.kind === 'correct' && draft.link.forFloor === true

/** A reply in an order's chat that answers a message of the floor: it goes to that message's work order and basket. */
export const answersFloor = (draft: Pick<ComposerDraft, 'link' | 'forFloor'>): boolean => draft.forFloor && draft.link?.kind === 'reply' && draft.link.forFloor === true

// ---- whom on the floor ---------------------------------------------------------------------------------------------------------------
/** Several works of the order are being made and nobody picked whom the message is for: asked before the words go. An answer to a worker's question knows its basket. */
export const floorAsks = (draft: Pick<ComposerDraft, 'link' | 'forFloor' | 'floorTo' | 'ask'>, context: Partial<Pick<ComposerContext, 'floorWork'>>): boolean => draft.forFloor && !draft.ask && !answersFloor(draft) && draft.floorTo === undefined && (context.floorWork?.length ?? 0) > 1

/** The one a message goes to when nobody picked: the order's one work, all its baskets. Null: nothing to say (no work, or several). */
export function floorToOf(draft: Pick<ComposerDraft, 'floorTo'>, context: Partial<Pick<ComposerContext, 'floorWork'>>): FloorTo | null {
  if (draft.floorTo) return draft.floorTo
  const work = context.floorWork ?? []
  return work.length === 1 ? { workOrderId: work[0]!.id } : null
}

/** Whom it goes to, in words: a basket's name, everybody of one work, everybody of the order. A pick that is gone says nothing. */
export function floorToWords(to: FloorTo | null, work: readonly FloorWork[]): { readonly key: string; readonly params?: Record<string, string | number> } | null {
  if (!to) return null
  if ('all' in to) return { key: 'floorTo.all', params: { count: work.reduce((sum, one) => sum + one.baskets.length, 0) } }
  const one = work.find((entry) => entry.id === to.workOrderId)
  if (!one) return null
  const basket = to.basketId ? one.baskets.find((entry) => entry.id === to.basketId) : undefined
  if (basket) return { key: 'floorTo.basket', params: { basket: basket.name, name: one.name } }
  return { key: 'floorTo.work', params: { name: one.name, count: one.baskets.length } }
}
// ---- end

/** The box's line under the text when a floor note is longer than a tablet shows. */
export const floorTooLong = (draft: ComposerDraft): boolean => draft.forFloor && [...draft.body].length > FLOOR_TEXT

/**
 * R and N switch the box from outside it (T5-F11): R = reply (when offered), N = note. Inside a field the keys type text; with
 * the box held they do nothing. Answers the mode to take, or null.
 */
export function keyMode(key: string, modes: readonly ComposerMode[], inField: boolean): ComposerMode | null {
  if (inField) return null
  const lower = key.toLowerCase()
  if (lower === 'r' && modes.includes('reply')) return 'reply'
  if (lower === 'n' && modes.includes('note')) return 'note'
  return null
}

// ---- owr-s1-5 step 5.5 (design § 5e row 7; prototype chat.js :131 the chips, :142 the hint line; AUD ui.js:98) -----------------------
/** The office's three audiences, as chips above the writing row: Customer sees it · Office note · For the floor. */
export type Audience = 'customer' | 'office' | 'floor'

/** Each chip's DS group tone (emerald · yellow · orange) for its pressed look and the hint line. */
export const AUDIENCE_TONE: Readonly<Record<Audience, 'emerald' | 'yellow' | 'orange'>> = { customer: 'emerald', office: 'yellow', floor: 'orange' }

/** The chips this composer offers: Customer sees it (a way to the customer), Office note, For the floor (ONLY an order chat; a work order's notes). */
export function audiencesOf(context: Pick<ComposerContext, 'recordType'>, modes: readonly ComposerMode[]): Audience[] {
  if (isFloorReadRoom(context.recordType)) return modes.includes('note') ? ['floor'] : [] // session 5 N24: everybody in the room reads it
  const out: Audience[] = []
  if (modes.some(toCustomer)) out.push('customer')
  if (modes.includes('note')) out.push('office')
  if (modes.includes('note') && floorChat(context)) out.push('floor')
  return out
}

/** The floor reads an order chat's floor notes (S1-contract § 4 floor-notes) and a work order's (today's forFloor note). */
export const floorChat = (context: Pick<ComposerContext, 'recordType'>): boolean => context.recordType === 'SalesOrder' || context.recordType === 'WorkOrder'

/**
 * Session 5 N24: the box of a conversation the floor reads ("Floor · everybody", a team's room) writes to the floor, always: its words are
 * held when they look like a price, no amount, no voice note. The draft itself never carries the tick (the API refuses it there: every note
 * of such a room reaches the floor), so this is the box's view of it. Any other record: the draft as it is.
 */
export const roomDraft = (context: Pick<ComposerContext, 'recordType'>, draft: ComposerDraft): ComposerDraft => (isFloorReadRoom(context.recordType) && !draft.forFloor ? { ...draft, forFloor: true } : draft)

/** The pressed chip of a draft. */
export const audienceOf = (draft: Pick<ComposerDraft, 'mode' | 'forFloor'>): Audience => (draft.forFloor ? 'floor' : toCustomer(draft.mode) ? 'customer' : 'office')

/** Said to a screen reader when the reader changes: "The customer reads this." · "Only the office reads this note." · "The floor reads this. The customer does not." */
export const hintKey = (audience: Audience): string => `hint.${audience}`

/** The draft a chip press makes: Customer sees it → the portal when offered (the e-mail first where nobody reads the portal), else the e-mail; Office note → a note; For the floor → a floor note. */
export function draftForAudience(draft: ComposerDraft, audience: Audience, modes: readonly ComposerMode[], people: readonly ComposerPerson[], order = false, byMailFirst = false): { draft: ComposerDraft; notes: SwitchNote[] } {
  if (audience === 'customer') {
    const to: ComposerMode = toCustomer(draft.mode) ? draft.mode : (customerWay(modes, byMailFirst) ?? 'reply')
    const from = audienceOf(draft)
    const made = switchMode({ ...draft, forFloor: false }, to, people)
    // Words written for a reader inside the factory: asked once before they reach the customer. The other way is never asked.
    return from !== 'customer' && made.draft.body.trim() !== '' ? { ...made, draft: { ...made.draft, crossed: from } } : made
  }
  const note = switchMode(withoutCrossed(audience === 'floor' ? draft : withAsk(draft, null)), 'note', people)
  const next = { ...withoutFloorTo(note.draft), ...(audience === 'floor' && draft.floorTo ? { floorTo: draft.floorTo } : {}), forFloor: audience === 'floor' }
  // On an order's chat a floor message and the order's own messages stand on two threads: an answer never crosses (the link goes, said).
  if (next.link?.kind === 'reply' && draft.link && order && (next.link.forFloor === true) !== next.forFloor) {
    const { link: _link, ...rest } = next
    void _link
    return { draft: rest, notes: [...note.notes, { key: next.forFloor ? 'switch.replyFloor' : 'switch.floorReply' }] }
  }
  return { draft: next, notes: note.notes }
}

/** The draft without whom on the floor it was for. */
function withoutFloorTo(draft: ComposerDraft): ComposerDraft {
  if (draft.floorTo === undefined) return draft
  const { floorTo: _to, ...rest } = draft
  void _to
  return rest
}

/** Who hears a voice message recorded in this box: the office, the customer in the portal, the floor. Never an e-mail (null: no microphone). */
export type VoiceAudience = 'OFFICE' | 'PARTNER' | 'FLOOR'
export const voiceAudienceOf = (draft: Pick<ComposerDraft, 'mode' | 'forFloor'>): VoiceAudience | null => (draft.forFloor ? 'FLOOR' : draft.mode === 'note' ? 'OFFICE' : draft.mode === 'portal' ? 'PARTNER' : null)
