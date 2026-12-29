import { createHmac, timingSafeEqual } from 'node:crypto'
import { said, inWords, type Issue } from '../core/errors'
import { inBoth, type CheckResult } from '../core/overrides'
import { inQuoteMarks } from '../core/quotes'
import { PURPOSE_RULES } from '../links/purposes'
import { asMoney, type Money } from '../money/marked'
import { dayWords } from '../sales/change-requests/rules'
import { isMarkupShape, MARKUP_MAX_BYTES, MARKUP_MAX_SHAPES, MARKUP_NOTE_MAX, type MarkupShape } from '../files/markup/rules'
import { isAnswered, KIND_RULES, type ApprovalDecision, type ApprovalKind, type ApprovalLocale, type ApprovalStatus, type Words } from './kinds'

/**
 * The rules of an approval request (B-W2b-184), pure: what the office may ask, what a partner may answer and when, and the
 * words a person reads. The database's guard (…_links_depth_w2b_guards factory_approval_request_guard) holds the same shape
 * for every login; these say it first, in words, at the field.
 *
 *   ask       a kind for the record type; the question in words (1..4000); due 1 hour .. the kind's most days ahead;
 *             files of the record (0..20, at least one for a sample, a colour, a leather, an artwork, a proof)
 *   answer    OPEN and not past due (an expired request answers nothing); APPROVED, APPROVED_WITH_CHANGES where the kind
 *             allows it, REFUSED; words for a change or a refusal (≤ 4000); a typed full name (2..200); an optional photo
 *             markup on one of the request's files (1..200 arrows and circles, a note ≤ 2000, a page on a PDF)
 *   withdraw  OPEN only; a reason ≤ 500
 *   expire    OPEN and past due (the expiry job; the database refuses it earlier)
 */

export const APPROVAL_LIMITS = Object.freeze({ question: 4000, answer: 4000, typedName: 200, typedNameMin: 2, files: 20, reason: 500, minDueMs: 60 * 60 * 1000 })
const DAY_MS = 86_400_000

const clean = (value: string | null | undefined): string => (value ?? '').trim()

export interface AskDraft {
  readonly kind: ApprovalKind
  readonly recordType: string
  readonly question: string
  readonly dueAt: Date
  readonly fileCount: number
}

/** The due time asked, or the kind's default from now. */
export const dueAtFor = (kind: ApprovalKind, asked: Date | null | undefined, now: Date): Date => asked ?? new Date(now.getTime() + KIND_RULES[kind].dueDays.default * DAY_MS)

export function askProblems(draft: AskDraft, now: Date): Issue[] {
  const rule = KIND_RULES[draft.kind]
  const issues: Issue[] = []
  if (!rule.recordTypes.includes(draft.recordType)) issues.push({ path: 'body/recordType', ...inWords(`A ${rule.name.en.toLowerCase()} is asked on ${rule.recordTypes.join(', ')}, not on a ${draft.recordType}.`, 'Questo tipo di approvazione non si chiede qui.') })
  const question = clean(draft.question)
  if (question === '') issues.push({ path: 'body/question', ...inWords('Say what you ask them to approve, in words.', 'Scrivi con parole tue che cosa devono approvare.') })
  else if (question.length > APPROVAL_LIMITS.question) issues.push({ path: 'body/question', ...inWords(`At most ${APPROVAL_LIMITS.question} characters.`, `Al massimo ${APPROVAL_LIMITS.question} caratteri.`) })
  const ahead = draft.dueAt.getTime() - now.getTime()
  if (!Number.isFinite(ahead) || ahead < APPROVAL_LIMITS.minDueMs) issues.push({ path: 'body/dueAt', ...inWords('The answer is due at least an hour from now.', 'La risposta serve tra almeno un’ora.') })
  else if (ahead > rule.dueDays.max * DAY_MS) issues.push({ path: 'body/dueAt', ...inWords(`The answer is due within ${rule.dueDays.max} days.`, `La risposta serve entro ${rule.dueDays.max} giorni.`) })
  if (draft.fileCount > APPROVAL_LIMITS.files) issues.push({ path: 'body/fileIds', ...inWords(`At most ${APPROVAL_LIMITS.files} files.`, `Al massimo ${APPROVAL_LIMITS.files} file.`) })
  if (rule.needsFiles && draft.fileCount === 0) issues.push({ path: 'body/fileIds', ...inWords(`A ${rule.name.en.toLowerCase()} is approved on its photos or file: add at least one.`, 'Si approva guardando le foto o il file: aggiungine almeno uno.') })
  return issues
}

export interface MarkupDraft {
  readonly fileId: string
  /** The page of a PDF; null on a picture. */
  readonly page: number | null
  readonly shapes: readonly unknown[]
  readonly note: string | null
}

