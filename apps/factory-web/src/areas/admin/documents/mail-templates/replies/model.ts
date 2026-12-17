import { REPLY_LIMITS, REPLY_RECORD_TYPES, replyPlaceholdersOf, type ReplyRecordType } from '@nexus/factory-domain/templates/replies'
import { fillPlaceholders, type PlaceholderValues } from '@nexus/factory-domain/templates/placeholders'
import { SAVED_REPLY_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { valuesIn } from '../../../../../list-frame/filters/model'
import { barDay, barTest } from '../../../kit/bar'
import type { CompanyChoice, ListNotice, ListRead } from '../../doc-templates/model'
import { wordProblems, type Said } from '../../template-editor/model'
import type { SavedRepliesAnswer, SavedReply, SavedReplyBody } from './api'
import { isMessageLanguage, MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/factory-domain/templates/message-languages' // th-backend-g step 3

/**
 * B-TH-279 — Admin › Documents › E-mail templates › Saved replies (threads plan TH-6, O-ADM-MAILTPL.replies-F01; back end B-W2b-422's
 * saved replies and B-TH-046's requests), pure: the messages a person writes again and again — a delay notice, a question about a
 * request, a certificate sent — per language (the five message languages: th-backend-g step 3) and per kind of record (or any), a person's
 * own or shared with the office. This view keeps them; the send panel and the thread only pick one, fill it with the record's
 * values and let the person change it before sending: a saved reply sends nothing.
 *
 * Who may do what (the API decides; the screen says it before the click): email.send keeps one's own and uses the shared ones;
 * email.replies.share writes, changes and deletes the shared ones (`mayShare` of the list, `mayChange` of each reply). A shared
 * reply is shown to everyone who writes mail for its company, by name, with nobody's private replies (each person sees only
 * their own and the shared ones). Placeholders are the record's own names (factory-domain templates/replies REPLY_PLACEHOLDERS);
 * the preview fills them with made-up values here — never a real customer, never a record.
 */

/**
 * The languages a saved reply is written in. th-backend-g step 3 (B-TH-098's web half): the five message languages — Italian, English,
 * German, French, Spanish — each written by a person (never translated); a contact who reads none of them is offered English.
 */
export const REPLY_LANGUAGES = MESSAGE_LANGUAGES
export type ReplyLanguage = MessageLanguage

/** The record kinds a reply may be for, then ANY (a reply for any record). */
export const RECORD_CHOICES = [...REPLY_RECORD_TYPES, 'ANY'] as const
export type RecordChoice = (typeof RECORD_CHOICES)[number]

/** The E-mail templates section's two parts: the mails Nexus sends by itself, and the saved replies people send. */
export const MAIL_PARTS = ['templates', 'replies'] as const
export type MailPart = (typeof MAIL_PARTS)[number]
export const mailPartOf = (params: { get(name: string): string | null } | null): MailPart => (params?.get('part') === 'replies' ? 'replies' : 'templates')

export interface RepliesFilter {
  /** N33: the filter bar's term (language, record, whose, changed). */
  readonly f: string
  readonly q: string
}

export const NO_FILTER: RepliesFilter = { f: '', q: '' }

/** A reply as typed in the editor: a new one (no id), or a change of one read at its version. */
export interface ReplyDraft {
  readonly id: string | null
  readonly version: number | null
  readonly name: string
  readonly language: ReplyLanguage
  readonly record: RecordChoice
  readonly shared: boolean
  readonly body: string
}

export interface SavedRepliesModel {
  prefix: string
  companies: readonly CompanyChoice[]
  companyId: string | null
  read: ListRead<SavedRepliesAnswer>
  /** The reader writes mail (email.send): may keep their own; without it nothing is read and the section is held (`held`). */
  mayWrite: boolean
  /** gh-b-11: why the list is not read (a `tpl.replies.held.*` key: no email.send), or null/absent: it is read. */
  held?: string | null
  filter?: RepliesFilter
  selected?: readonly string[]
  /** The editor open (a new reply or a change), and why its last save was refused. */
  editor?: { draft: ReplyDraft; problem: Said | null } | null
  /** Delete N? (the replies the reader may change among the selected). */
  confirm?: { rows: readonly SavedReply[] } | null
  busy?: boolean
  notice?: ListNotice | null
  asOf?: string | null
  updates?: number
}

const recordOf = (type: string | null): RecordChoice => ((REPLY_RECORD_TYPES as readonly string[]).includes(type ?? '') ? (type as ReplyRecordType) : 'ANY')
const typeOf = (record: RecordChoice): ReplyRecordType | null => (record === 'ANY' ? null : record)
// th-backend-g step 3: a reply keeps its own language (a German one stays German when edited); none of the five reads as Italian.
const languageOf = (language: string): ReplyLanguage => (isMessageLanguage(language) ? language : 'it')

/** The rows of the filter bar (record ANY = the replies for any record) and of the search in the name and the words. */
export function replyRowsOf(answer: SavedRepliesAnswer | null, filter: RepliesFilter = NO_FILTER): SavedReply[] {
  if (!answer) return []
  const q = filter.q.trim().toLowerCase()
  return answer.replies
    .filter(
      barTest<typeof SAVED_REPLY_FILTERS, SavedReply>(SAVED_REPLY_FILTERS, filter.f, {
        language: (reply) => reply.language,
        recordType: (reply) => recordOf(reply.recordType),
        whose: (reply) => (reply.shared ? 'SHARED' : 'OWN'),
        changed: (reply) => barDay(reply.updatedAt),
      }),
    )
    .filter((reply) => (q ? reply.name.toLowerCase().includes(q) || reply.body.toLowerCase().includes(q) : true))
    .sort((a, b) => Number(b.shared) - Number(a.shared) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** "Shared with the office" or "Yours" (a person's own replies are never anyone else's to see). */
export const whoseKey = (reply: Pick<SavedReply, 'shared'>): string => (reply.shared ? 'tpl.replies.whose.shared' : 'tpl.replies.whose.own')

/** The kind of record in words (`tpl.replies.record.Inquiry` = "A request (Sales › Incoming)"). */
export const recordKey = (type: string | null): string => `tpl.replies.record.${recordOf(type)}`

/** The one value a field of the bar picks (a new reply starts with it); null: none, or several. */
const onePicked = (filter: RepliesFilter, key: string): string | null => {
  const picked = valuesIn(SAVED_REPLY_FILTERS, filter.f, key)
  return picked.length === 1 ? picked[0]! : null
}

/** A new reply: the bar's language and record when one is chosen; own unless the reader keeps the shared ones and asks. */
export const newDraft = (filter: RepliesFilter = NO_FILTER, shared = false): ReplyDraft => ({ id: null, version: null, name: '', language: languageOf(onePicked(filter, 'language') ?? 'it'), record: (onePicked(filter, 'recordType') as RecordChoice | null) ?? 'Inquiry', shared, body: '' })

export const draftOf = (reply: SavedReply): ReplyDraft => ({ id: reply.id, version: reply.version, name: reply.name, language: languageOf(reply.language), record: recordOf(reply.recordType), shared: reply.shared, body: reply.body })

/** The placeholders a reply for this record may use (the record's own names, then those every record fills). */
export const placeholdersFor = (record: RecordChoice): readonly string[] => replyPlaceholdersOf(typeOf(record))

/** The problems of a draft, by field: the name (one line, 1 to 120), the words (not empty, the limit, the placeholders offered). */
export function draftProblems(draft: ReplyDraft): { name: Said[]; body: Said[] } {
  const name = draft.name.trim()
  const nameProblems: Said[] = name === '' || name.length > REPLY_LIMITS.name || /[\r\n]/.test(draft.name) ? [{ key: 'tpl.replies.problem.name', params: { limit: REPLY_LIMITS.name } }] : []
  const bodyProblems: Said[] = draft.body.trim() === '' ? [{ key: 'tpl.replies.problem.body' }] : wordProblems(draft.body, REPLY_LIMITS.body, placeholdersFor(draft.record))
  return { name: nameProblems, body: bodyProblems }
}

const hasProblems = (draft: ReplyDraft): boolean => {
  const problems = draftProblems(draft)
  return problems.name.length + problems.body.length > 0
}

/** What a save sends: a new reply whole; a change only what changed (null: nothing changed). */
export function draftBody(reply: SavedReply | null, draft: ReplyDraft, companyId: string | null): (SavedReplyBody & { shared: boolean }) | Partial<SavedReplyBody> | null {
  const words: SavedReplyBody = { name: draft.name.trim(), language: draft.language, body: draft.body.replace(/\r\n?/g, '\n').trim(), recordType: typeOf(draft.record), companyId: reply ? reply.companyId : companyId }
  if (!reply) return { ...words, shared: draft.shared }
  const changed: Partial<SavedReplyBody> = {}
  if (words.name !== reply.name) changed.name = words.name
  if (words.language !== reply.language) changed.language = words.language
  if (words.body !== reply.body) changed.body = words.body
  if (words.recordType !== reply.recordType) changed.recordType = words.recordType
  return Object.keys(changed).length > 0 ? changed : null
}

/** Why Save waits (the right first, then a shared reply without the share right, busy, the words' problems, nothing changed), or null. */
export function saveHeld(state: { reply: SavedReply | null; draft: ReplyDraft; mayWrite: boolean; mayShare: boolean; busy: boolean; companyId: string | null }): string | null {
  if (!state.mayWrite) return 'tpl.replies.held.noRight'
  if (state.reply && !state.reply.mayChange) return state.reply.shared ? 'tpl.replies.held.sharedNoRight' : 'tpl.replies.held.notYours'
  if (!state.reply && state.draft.shared && !state.mayShare) return 'tpl.replies.held.share'
  if (state.busy) return 'tpl.held.busy'
  if (hasProblems(state.draft)) return 'tpl.held.problems'
  if (state.reply && draftBody(state.reply, state.draft, state.companyId) === null) return 'tpl.held.nothingChanged'
  return null
}

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B23): the list is GET /templates/replies, which asks email.send (factory-api
 * platform/templates/manifest.ts). Without it nothing is read: the section is held with the words saying why (before, the read
 * was sent and its 403 shown as a load failure with Try again).
 */
export const repliesHeld = (permissions: readonly string[]): 'tpl.replies.held.noRead' | null => (permissions.includes('email.send') ? null : 'tpl.replies.held.noRead')

/** The replies of a selection a person may delete (their own; a shared one with the share right): the rest are left out, said. */
export function deleteReach(rows: readonly SavedReply[]): { applies: SavedReply[]; left: number } {
  const applies = rows.filter((reply) => reply.mayChange)
  return { applies, left: rows.length - applies.length }
}

/** A row that cannot be ticked, in words (null: it can). */
export const replyRowHeld = (reply: Pick<SavedReply, 'mayChange' | 'shared'>): string | null => (reply.mayChange ? null : reply.shared ? 'tpl.replies.held.sharedNoRight' : 'tpl.replies.held.notYours')

/**
 * Made-up values of a sample record for the preview, per language (never a real customer, order or person). th-backend-g step 1
 * (§0.5): the record numbers as the customer reads them in a text to it (its own "#12", never the office's series); step 3: German,
 * French and Spanish take the English words with the dates written as numbers (as the API writes them).
 */
const SAMPLE_IT_EN: Readonly<Record<'it' | 'en', PlaceholderValues>> = Object.freeze({
  it: {
    'contact.name': 'Anna Esempio',
    'party.name': 'Cliente Esempio S.r.l.',
    'me.name': 'Lucia Esempio',
    today: '29/10/2026',
    'company.name': 'Fabbrica Demo',
    'company.legalName': 'Fabbrica Demo S.r.l.',
    'company.tradeName': 'Fabbrica Demo',
    'order.number': '#12',
    'order.customerRef': 'PO-7781',
    'order.promiseDate': '20/11/2026',
    'order.deliveryDate': '18/11/2026',
    'quote.number': '#3',
    'quote.validUntil': '30/11/2026',
    'case.number': 'SVC-2026-0042',
    'shipment.number': 'SH-2026-0031',
    'inquiry.number': '#7',
    'inquiry.yourNumber': '7',
    'inquiry.subject': 'Giacca touring, 120 pezzi',
    'inquiry.wantedDate': '15/01/2027',
  },
  en: {
    'contact.name': 'Ann Example',
    'party.name': 'Example Customer Ltd',
    'me.name': 'Lucy Example',
    today: '29 Oct 2026',
    'company.name': 'Demo Factory',
    'company.legalName': 'Fabbrica Demo S.r.l.',
    'company.tradeName': 'Demo Factory',
    'order.number': '#12',
    'order.customerRef': 'PO-7781',
    'order.promiseDate': '20 Nov 2026',
    'order.deliveryDate': '18 Nov 2026',
    'quote.number': '#3',
    'quote.validUntil': '30 Nov 2026',
    'case.number': 'SVC-2026-0042',
    'shipment.number': 'SH-2026-0031',
    'inquiry.number': '#7',
    'inquiry.yourNumber': '7',
    'inquiry.subject': 'Touring jacket, 120 pieces',
    'inquiry.wantedDate': '15 Jan 2027',
  },
})

const NUMERIC_DATES: PlaceholderValues = { today: '29/10/2026', 'order.promiseDate': '20/11/2026', 'order.deliveryDate': '18/11/2026', 'quote.validUntil': '30/11/2026', 'inquiry.wantedDate': '15/01/2027' }
export const SAMPLE_VALUES: Readonly<Record<ReplyLanguage, PlaceholderValues>> = Object.freeze({
  it: SAMPLE_IT_EN.it,
  en: SAMPLE_IT_EN.en,
  de: { ...SAMPLE_IT_EN.en, ...NUMERIC_DATES },
  fr: { ...SAMPLE_IT_EN.en, ...NUMERIC_DATES },
  es: { ...SAMPLE_IT_EN.en, ...NUMERIC_DATES },
})

/** The draft's words as a sample record fills them: only the placeholders its record offers (any other is left empty, as a record leaves it). */
export function replyPreview(draft: Pick<ReplyDraft, 'body' | 'language' | 'record'>): string {
  const offered = new Set(placeholdersFor(draft.record))
  // th-backend-g step 1: a supplier's purchase order keeps its own number (no customer series).
  const sample = draft.record === 'PurchaseOrder' ? { ...SAMPLE_VALUES[draft.language], 'order.number': 'PO-2026-0042' } : SAMPLE_VALUES[draft.language]
  const values = Object.fromEntries(Object.entries(sample).filter(([name]) => offered.has(name)))
  return fillPlaceholders(draft.body, values)
}