export interface AnswerDraft {
  readonly kind: ApprovalKind
  readonly decision: ApprovalDecision
  readonly answer: string | null | undefined
  readonly typedName: string | null | undefined
  readonly markup?: MarkupDraft | null | undefined
}

/**
 * The partner's markup on a photo of the request (design links.approve "Mark the photo": arrows and circles, a note, "Add to
 * my comment"): kept as an overlay on the request's own file (FileMarkup, no new version), a page on a PDF.
 */
export function markupDraftProblems(markup: MarkupDraft, target: 'picture' | 'pdf' | null): Issue[] {
  const issues: Issue[] = []
  if (target === null) issues.push({ path: 'body/markup/fileId', ...inWords('Only a picture or a PDF of this request can be marked.', 'Si può segnare solo un’immagine o un PDF di questa richiesta.') })
  if (markup.shapes.length === 0) issues.push({ path: 'body/markup/shapes', ...inWords('Draw at least one arrow or circle.', 'Disegnate almeno una freccia o un cerchio.') })
  if (markup.shapes.length > MARKUP_MAX_SHAPES) issues.push({ path: 'body/markup/shapes', ...inWords(`At most ${MARKUP_MAX_SHAPES} marks.`, `Al massimo ${MARKUP_MAX_SHAPES} segni.`) })
  const bad = markup.shapes.findIndex((shape) => !isMarkupShape(shape))
  if (bad >= 0) issues.push({ path: `body/markup/shapes/${bad}`, ...inWords('A mark is an arrow (from, to) or a circle (center, radius), in 0..1 of the picture.', 'Un segno è una freccia o un cerchio dentro l’immagine.') })
  if (JSON.stringify(markup.shapes).length > MARKUP_MAX_BYTES) issues.push({ path: 'body/markup/shapes', ...inWords('The marks are too large to keep.', 'I segni sono troppi per salvarli.') })
  if (clean(markup.note).length > MARKUP_NOTE_MAX) issues.push({ path: 'body/markup/note', ...inWords(`A note of at most ${MARKUP_NOTE_MAX} characters.`, `Una nota con al massimo ${MARKUP_NOTE_MAX} caratteri.`) })
  if (target === 'pdf' && (markup.page === null || !Number.isInteger(markup.page) || markup.page < 1)) issues.push({ path: 'body/markup/page', ...inWords('A PDF is marked on one page: its number.', 'Un PDF si segna su una pagina sola: serve il suo numero.') })
  if (target === 'picture' && markup.page !== null) issues.push({ path: 'body/markup/page', ...inWords('A picture has no pages.', 'Un’immagine non ha pagine.') })
  return issues
}

export const markupShapesOf = (markup: MarkupDraft): MarkupShape[] => markup.shapes as MarkupShape[]

export function answerProblems(draft: AnswerDraft): Issue[] {
  const rule = KIND_RULES[draft.kind]
  const issues: Issue[] = []
  if (draft.decision === 'APPROVED_WITH_CHANGES' && !rule.withChanges) issues.push({ path: 'body/decision', ...inWords(`A ${rule.name.en.toLowerCase()} is approved as it stands or refused.`, 'Qui si approva così com’è, oppure si rifiuta.') })
  const words = clean(draft.answer)
  if (draft.decision !== 'APPROVED' && words === '') issues.push({ path: 'body/answer', ...inWords(draft.decision === 'REFUSED' ? 'Say why you refuse.' : 'Say what you want changed.', draft.decision === 'REFUSED' ? 'Scrivete perché rifiutate.' : 'Scrivete che cosa volete cambiare.') })
  if (words.length > APPROVAL_LIMITS.answer) issues.push({ path: 'body/answer', ...inWords(`At most ${APPROVAL_LIMITS.answer} characters.`, `Al massimo ${APPROVAL_LIMITS.answer} caratteri.`) })
  const name = clean(draft.typedName)
  if (name.length < APPROVAL_LIMITS.typedNameMin) issues.push({ path: 'body/typedName', ...inWords('Type your full name to sign the answer.', 'Scrivete il vostro nome e cognome per firmare la risposta.') })
  else if (name.length > APPROVAL_LIMITS.typedName) issues.push({ path: 'body/typedName', ...inWords(`At most ${APPROVAL_LIMITS.typedName} characters.`, `Al massimo ${APPROVAL_LIMITS.typedName} caratteri.`) })
  return issues
}

export const answerWords = (draft: { readonly answer?: string | null | undefined }): string | null => (clean(draft.answer) === '' ? null : clean(draft.answer))
export const typedNameOf = (draft: { readonly typedName?: string | null | undefined }): string => clean(draft.typedName)

export interface RequestFacts {
  readonly status: ApprovalStatus
  readonly dueAt: Date
  readonly answeredAt: Date | null
  readonly withdrawnAt: Date | null
}

/**
 * Why a request takes no answer now (null: it does), in the partner's words. owr-ov-a7 (BLOCKS A50): the due day is a reminder —
 * an OPEN request takes its answer after it too (marked late: answeredLate); only a request expired before (EXPIRED, which never
 * changes again) is closed.
 */
export function answerHeld(request: RequestFacts, locale: ApprovalLocale = 'en'): string | null {
  const it = locale === 'it'
  if (isAnswered(request.status)) return it ? 'Questa richiesta ha già una risposta.' : 'This request is answered already.'
  if (request.status === 'WITHDRAWN') return it ? 'Questa richiesta è stata ritirata: non serve più una risposta.' : 'This request was withdrawn: no answer is needed any more.'
  if (request.status === 'EXPIRED') {
    return it ? 'Il tempo per rispondere è scaduto: chiedete una nuova richiesta al mittente.' : 'The time to answer has passed: ask the sender for a new request.'
  }
  return null
}

/**
 * Why a question about a design takes no answer while it is open: what it shows is not what the order shows any more. A yes to it would be for nothing;
 * the office asks again, with the new one.
 */
export const DESIGN_CHANGED_WORDS: Readonly<Record<ApprovalLocale, string>> = Object.freeze({
  it: 'Questa grafica è cambiata nel frattempo. Arriva una nuova domanda.',
  en: 'This design was changed since. A new question comes.',
})

/** owr-ov-a7 (BLOCKS A50): an answer given after the due day (the request's evidence says so: audit `late`, the office's `late`). */
export const answeredLate = (request: Pick<RequestFacts, 'dueAt' | 'answeredAt'>): boolean => request.answeredAt !== null && request.answeredAt.getTime() > request.dueAt.getTime()

/**
 * owr-ov-a7 (BLOCKS A50): an approval link lives the APPROVAL link's longest life (links/purposes), past the due day (at most
 * KIND_RULES' 60 days ahead), so a late answer by link is taken too; the answer or a withdrawal revokes it as before.
 */
export const approvalLinkExpiresAt = (now: Date): Date => new Date(now.getTime() + PURPOSE_RULES.APPROVAL.expiryDays.max * DAY_MS)

/**
 * owr-ov-a7 (BLOCKS A47, the override kit): another request of the same kind while one waits on the record — sent with a reason
 * (partners.approvals.ask, the act's own right), the waiting one is withdrawn in the same step (its link revoked, its task
 * cancelled). New drafts of a design arrive often.
 */
export const REPLACES_WAITING = 'REPLACES_WAITING'
export function replacesWaitingCheck(kind: ApprovalKind, waiting: number): CheckResult {
  const name = KIND_RULES[kind].name.en.toLowerCase()
  const nameIt = KIND_RULES[kind].name.it.toLowerCase()
  return {
    code: REPLACES_WAITING,
    ...inBoth(
      waiting === 1 ? `An open ${name} request waits on this record already: sending this one withdraws it.` : `${waiting} open ${name} requests wait on this record already: sending this one withdraws them.`,
      waiting === 1 ? `Qui aspetta già una richiesta aperta (${nameIt}): se mandi questa, quella si ritira.` : `Qui aspettano già ${waiting} richieste aperte (${nameIt}): se mandi questa, quelle si ritirano.`,
    ),
    overridable: true,
  }
}

/** A picked file whose content the factory knows from another customer's chat: a person ticks that it is right for this one (their name is kept). Never whose. */
export const SAME_FILE_KNOWN = 'SAME_FILE_KNOWN'
export const sameFileKnownCheck = (words: { readonly en: string; readonly it: string }): CheckResult => ({ code: SAME_FILE_KNOWN, words: words.en, said: words, overridable: true })

/** Why the office may not withdraw it (null: it may). */
export function withdrawProblem(status: ApprovalStatus): string | null {
  if (status === 'OPEN') return null
  return status === 'WITHDRAWN' ? said('This request was withdrawn already.', 'Questa richiesta è già stata ritirata.') : said(`This request is ${status.toLowerCase().replaceAll('_', ' ')}; only an open request is withdrawn.`, 'Si ritira solo una richiesta aperta: questa non lo è più.')
}

export const reasonProblems = (reason: string | null | undefined): Issue[] => (clean(reason).length > APPROVAL_LIMITS.reason ? [{ path: 'body/reason', ...inWords(`At most ${APPROVAL_LIMITS.reason} characters.`, `Al massimo ${APPROVAL_LIMITS.reason} caratteri.`) }] : [])


const STATE_WORDS: Readonly<Record<ApprovalStatus, Words>> = Object.freeze({
  OPEN: { it: 'In attesa di risposta', en: 'Waiting for the answer' },
  APPROVED: { it: 'Approvato', en: 'Approved' },
  APPROVED_WITH_CHANGES: { it: 'Approvato con modifiche', en: 'Approved with changes' },
  REFUSED: { it: 'Rifiutato', en: 'Refused' },
  WITHDRAWN: { it: 'Ritirato', en: 'Withdrawn' },
  EXPIRED: { it: 'Scaduto senza risposta', en: 'Expired without an answer' },
})
export const stateWords = (status: ApprovalStatus, locale: ApprovalLocale): string => STATE_WORDS[status][locale]

/** "10:42" on the company's clock. */
const timeOf = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
/** "4 Nov" / "4 nov". */
export const shortDayOf = (at: Date, locale: ApprovalLocale, timeZone: string): string =>
  new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { timeZone, day: 'numeric', month: 'short' }).format(at).replace('.', '')

/** What happens next, per kind and answer (the design's EndState: "We start cutting on 4 Nov."). */
function nextWords(kind: ApprovalKind, approved: boolean, locale: ApprovalLocale): string {
  const it = locale === 'it'
  if (!approved) return it ? 'Vi ricontattiamo per decidere insieme come procedere.' : 'We will be in touch to agree on what comes next.'
  switch (kind) {
    case 'ORDER_PRICE':
      return it ? 'Il prezzo è concordato per questo ordine.' : 'The price is agreed for this order.'
    case 'REVISED_ORDER':
      return it ? "L'ordine modificato è confermato: procediamo così." : 'The revised order is confirmed: we go ahead with it.'
    case 'PROOF':
      return it ? 'Possiamo passare al taglio.' : 'We can go ahead with cutting.'
    case 'CONCESSION':
      return it ? 'Spediamo la merce come concordato nella concessione.' : 'We ship the goods as the concession says.'
    case 'SIGNATURE':
      return it ? 'La vostra firma è registrata sul documento.' : 'Your signature is recorded on the document.'
    default:
      return it ? 'Procediamo con quanto approvato.' : 'We go ahead with what you approved.'
  }
}

/** What was answered and signed, without what happens next: what is left to say of an answer that was put back. */
export const answeredWords = (decided: string, kind: ApprovalKind, status: ApprovalStatus, locale: ApprovalLocale): string => {
  const next = ` ${nextWords(kind, status !== 'REFUSED', locale)}`
  const at = decided.lastIndexOf(next)
  return at < 0 ? decided : `${decided.slice(0, at)}${decided.slice(at + next.length)}`
}

/** The answer as the partner reads it afterwards: "Approved — signed by Anna Rossi at 10:42 on 3 Nov. We can go ahead with cutting." */
export function decidedWords(kind: ApprovalKind, status: ApprovalStatus, typedName: string | null, answeredAt: Date | null, locale: ApprovalLocale, timeZone: string): string {
  if (!isAnswered(status) || answeredAt === null) return stateWords(status, locale)
  const approved = status !== 'REFUSED'
  const signed = locale === 'it' ? `firmato da ${typedName ?? ''} alle ${timeOf(answeredAt, timeZone)} del ${shortDayOf(answeredAt, locale, timeZone)}` : `signed by ${typedName ?? ''} at ${timeOf(answeredAt, timeZone)} on ${shortDayOf(answeredAt, locale, timeZone)}`
  return `${stateWords(status, locale)} — ${signed}. ${nextWords(kind, approved, locale)}`
}

// ---- PLT-089: an office approval opened from its e-mail --------------------------------------------------------------

/**
 * The key of an office approval mailed to a person (PLT-089: "office approvals mail a link that opens the approval in the link
 * frame after a quick office sign-in"): `am1.<tenant>.<person>.<notification>.<HMAC>`. It names ONE notification of ONE
 * person and grants nothing: the page asks for the office sign-in (two-factor for a role that asks it) and only that person,
 * signed in, opens it; the decision then runs on the office's own routes behind the office's grains (margin never travels in
 * the mail). No expiry: the notification itself says whether the request still waits.
 */
const KEY = /^am1\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/
const macOf = (key: Buffer, tenantId: string, userId: string, notificationId: string): string => createHmac('sha256', key).update(`am1|${tenantId}|${userId}|${notificationId}`).digest('base64url')

export function approvalMailKey(key: Buffer, tenantId: string, userId: string, notificationId: string): string {
  return `am1.${tenantId}.${userId}.${notificationId}.${macOf(key, tenantId, userId, notificationId)}`
}

export function readApprovalMailKey(key: Buffer, value: unknown): { tenantId: string; userId: string; notificationId: string } | null {
  if (typeof value !== 'string') return null
  const match = KEY.exec(value)
  if (!match) return null
  const [, tenantId, userId, notificationId, mac] = match as unknown as [string, string, string, string, string]
  const expected = Buffer.from(macOf(key, tenantId, userId, notificationId))
  const given = Buffer.from(mac)
  return expected.length === given.length && timingSafeEqual(expected, given) ? { tenantId, userId, notificationId } : null
}

/** The web page that opens it (the link frame reads the fragment, asks for the office sign-in, then opens the approval). */
export const approvalMailUrl = (webOrigin: string, key: string): string => `${webOrigin.replace(/\/+$/, '')}/l/approve#key=${encodeURIComponent(key)}`

/** The office notification keys that ask for a decision (an approval waiting, a nudge), not a decision taken. */
export const asksForDecision = (messageKey: string): boolean => messageKey.startsWith('notifications.approval.') && !messageKey.endsWith('_decided')

// ---- B-PR-24 (production plan §3 "No silent decisions", "Full control"; 08-backend §4.6; lead pick L6; Owner answer 11-10
// Q3): which kinds the office may decide for the party or put back, and the words the party reads -----------------------------

/**
 * Decided for the party, and reversed (the database's factory_approval_request_guard holds the same):
 *
 *   decide for   an OPEN request the party has not answered, decided by an office person who did not ask it, with why (1 to
 *                1000) the party reads ("Decided by us for you: <why>"), signed with the person's typed name; the decision as
 *                the kind allows (approve with changes only where it may, words for a change or a refusal)
 *   reverse      an answered request, once, with why (1 to 1000) the party reads ("Put back by us: <why>"); the answer itself
 *                never changes — the reversal is written beside it, and each record's own effect is put back where it still
 *                can be (production-brand/override reverseVerdict)
 *   never        a concession (QHS-085: the customer's acceptance of a deviation), a revised order (the customer re-confirms
 *                its own order and its price), a signature (the law) or a design proof (the consumer's own sign-off): only
 *                the party's own word counts, so nobody puts its answer back, and nobody decides a concession or a signature
 *                for it
 *   own word     (a price for one order too: the customer's yes to an amount) owr-ov-a39a48 (BLOCKS A48; the lead's decision 2026-12-04 12:07): a revised order or a design proof the customer
 *                answered by mail or on a PDF is recorded for it — past the OWN_WORD warning, with a reason (the override kit;
 *                the database's guard asks for the same code). The mail or PDF itself is not attached yet (named, left out)
 */
export const OWN_WORD_KINDS = ['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF', 'ORDER_PRICE'] as const satisfies readonly ApprovalKind[]
/** owr-ov-a39a48 (BLOCKS A48): the own-word kinds nobody ever decides for the party — a concession (QHS-085), a signature (the law). */
export const NEVER_DECIDED_KINDS = ['CONCESSION', 'SIGNATURE'] as const satisfies readonly (typeof OWN_WORD_KINDS)[number][]
/** The override code that records the customer's own word on a revised order or a design proof (the override kit). */
export const OWN_WORD = 'OWN_WORD'

const isOwnWordKind = (kind: ApprovalKind): boolean => (OWN_WORD_KINDS as readonly string[]).includes(kind)

/** May the office decide this kind for the party (never a concession or a signature; a revised order or a proof past OWN_WORD)? */
export const mayDecideForParty = (kind: ApprovalKind): boolean => !(NEVER_DECIDED_KINDS as readonly string[]).includes(kind)
/** May the office put the party's answer of this kind back (never one of OWN_WORD_KINDS)? */
export const mayReverse = (kind: ApprovalKind): boolean => !isOwnWordKind(kind)

export const OVERRIDE_LIMITS = Object.freeze({ reason: 1000 })

const kindName = (kind: ApprovalKind): string => KIND_RULES[kind].name.en.toLowerCase()
const ownWordWords = (kind: ApprovalKind): string =>
  mayDecideForParty(kind) ? `A ${kindName(kind)} is the customer's own word: nobody puts their answer back.` : `A ${kindName(kind)} is the customer's own word: nobody decides it for them or puts their answer back.`

/**
 * owr-ov-a39a48 (BLOCKS A48): the warnings of deciding this request for its party (the override kit, ONE passChecks in the command):
 * a revised order or a design proof is the customer's own word — the office records the answer the customer gave it (by mail, on a
 * PDF), with a reason kept in the history. None for any other kind.
 */
export function decideForChecks(kind: ApprovalKind): CheckResult[] {
  if (!isOwnWordKind(kind) || !mayDecideForParty(kind)) return []
  return [{ code: OWN_WORD, words: `A ${kindName(kind)} is the customer's own word: record only the answer they gave you themselves (by mail, on a PDF), and say why.`, said: {
    en: `A ${kindName(kind)} is the customer's own word: record only the answer they gave you themselves (by mail, on a PDF), and say why.`,
    it: `${KIND_RULES[kind].name.it}: qui parla il cliente. Registra solo la risposta che ti ha dato di persona (per e-mail, su un PDF), e di’ perché.`,
  }, overridable: true }]
}

function reasonIssue(reason: string | null | undefined, path = 'body/reason'): Issue | null {
  const words = clean(reason)
  if (words === '') return { path, ...inWords('Say why, in words the customer reads.', 'Scrivi perché, con parole per il cliente.') }
  if (words.length > OVERRIDE_LIMITS.reason) return { path, ...inWords(`At most ${OVERRIDE_LIMITS.reason} characters.`, `Al massimo ${OVERRIDE_LIMITS.reason} caratteri.`) }
  return null
}

/** The decision as the office person signs it for the party (the request's own kind is read from the request). */
export interface DecideForDraft extends Omit<AnswerDraft, 'kind' | 'markup'> {
  /** Why we decide for the party (it reads it). */
  readonly reason: string | null | undefined
}

/** How the customer gave an answer that the office writes down. */
export const HEARD_HOW = ['PHONE', 'MAIL', 'IN_PERSON'] as const
export type HeardHow = (typeof HEARD_HOW)[number]
/** Who at the customer gave the answer, on which day, and how. */
export interface Heard {
  readonly from: string
  readonly on: string
  readonly how: HeardHow
}
/** What is wrong with it, where. `needed`: who asked writes the answer down alone; then it is never left out. */
export function heardProblems(heard: Heard | null | undefined, needed: boolean, today: string): Issue[] {
  if (!heard) return needed ? [{ path: 'body/heard', ...inWords('You asked for this yourself: write who at the customer answered, when and how.', 'L’hai chiesto tu: scrivi chi ha risposto dal cliente, quando e come.') }] : []
  const issues: Issue[] = []
  const from = heard.from.trim()
  if (from.length < APPROVAL_LIMITS.typedNameMin || from.length > APPROVAL_LIMITS.typedName) issues.push({ path: 'body/heard/from', ...inWords('Write the name of who answered.', 'Scrivi il nome di chi ha risposto.') })
  if (heard.on > today) issues.push({ path: 'body/heard/on', ...inWords('This day has not come yet.', 'Questo giorno non è ancora arrivato.') })
  return issues
}

/** The problems of deciding a request for its party (the request as read, the office person deciding), in words. */
export function decideForPartyProblems(request: { readonly kind: ApprovalKind; readonly status: ApprovalStatus; readonly askedById: string | null }, draft: DecideForDraft, deciderId: string, alone = false): Issue[] {
  // B-PR-30a: the request's own refusal first (its code: decideForRefusal), then the words of the decision.
  const refused = decideForRefusal(request, deciderId, alone)
  if (refused) return [{ path: 'body', message: refused.message }]
  const issues = answerProblems({ kind: request.kind, decision: draft.decision, answer: draft.answer, typedName: draft.typedName })
  const reason = reasonIssue(draft.reason)
  if (reason) issues.push(reason)
  return issues
}

/** The problems of putting a party's answer back (the request as read), in words. */
export function reverseProblems(request: { readonly kind: ApprovalKind; readonly status: ApprovalStatus; readonly reversedAt: Date | null }, reason: string | null | undefined): Issue[] {
  // B-PR-30b: the request's own refusal first (its code: reverseRefusal), then the reason.
  const refused = reverseRefusal(request)
  if (refused) return [{ path: 'body', message: refused.message }]
  const issue = reasonIssue(reason)
  return issue ? [issue] : []
}

/** Why a customer's yes to a design is taken back, ready to press in the office: known sentences, so the customer reads each in their own language. */
export const TAKE_BACK_REASONS: Readonly<Record<'wrong' | 'change' | 'phone', Readonly<Record<ApprovalLocale, string>>>> = Object.freeze({
  wrong: { it: 'Non era il disegno giusto.', en: 'It was not the right drawing.' },
  change: { it: 'Ci avete chiesto una modifica.', en: 'You asked us for a change.' },
  phone: { it: 'Ce lo avete detto al telefono.', en: 'You told us on the phone.' },
})

/**
 * What a person of the office typed for the party, as the party reads it: word for word, in quotation marks after our own sentence, because it may be in another
 * language than ours. One of the ready sentences stands in the language of the reader.
 */
export function inQuotes(typed: string, locale: ApprovalLocale): string {
  const words = clean(typed)
  const said = Object.values(TAKE_BACK_REASONS).find((ready) => ready.it === words || ready.en === words)?.[locale] ?? words
  return inQuoteMarks(said, locale)
}

const DECIDED_FOR: Readonly<Record<ApprovalLocale, string>> = Object.freeze({ it: 'Deciso da noi per voi', en: 'Decided by us for you' })
const PUT_BACK: Readonly<Record<ApprovalLocale, string>> = Object.freeze({ it: 'Revocato da noi', en: 'Put back by us' })

/** "Decided by us for you: “The colour matches the approved lab dip.”" — what the party reads (never who of us). */
export const decidedForPartyWords = (reason: string, locale: ApprovalLocale): string => `${DECIDED_FOR[locale]}: ${inQuotes(reason, locale)}`

/** "Put back by us: “…”" — what the party reads of a reversal (never who of us). */
export const reversedWords = (reason: string, locale: ApprovalLocale): string => `${PUT_BACK[locale]}: ${inQuotes(reason, locale)}`

/** The same with what it did, each on a line of its own: our words first, what was typed last. */
export const reversalLines = (reason: string | null, effect: string, locale: ApprovalLocale): string[] => [`${PUT_BACK[locale]}. ${effect}`, reason === null ? WORDS_AT_QUESTION[locale] : inQuotes(reason, locale)]

/** In a chat, in place of what was typed at a question that can hold an amount: a chat is read by people who read no prices, the question by who does. */
export const WORDS_AT_QUESTION: Readonly<Record<ApprovalLocale, string>> = Object.freeze({ it: 'Le parole sono nella domanda.', en: 'The words are at the question.' })
/** Said to a person of the customer who reads no prices, in place of such a question. */
export const MONEY_QUESTION_WORDS: Readonly<Record<ApprovalLocale, string>> = Object.freeze({ it: 'Questa domanda parla di soldi: la legge chi da voi vede i prezzi.', en: 'This question speaks of money: a colleague of yours who sees prices can read it.' })
/** The same for what we did with it, without why. */
export const decidedForPartyOnly = (locale: ApprovalLocale): string => `${DECIDED_FOR[locale]}.`
export const reversedOnly = (locale: ApprovalLocale): string => `${PUT_BACK[locale]}.`

const NAMES_SHOWN = 5
/** Why a person who reads no prices does not answer such a question in the customer's name, and who does. */
export function moneyAnswerWords(names: readonly string[]): { readonly it: string; readonly en: string } {
  const some = names.slice(0, NAMES_SHOWN).join(', ')
  const more = names.length - NAMES_SHOWN
  return names.length === 0
    ? { it: 'Questa domanda parla di soldi. Risponde chi legge i prezzi e può decidere per un cliente: oggi nessun altro. Un amministratore dà il diritto (Sistema › Ruoli e permessi).', en: 'This question speaks of money. Who reads prices and may decide for a customer answers it: nobody else does today. An administrator gives the right (Admin › Roles).' }
    : { it: `Questa domanda parla di soldi. Risponde chi legge i prezzi: ${some}${more > 0 ? ` e altri ${more}` : ''}.`, en: `This question speaks of money. Who reads prices answers it: ${some}${more > 0 ? ` and ${more} more` : ''}.` }
}

/** To the office, when goods were made with a design whose yes was taken back: what happened (the bell says this line), what was made, and what to do; and when the yes counts again. */
export function madeWithTakenBackWords(kind: 'TAKEN_BACK' | 'COUNTS_AGAIN', made: { readonly printedAt: string | null; readonly papers: readonly string[]; readonly cut: readonly { readonly name: string; readonly on: string }[] }, locale: ApprovalLocale): string[] {
  const it = locale === 'it'
  if (kind === 'COUNTS_AGAIN') return [it ? 'Il sì del cliente alla grafica vale di nuovo.' : 'The customer’s yes to the design counts again.', it ? 'Il lavoro può andare avanti.' : 'The work can go on.']
  return [
    it ? 'Il sì del cliente alla grafica è stato revocato, e con questa grafica si lavora già.' : 'The customer’s yes to the design was taken back, and goods were made with it.',
    ...(made.printedAt === null ? [] : [`${it ? 'Stampato' : 'Printed'}: ${made.papers.join(', ')}.`]),
    ...(made.cut.length === 0 ? [] : [`${it ? 'Tagliato' : 'Cut'}: ${made.cut.map((product) => `${product.name} (${dayWords(product.on, locale)})`).join(', ')}.`]),
    it ? 'Fermatevi prima del prossimo taglio: la grafica si chiede di nuovo al cliente.' : 'Stop before the next cut: the customer is asked about the design again.',
  ]
}

/** What the party reads when an answer of theirs that we had put back counts again. */
export const COUNTS_AGAIN_WORDS: Readonly<Record<ApprovalLocale, string>> = Object.freeze({ it: 'La vostra risposta vale di nuovo.', en: 'Your answer counts again.' })

// ---- B-PR-30a / B-PR-30b (production plan §3 "Decide for a brand, undo"; 08-backend §4.6): each refusal with its code, and the
// customer's own words of a decision we took for it -----------------------------------------------------------------------------

/**
 * Why the office may not decide this request for its party, or put its answer back, with a code the screens key on (the API
 * answers 409 `refusal/<CODE>`, 403 for OWN_ASK): the same words as decideForPartyProblems / reverseProblems.
 *
 *   OWN_WORD      a concession or a signature (decided for the party), or any of the four own-word kinds (put back): only the
 *                 party's own word counts. owr-ov-a39a48 (BLOCKS A48): deciding a revised order or a proof for the party is no
 *                 refusal: it is the overridable warning of decideForChecks (409 `override/OWN_WORD`)
 *   NOT_OPEN      withdrawn or expired: nothing to decide
 *   ANSWERED      answered already: put the answer back instead
 *   OWN_ASK       the office person asked for it: someone else decides it for the customer (Owner answer 11-10 Q3)
 *   NOT_ANSWERED  nothing answered yet: nothing to put back
 *   REVERSED      put back already (once)
 *   MONEY         its words can hold an amount and this person reads none: who reads prices answers it (moneyAnswerWords)
 */
export const OVERRIDE_REFUSALS = ['OWN_WORD', 'NOT_OPEN', 'ANSWERED', 'OWN_ASK', 'NOT_ANSWERED', 'REVERSED', 'MONEY'] as const
export type OverrideRefusalCode = (typeof OVERRIDE_REFUSALS)[number]

export interface OverrideRefusal {
  readonly code: OverrideRefusalCode
  readonly message: string
}

/** Why this office person may not decide the request for its party now (null: they may). */
/** `alone`: who asked writes the answer down themselves, because nobody else in the company could (approvals/alone, door CUSTOMERS_YES); then with who gave it, when and how. */
export function decideForRefusal(request: { readonly kind: ApprovalKind; readonly status: ApprovalStatus; readonly askedById: string | null }, deciderId: string, alone = false): OverrideRefusal | null {
  if (!mayDecideForParty(request.kind)) return { code: 'OWN_WORD', message: ownWordWords(request.kind) }
  if (request.status !== 'OPEN') {
    return isAnswered(request.status)
      ? { code: 'ANSWERED', ...inWords('This request is answered already: put the answer back instead.', 'Questa richiesta ha già una risposta: rimettila indietro.') }
      : { code: 'NOT_OPEN', ...inWords(`This request is ${request.status.toLowerCase()}: only an open request is decided.`, 'Questa richiesta non è più aperta: si decide solo una richiesta aperta.') }
  }
  if (request.askedById !== null && request.askedById === deciderId && !alone) return { code: 'OWN_ASK', ...inWords('You asked for this approval: someone else decides it for the customer.', 'L’hai chiesta tu: per il cliente decide un’altra persona.') }
  return null
}

/** Why the party's answer may not be put back now (null: it may, as far as the request goes; the record says the rest). */
export function reverseRefusal(request: { readonly kind: ApprovalKind; readonly status: ApprovalStatus; readonly reversedAt: Date | null }): OverrideRefusal | null {
  if (!mayReverse(request.kind)) return { code: 'OWN_WORD', message: ownWordWords(request.kind) }
  if (request.reversedAt !== null) return { code: 'REVERSED', ...inWords('This answer was put back already.', 'Questa risposta è già tornata indietro.') }
  if (!isAnswered(request.status)) return { code: 'NOT_ANSWERED', ...inWords('This request has no answer to put back.', 'Questa richiesta non ha una risposta da rimettere indietro.') }
  return null
}

/**
 * The answer as the party reads it when we decided it for them: "Approved — Decided by us for you. We go ahead with what
 * you approved. “<why>”" — never who of us (no typed name, no time of a person).
 */
export function decidedForPartyPageWords(kind: ApprovalKind, status: ApprovalStatus, /** Null: not for this reader. */ reason: string | null, locale: ApprovalLocale): string {
  if (!isAnswered(status)) return stateWords(status, locale)
  return `${stateWords(status, locale)} — ${DECIDED_FOR[locale]}. ${nextWords(kind, status !== 'REFUSED', locale)}${reason === null ? '' : ` ${inQuotes(reason, locale)}`}`
}

/** The decided words with a reversal after them: "… Put back by us: “<why>”" (the answer itself is kept, as the party gave it; `answeredWords`: without "We go ahead"). */
export const withReversalWords = (decided: string, reason: string | null, locale: ApprovalLocale, /** What it did, where the page says it. */ effect: string | null = null): string =>
  reason === null ? decided : `${decided} ${effect === null ? reversedWords(reason, locale) : reversalLines(reason, effect, locale).join(' ')}`


/**
 * The facts of a request's page that say an amount (a priced change's parts, its fee, its extra deposit), under the price grain — and
 * only when there are some. A request whose record says no amount (a concession, a design proof, a sample, a changed order that costs
 * nothing more) carries no price key at all, for a link or a portal person alike. The APPROVAL link's price grain (links/purposes.ts) is
 * for the party's own changed order: the yes to a new total reads that total.
 */
export function priceFactsPart<T>(facts: readonly T[]): { readonly priceFacts?: Money<'price', T[]> } {
  return facts.length > 0 ? { priceFacts: asMoney('price', [...facts]) } : {}
}
