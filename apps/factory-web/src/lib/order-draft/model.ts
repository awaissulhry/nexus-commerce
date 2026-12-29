import { formatNumber } from '../i18n/format'
import type { Locale } from '../i18n/locales'
import { addressLine } from '../address-line'
import { isApiError, issuePath } from '../api/errors'
import { LIMITS, STILL_OPEN_KINDS, type CustomLine, type CustomLineKind, type DraftChoice, type DraftFile, type DraftLine, type DraftPerson, type DraftRecord, type DraftRequest, type HeaderBody, type MeasureBy, type NoticeCode, type OwnNumber, type PersonFields, type Problem, type SavedBy, type ShipTo, type SizeAsk, type Sizing, type StillOpen, type StillOpenKind } from './schema'
import { DRAFT_FILES_MAX } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { isBlankPerson, PEOPLE_LIMITS, personPlaceWords } from '@nexus/factory-domain/sales/portal-ordering/people'
import { holdsSend } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { pageDayOf } from '../i18n/clock'

/**
 * The ONE draft order, pure (THE SIMPLE ORDER START, od-w1.1 — moved out of the portal's New order, `portal/customer/neworder/model.ts`,
 * B-W2b-194 and the customer page's F-CP-150…154): the header's autosave (only what changed, checked by the API's limits), the
 * delivery addresses it offers, a line's size grid and what its save sends, every problem and notice in the page's words from codes
 * and figures, the files, the lines of every kind and their people. No door's words, no fetch: each host gives its commands
 * (`api-port.ts`) and its words (`words.ts`, the part's own catalogue `order-draft`). The containers read and write; the views draw.
 */

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

export const pieces = (n: number, locale: Locale): string => formatNumber(n, locale, { maximumFractionDigits: 0 })

/** Today at the company of the page (YYYY-MM-DD). */
export const todayIn = (now: Date = new Date()): string => pageDayOf(now)

// ── the header ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface HeaderDraft {
  /** od- R2: the mail's subject (the draft's title). */
  subject: string
  customerRef: string
  shipToAddressId: string
  requestedDate: string
  note: string
}
export type HeaderField = keyof HeaderDraft
/** Every field of the header, in the page's order (od- R2: the subject first). */
export const HEADER_FIELDS: HeaderField[] = ['subject', 'note', 'customerRef', 'shipToAddressId', 'requestedDate']
/** od-fx12: the mail saves itself after this pause in typing (as its hint says: "the draft saves as you type"), and on leaving a box. */
export const TYPING_PAUSE_MS = 1200

/** The subject's limit (addendum R2: 1–200, trimmed). */
export const SUBJECT_MAX = 200
/** The customer's message: its limit. */
export const NOTE_MAX = 4000

export const headerDraftOf = (request: (Pick<DraftRequest, 'customerRef' | 'shipToAddressId' | 'requestedDate' | 'note'> & Partial<Pick<DraftRequest, 'subject'>>) | null): HeaderDraft => ({
  subject: request?.subject ?? '',
  customerRef: request?.customerRef ?? '',
  shipToAddressId: request?.shipToAddressId ?? '',
  requestedDate: request?.requestedDate ?? '',
  note: request?.note ?? '',
})

/**
 * owb-po-f4b (S1's golden stop cp-portal-draft: the Subject typed at speed landed as "aeu:18ihlowpiigtear") — the header the page shows
 * when a draft arrives. OPENED (read on arrival, the newest draft taking an Add from the catalogue or an order, read again): what the
 * draft holds. MADE by the person's own first input: what they typed — its first save answers with the words of that moment (the
 * subject so far) while they type on, and taking the answer threw their newer keys away.
 * owr-s1-r5-fix (END RUN 94937576a8, cp-portal-draft): Ship to is not typed at the start: a MADE draft shows the delivery address the
 * server chose for it (the brand's default) when none was picked, as an OPENED one does. Kept blank, the header differed from the draft
 * from its first moment: the next save wrote "no address" over it unasked, and a re-read said "This draft changed elsewhere".
 */
export function headerOnDraft(typed: HeaderDraft, request: Parameters<typeof headerDraftOf>[0], how: 'opened' | 'made'): HeaderDraft {
  if (how === 'opened') return headerDraftOf(request)
  return typed.shipToAddressId === '' ? { ...typed, shipToAddressId: headerDraftOf(request).shipToAddressId } : typed
}

/**
 * What was chosen before the first word and waited for the draft (a day, a reference, an address): saved when the draft is MADE. A draft that was
 * there already is OPENED: it keeps what it holds, and nothing of the empty page is written over it (it can be a colleague's).
 */
export const waitedForDraft = (typed: HeaderDraft, request: Parameters<typeof headerDraftOf>[0], how: 'opened' | 'made'): HeaderBody =>
  how === 'opened' ? {} : headerChanges(headerDraftOf(request), headerOnDraft(typed, request, how))

const blank = (value: string): string | null => (value.trim() === '' ? null : value.trim())

/** The fields typed differently from what the draft holds (what the autosave sends; blank = null). */
export function headerChanges(saved: HeaderDraft, draft: HeaderDraft, only?: HeaderField): HeaderBody {
  const out: HeaderBody = {}
  const fields: HeaderField[] = only ? [only] : HEADER_FIELDS
  for (const field of fields) {
    if ((blank(saved[field]) ?? '') === (blank(draft[field]) ?? '')) continue
    out[field] = blank(draft[field])
  }
  return out
}

export const headerDirty = (saved: HeaderDraft, draft: HeaderDraft): boolean => Object.keys(headerChanges(saved, draft)).length > 0

/** A field's problem (a key) by the API's limits, or null. */
export function headerProblem(field: HeaderField, draft: HeaderDraft, today: string): string | null {
  if (field === 'customerRef' && draft.customerRef.trim().length > LIMITS.customerRef) return 'head.problem.refLong'
  if (field === 'note' && draft.note.trim().length > LIMITS.note) return 'head.problem.noteLong'
  if (field === 'requestedDate' && draft.requestedDate !== '' && draft.requestedDate < today) return 'head.problem.datePast'
  return null
}

// ── delivery addresses ──────────────────────────────────────────────────────────────────────────────────────────────────
export type ShipToState = 'OK' | 'WAITING' | 'ARCHIVED'
export interface ShipToOption {
  id: string
  name: string | null
  line: string
  isDefault: boolean
  state: ShipToState
}

/**
 * The delivery addresses the order offers: every active one of ours or one we checked (the default first). A waiting one
 * (a customer's, not checked yet) only when it is the draft's own — the one just added here (design "waits for our
 * approval — you can still send"; F13b: accepting the request approves it). The draft's own archived one stays shown so
 * its problem reads.
 */
export function shipToOptions(addresses: readonly ShipTo[], chosen: string | null): ShipToOption[] {
  const out: ShipToOption[] = []
  for (const row of addresses) {
    const refused = row.approval?.status === 'REFUSED'
    const waiting = row.approval?.status === 'WAITING'
    const state: ShipToState = row.status !== 'ACTIVE' || refused ? 'ARCHIVED' : waiting ? 'WAITING' : 'OK'
    if (state !== 'OK' && row.id !== chosen) continue
    out.push({ id: row.id, name: row.name, line: addressLine(row), isDefault: row.isDefault && state === 'OK', state })
  }
  return out.sort((a, b) => (a.isDefault !== b.isDefault ? (a.isDefault ? -1 : 1) : 0))
}

// ── a line's size grid ──────────────────────────────────────────────────────────────────────────────────────────────────
export type Cells = Readonly<Record<string, number>>

/** The quantities a line holds, by size. */
export const cellsOf = (line: Pick<DraftLine, 'sizes'>): Record<string, number> => Object.fromEntries(line.sizes.map((row) => [row.size, row.quantity]))

/** The grid's columns: the sizes offered today, then any size the line asks that is no longer offered. */
export const columnsOf = (line: Pick<DraftLine, 'sizes' | 'offered'>): string[] => [...line.offered, ...line.sizes.map((row) => row.size).filter((size) => !line.offered.includes(size))]

/** What a line's save sends: every size with pieces, in the grid's order. */
export function sizesBody(columns: readonly string[], cells: Cells): SizeAsk[] {
  const order = [...columns, ...Object.keys(cells).filter((size) => !columns.includes(size))]
  return order.flatMap((size) => {
    const quantity = Math.trunc(cells[size] ?? 0)
    return quantity > 0 ? [{ size, quantity: Math.min(quantity, LIMITS.quantity) }] : []
  })
}

export const piecesOfCells = (cells: Cells): number => Object.values(cells).reduce((sum, value) => sum + (value > 0 ? Math.trunc(value) : 0), 0)

/** The typed grid differs from what the line holds. */
export function lineChanged(line: Pick<DraftLine, 'sizes' | 'offered'>, cells: Cells): boolean {
  const saved = sizesBody(columnsOf(line), cellsOf(line))
  const typed = sizesBody(columnsOf(line), cells)
  return saved.length !== typed.length || saved.some((row, index) => row.size !== typed[index]!.size || row.quantity !== typed[index]!.quantity)
}

/** Why a typed line cannot be saved (a key), or null. */
export const lineHeld = (cells: Cells): string | null => (piecesOfCells(cells) === 0 ? 'lines.held.empty' : null)

// ── words from codes ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface WordsKit {
  t: Translate
  price: (value: string | null | undefined) => string | null
  /** F-CP-154: the page's language (a garment type's words); absent: its code. */
  locale?: Locale
}

/** A problem that holds the send, in the page's words (F-CP-154: a described or made-to-measure line's too — `custom`). */
export function problemWords(problem: Problem, lines: readonly DraftLine[], kit: WordsKit, custom: readonly CustomLine[] = []): string {
  const { t } = kit
  const line = problem.lineId ? lines.find((entry) => entry.id === problem.lineId) : undefined
  const own = problem.lineId ? custom.find((entry) => entry.id === problem.lineId) : undefined // F-CP-154
  const style = line?.style.code ?? own?.style?.code ?? t('problem.thisStyle')
  switch (problem.code) {
    case 'NO_LINES':
      return t('problem.NO_LINES')
    case 'TOO_MANY_LINES':
      return t('problem.TOO_MANY_LINES', { max: LIMITS.lines })
    case 'DATE_PAST':
      return t('problem.DATE_PAST')
    case 'SHIP_TO_ARCHIVED':
      return t('problem.SHIP_TO_ARCHIVED')
    case 'STYLE_NOT_SOLD':
      return t('problem.STYLE_NOT_SOLD', { style })
    case 'COLOUR_DISCONTINUED':
      return t('problem.COLOUR_DISCONTINUED', { colour: line?.colourway?.name ?? own?.colourway?.name ?? '' })
    case 'SIZE_NOT_OFFERED':
      return t('problem.SIZE_NOT_OFFERED', { size: problem.size ?? '', style })
    case 'NO_SIZES':
      return t('problem.NO_SIZES')
    case 'PRICE_CHANGED': {
      const now = kit.price(line?.priceNow)
      const was = kit.price(line?.unitPriceShown)
      return now && was ? t('problem.PRICE_CHANGED', { now, was }) : now ? t('problem.PRICE_NEW', { now }) : t('problem.PRICE_ANY')
    }
    // F-CP-154 (B-CP-075): a described or made-to-measure line's own problems, from codes and figures.
    case 'NO_TOTAL':
      return t('draftPage.problem.NO_TOTAL')
    case 'SIZES_NOT_TOTAL': {
      const sum = own ? own.sizes.reduce((total, row) => total + row.quantity, 0) : null
      return own && own.quantity !== null && sum !== null ? t('draftPage.problem.SIZES_NOT_TOTAL', { sum, total: own.quantity }) : t('draftPage.problem.SIZES_NOT_TOTAL_ANY')
    }
    case 'NO_PEOPLE':
      return t('draftPage.problem.NO_PEOPLE')
    case 'MTM_CLOSED':
      return t('draftPage.mtmOff')
    case 'GARMENT_TYPE_GONE': {
      const type = own?.garmentType ? (kit.locale ? own.garmentType.words[kit.locale] : own.garmentType.code) : null
      return type ? t('draftPage.problem.GARMENT_TYPE_GONE', { type }) : t('draftPage.problem.GARMENT_TYPE_GONE_ANY')
    }
  }
}

/**
 * Where "Show me" goes for a problem: the line's card, or the order details. F-CP-154: a person's problem goes to their row of the
 * roster, a line with no one named to its roster.
 */
export const problemPlace = (problem: Problem): string =>
  problem.personId ? `person-${problem.personId}` : problem.code === 'NO_PEOPLE' && problem.lineId ? `people-${problem.lineId}` : problem.lineId ? `line-${problem.lineId}` : problem.code === 'NO_LINES' || problem.code === 'TOO_MANY_LINES' ? 'lines' : 'order-head'

export interface NoticeFacts {
  style?: string | null
  colour?: string | null
  priceNow?: string | null
  priceThen?: string | null
  /** Sizes left out (a past order's line: ordered then, not offered now). */
  dropped?: readonly string[] | null
}

/** A reorder's difference in the page's words. */
export function noticeWords(code: NoticeCode, facts: NoticeFacts, kit: WordsKit): string {
  const { t } = kit
  switch (code) {
    case 'PRICE_CHANGED': {
      const now = kit.price(facts.priceNow)
      const was = kit.price(facts.priceThen)
      return now && was ? t('notice.PRICE_CHANGED', { now, was }) : t('notice.PRICE_ANY')
    }
    case 'REVISION_CHANGED':
      return t('notice.REVISION_CHANGED')
    case 'SIZES_DROPPED':
      return facts.dropped && facts.dropped.length > 0 ? t('notice.SIZES_DROPPED', { sizes: facts.dropped.join(', ') }) : t('notice.SIZES_DROPPED_SOME')
    case 'COLOUR_DISCONTINUED':
      return t('notice.COLOUR_DISCONTINUED', { colour: facts.colour ?? '' })
    case 'STYLE_NOT_SOLD':
      return t('notice.STYLE_NOT_SOLD', { style: facts.style ?? '' })
    case 'MADE_TO_MEASURE':
      return t('notice.MADE_TO_MEASURE')
    case 'NO_SIZES_LEFT':
      return t('notice.NO_SIZES_LEFT')
    case 'NO_SIZES_RECORDED':
      return t('notice.NO_SIZES_RECORDED')
  }
}

export const noticeTone = (code: NoticeCode): 'info' | 'warning' | 'danger' => (code === 'PRICE_CHANGED' || code === 'REVISION_CHANGED' ? 'info' : code === 'STYLE_NOT_SOLD' || code === 'MADE_TO_MEASURE' || code === 'NO_SIZES_LEFT' || code === 'NO_SIZES_RECORDED' ? 'danger' : 'warning')

// ── the send ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface WriteFacts {
  /** An office person previewing the portal: nothing is written. */
  preview: boolean
  offline: boolean
  busy: boolean
}

/** Why nothing can be written now (a key), or null. */
export function writeHeld(facts: WriteFacts): string | null {
  if (facts.preview) return 'held.preview'
  if (facts.offline) return 'held.offline'
  if (facts.busy) return 'held.busy'
  return null
}

// ---- F-CP-150 (customer page plan C5, D9–D11; 12 §2): the ONE draft — rows keep their `seq` (a row never jumps under the cursor).

/** The lines in their order (by `seq`, never by when they were read: a row never jumps under the cursor). */
export const linesInOrder = <Line extends Pick<DraftLine, 'seq'>>(lines: readonly Line[]): Line[] => [...lines].sort((a, b) => a.seq - b.seq)

/**
 * The draft's name (od- R2): its subject; else its first row's product (by seq) — the style's code and name, or the customer's own
 * words (the first line, cut), or its garment type —; else "Draft order {date}" (the day it was started).
 */
export function draftTitleOf(request: Pick<DraftRequest, 'lines'> & Partial<Pick<DraftRequest, 'customLines' | 'subject' | 'createdAt' | 'status'>>, t: Translate, locale?: Locale, day?: (iso: string) => string, /** The customer's door: a product by its name, without the code. */ byName = false): string {
  const subject = request.subject?.trim()
  if (subject) return subject
  const first = entriesInOrder(request)[0]
  const named = first ? (first.kind === 'CATALOGUE' ? (byName ? first.line.style.name : `${first.line.style.code} ${first.line.style.name}`) : customNameOf(first.line, locale, byName)) : null
  if (named) return named
  // Once sent it is no draft any more.
  return t(request.status && request.status !== 'DRAFT' ? 'head.untitledSent' : 'head.untitled', { date: day && request.createdAt ? day(request.createdAt) : '' }).trim()
}

export type DraftBannerKind = 'offline' | 'stale' | 'refused' | 'notice' | 'problems'

/** The page's ONE banner, by weight: offline, changed elsewhere, a refusal, a done line (with Undo), the problems that hold Send. */
export function draftBannerOf(input: { offline: boolean; stale: boolean; refused: boolean; notice: boolean; problems: number }): DraftBannerKind | null {
  if (input.offline) return 'offline'
  if (input.stale) return 'stale'
  if (input.refused) return 'refused'
  if (input.notice) return 'notice'
  return input.problems > 0 ? 'problems' : null
}

// ---- F-CP-151 (customer page plan C5; 12 §2 parts 2–4; D14): the draft's files cards ------------------------------------------
// Logos (filed as artwork; vector prints best, a picture is never refused for it), references (pictures or PDFs), measurement
// sheets (body data). On live the virus scanner does not run yet (O7 not approved): the cards say to e-mail the files, naming the
// draft; lines, sizes and notes still work. At most DRAFT_FILES_MAX files on a draft (its own and its lines' together).

export { DRAFT_FILES_MAX }

const NO_FILES = Object.freeze({ logos: [] as DraftFile[], references: [] as DraftFile[], sheets: [] as DraftFile[] })

/** The draft's files by part (an answer from before B-CP-072: none). */
export const draftFilesOf = (request: Pick<DraftRequest, 'files'>): { logos: readonly DraftFile[]; references: readonly DraftFile[]; sheets: readonly DraftFile[] } => request.files ?? NO_FILES

/** How many files the draft holds (the cap counts them all). */
export const draftFileCount = (request: Pick<DraftRequest, 'files'>): number => {
  const files = draftFilesOf(request)
  return files.logos.length + files.references.length + files.sheets.length
}

/** Files go up here now: only when the API says so (an answer without it: closed — the e-mail way). */
export const uploadsOpenOf = (request: Pick<DraftRequest, 'uploads'>): boolean => request.uploads?.open ?? false

/** Why a file cannot be added now (a key), or null: a preview or offline first, then the draft's cap. */
export function filesAddHeld(request: Pick<DraftRequest, 'files'>, facts: WriteFacts): string | null {
  return writeHeld(facts) ?? (draftFileCount(request) >= DRAFT_FILES_MAX ? 'draftPage.files.full' : null)
}

const VECTOR = /\.(ai|eps|ps|pdf)$/i
const VECTOR_TYPES = ['application/pdf', 'application/postscript', 'application/illustrator', 'application/vnd.adobe.illustrator']

/** What a file is, in a word: a vector file (prints best), a picture, or a document. */
export function fileKindOf(file: Pick<DraftFile, 'originalName' | 'contentType' | 'kind'>): 'vector' | 'picture' | 'document' {
  if (VECTOR.test(file.originalName ?? '') || VECTOR_TYPES.includes(file.contentType)) return 'vector'
  return file.kind === 'PHOTO' || file.contentType.startsWith('image/') ? 'picture' : 'document'
}

/** A file still held for the virus scan (where one runs) says so; an available one says nothing. */
export const fileHeldKey = (file: Pick<DraftFile, 'status'>): string | null => (file.status === 'AVAILABLE' ? null : 'draftPage.files.scanning')

/** How the draft is named for a file that comes another way ("naming «BA-PO-4521»"): their PO, else its title; '' while nothing names it yet. */
export const draftMailName = (request: Pick<DraftRequest, 'customerRef' | 'lines'> & Partial<Pick<DraftRequest, 'customLines' | 'subject'>>, t: Translate): string =>
  request.customerRef ?? (request.subject?.trim() || entriesInOrder(request).length > 0 ? draftTitleOf(request, t) : '')

/**
 * Nothing is in it yet: no subject, no message, no reference, no row and no file that arrived. The server takes such a one all the same (it asks for
 * nothing); the page asks for a word first, so that nobody sends by mistake what they believe has a photo in it.
 */
export const holdsNothing = (request: Pick<DraftRequest, 'customerRef' | 'lines' | 'files'> & Partial<Pick<DraftRequest, 'customLines' | 'subject' | 'note'>>): boolean =>
  !request.subject?.trim() && !request.note?.trim() && !request.customerRef?.trim() && entriesInOrder(request).length === 0 && !Object.values(draftFilesOf(request)).flat().some((file) => file.status !== 'PENDING_UPLOAD')

/** Files are closed here: where they go instead, with the draft's name when it has one. */
export const filesClosedWords = (draft: string, t: Translate): string => (draft ? t('draftPage.files.closed', { draft }) : t('draftPage.files.closedNew'))
// ---- end F-CP-151

// ---- F-CP-154 (customer page plan C5; 12 §2 parts 1, 4 and 6; review A5, E4, G6; 11 §1.3 D3): lines of every kind, the People and
// sizes roster, "Your price" -----------------------------------------------------------------------------------------------------
// The draft holds three kinds of line, one list by seq (rows never jump): From the catalogue (style × colour, the size grid), Described
// by you (their words, colours in words, maybe their own-label style, a total — sizes may follow —, or one row per person), Made to
// measure (a garment type, maybe a style, always one row per person). A by-person line has a roster: each person a name, maybe a
// number, and ONE of Size · Measurement sheet · Sending later (no "Saved measurements" in v1: lead pick). A measurement sheet on the
// line stands for its roster ("People: in the attached sheet", review A5). Made to measure is open by default; only where the office
// switched it off it says "Made to measure is not open for you yet". The ONE "Your price (without VAT)" cell, per line, only for a
// price holder (the customer's Buyer, Finance, Admin): anyone else reads "Prices are not part of your access." — the API sends no
// price to them and refuses one from them (M-CP-2).

/** The draft's lines in the customer's own words (an older answer: none). */
export const customLinesOf = (request: Partial<Pick<DraftRequest, 'customLines'>>): readonly CustomLine[] => request.customLines ?? []

/** One line of the draft, of any kind. */
export type DraftEntry = { readonly kind: 'CATALOGUE'; readonly line: DraftLine } | { readonly kind: CustomLineKind; readonly line: CustomLine }

/** Every line of the draft, catalogue and custom, in ONE order: by seq (both carry it; a row never jumps under the cursor). */
export function entriesInOrder(request: Pick<DraftRequest, 'lines'> & Partial<Pick<DraftRequest, 'customLines'>>): DraftEntry[] {
  const entries: DraftEntry[] = [...request.lines.map((line) => ({ kind: 'CATALOGUE' as const, line })), ...customLinesOf(request).map((line) => ({ kind: line.kind, line }))]
  return entries.sort((a, b) => a.line.seq - b.line.seq)
}

/** How many lines the draft holds, of every kind. */
export const lineCountOf = (request: Pick<DraftRequest, 'lines'> & Partial<Pick<DraftRequest, 'customLines'>>): number => request.lines.length + customLinesOf(request).length

const TITLE_MAX = 60
const firstLine = (text: string): string => {
  const line = text.split(/\r?\n/).find((part) => part.trim() !== '')?.trim() ?? ''
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line
}

/** A custom row's product (od- R1): its words (the first line, cut), else its garment type, else its style; null = not decided yet. */
export function customNameOf(line: Pick<CustomLine, 'style' | 'description' | 'garmentType'>, locale?: Locale, byName = false): string | null {
  if (line.description && line.description.trim() !== '') return firstLine(line.description)
  if (line.garmentType) return locale ? line.garmentType.words[locale] : line.garmentType.code
  if (line.style) return byName ? line.style.name : `${line.style.code} ${line.style.name}`.trim()
  return null
}

/** A custom row's name in words: its product, else "Not decided yet". */
export const customTitleOf = (line: Pick<CustomLine, 'style' | 'description' | 'garmentType'>, t: Translate, locale?: Locale): string => customNameOf(line, locale) ?? t('state.OPEN')

const blankOr = (value: string): string | null => (value.trim() === '' ? null : value.trim())

// ── the roster ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export { PEOPLE_LIMITS }

/** The ways a person is measured, in the window's order (v1: no saved measurements — lead pick). */
export const MEASURES: readonly MeasureBy[] = Object.freeze(['SIZE', 'SHEET', 'LATER'] as MeasureBy[])

/** How we get a person's size, in words: Size · Measurement sheet · Sending later. */
export const measureKey = (measureBy: MeasureBy): string => `draftPage.measure.${measureBy}`

/** The people of a roster in their places (by seq: a row never jumps). */
export const peopleInOrder = (people: readonly DraftPerson[]): DraftPerson[] => [...people].sort((a, b) => a.seq - b.seq)
/** Session 2 PR 4: how a person of a line is called: its name, or by its place while nobody named it ("Person 2"). */
export const personCalled = (people: readonly DraftPerson[], personId: string, locale: 'it' | 'en'): string | null => {
  const place = peopleInOrder(people).findIndex((person) => person.id === personId)
  return place === -1 ? null : people.find((person) => person.id === personId)!.name.trim() || personPlaceWords(place + 1)[locale]
}
/** Nobody filled this person in yet: the number typed on the line made it. */
export const isOpenPerson = (person: DraftPerson): boolean => isBlankPerson({ name: person.name, number: person.number, note: person.note, size: person.size, measureBy: person.measureBy, measurementFileId: person.sheet?.id ?? null })

/** The measurement sheets on one line (they stand for its roster while no one is named). */
export const sheetsOfLine = (request: Pick<DraftRequest, 'files'>, lineId: string): readonly DraftFile[] => draftFilesOf(request).sheets.filter((file) => file.lineId === lineId)

/** What is there for a person: their size, their sheet's name (a sheet gone from the draft says so), or "Sending later". */
export function personWhat(person: Pick<DraftPerson, 'measureBy' | 'size' | 'sheet'>, t: Translate): string {
  if (person.measureBy === 'SIZE') return person.size ?? '—'
  if (person.measureBy === 'SHEET') return person.sheet?.originalName ?? t('draftPage.roster.sheetGone')
  return t('draftPage.roster.notYet') // od-fx10 W-29: "How we get the size" already says "We send the measures later.
}

export interface PersonDraft {
  name: string
  number: string
  measureBy: MeasureBy
  size: string
  /** SHEET: a measurement sheet of this draft ('' = none chosen yet). */
  sheetId: string
  note: string
}

export type PersonField = 'name' | 'number' | 'size' | 'sheet' | 'note'

export const EMPTY_PERSON: Readonly<PersonDraft> = Object.freeze({ name: '', number: '', measureBy: 'SIZE' as MeasureBy, size: '', sheetId: '', note: '' })

export const personDraftOf = (person: DraftPerson | null): PersonDraft =>
  person ? { name: person.name, number: person.number ?? '', measureBy: person.measureBy, size: person.size ?? '', sheetId: person.sheet?.id ?? '', note: person.note ?? '' } : { ...EMPTY_PERSON }

/** The person window's problems by field (keys), by the API's limits; a sheet must be one of this draft's measurement sheets. */
export function personProblems(draft: PersonDraft, sheets: readonly Pick<DraftFile, 'id'>[]): Partial<Record<PersonField, string>> {
  const out: Partial<Record<PersonField, string>> = {}
  const name = draft.name.trim()
  if (name === '' || name.length > PEOPLE_LIMITS.name) out.name = 'draftPage.person.problem.name'
  if (draft.number.trim().length > PEOPLE_LIMITS.number) out.number = 'draftPage.person.problem.number'
  if (draft.measureBy === 'SIZE' && (draft.size.trim() === '' || draft.size.trim().length > PEOPLE_LIMITS.size)) out.size = 'draftPage.person.problem.size'
  if (draft.measureBy === 'SHEET' && !sheets.some((sheet) => sheet.id === draft.sheetId)) out.sheet = 'draftPage.person.problem.sheet'
  if (draft.note.trim().length > PEOPLE_LIMITS.note) out.note = 'draftPage.person.problem.note'
  return out
}

/** What a new person sends: the name, maybe a number and a note, and only the field of their way of being measured. */
export function personBody(draft: PersonDraft): PersonFields {
  const body: PersonFields = { name: draft.name.trim(), measureBy: draft.measureBy }
  const number = blankOr(draft.number)
  const personNote = blankOr(draft.note)
  if (number) body.number = number
  if (personNote) body.note = personNote
  if (draft.measureBy === 'SIZE') body.size = draft.size.trim()
  if (draft.measureBy === 'SHEET') body.measurementFileId = draft.sheetId
  return body
}

/** What a change of a person sends: only what changed; a new way of being measured sends its field and clears the other one. */
export function personChanges(person: DraftPerson, draft: PersonDraft): Partial<PersonFields> {
  const out: Partial<PersonFields> = {}
  const before = personDraftOf(person)
  if (before.name.trim() !== draft.name.trim()) out.name = draft.name.trim()
  if ((blankOr(before.number) ?? '') !== (blankOr(draft.number) ?? '')) out.number = blankOr(draft.number)
  if ((blankOr(before.note) ?? '') !== (blankOr(draft.note) ?? '')) out.note = blankOr(draft.note)
  if (before.measureBy !== draft.measureBy) {
    out.measureBy = draft.measureBy
    out.size = draft.measureBy === 'SIZE' ? draft.size.trim() : null
    out.measurementFileId = draft.measureBy === 'SHEET' ? draft.sheetId : null
  } else if (draft.measureBy === 'SIZE' && before.size.trim() !== draft.size.trim()) out.size = draft.size.trim()
  else if (draft.measureBy === 'SHEET' && before.sheetId !== draft.sheetId) out.measurementFileId = draft.sheetId
  return out
}

// ---- od-w1.1 (THE SIMPLE ORDER START; plan § 8 the money wall): the draft as the shared part reads it ----------------------------
// The record comes grain-filtered from the API, with the reader's prices when they hold the price grain. The shared part (both doors,
// every role) never gets one: its view model is the record without a single price, a price count or a currency. Prices live only in
// the hosts' own cards (portal "Your price", office "Price").

/** A catalogue line without its prices. */
export type DraftViewLine = Omit<DraftLine, 'unitPriceShown' | 'priceNow' | 'priceSource' | 'priceList' | 'amount' | 'brandUnitPrice'>
/** A line in the customer's own words without its price (owr-s2-27b: nor its price now, the office's read). */
export type DraftViewCustomLine = Omit<CustomLine, 'brandUnitPrice' | 'priceNow' | 'priceSource' | 'priceList'>
export type DraftViewRequest = Omit<DraftRequest, 'lines' | 'customLines' | 'summary' | 'pricesChanged' | 'currency'> & {
  lines: DraftViewLine[]
  customLines?: DraftViewCustomLine[]
  summary: { lines: number; pieces: number }
}
export interface DraftView {
  request: DraftViewRequest
  addresses: readonly ShipTo[]
  /** N22 (session 6): the addresses are hidden from this reader (none is listed then). */
  addressesHidden?: boolean
}

/** The record without a single price: what the shared part draws (the hosts keep the record for their own price cards). */
export function draftViewOf(record: Pick<DraftRecord, 'request' | 'addresses' | 'addressesHidden'>): DraftView {
  const { lines, customLines, summary, pricesChanged: _pricesChanged, currency: _currency, ...rest } = record.request
  return {
    request: {
      ...rest,
      lines: lines.map(({ unitPriceShown: _shown, priceNow: _now, priceSource: _source, priceList: _list, amount: _amount, brandUnitPrice: _brand, ...line }) => line),
      ...(customLines ? { customLines: customLines.map(({ brandUnitPrice: _brand, priceNow: _now, priceSource: _source, priceList: _list, ...line }) => line) } : {}),
      summary: { lines: summary.lines, pieces: summary.pieces },
    },
    addresses: record.addresses,
    ...(record.addressesHidden ? { addressesHidden: true } : {}),
  }
}
// ---- end od-w1.1

// ---- od-w1.2 (THE SIMPLE ORDER START R1; 10-design-r1 § 2–§ 4): the mail, the products table, Still open ------------------------
// Nothing is required: every cell may read "Not decided yet". One row per product, catalogue or the customer's own words; its Sizing
// (Standard sizes · Custom size · Not decided yet), Colour, Pieces (a total, a size run or N people), Options (names only) and Files.
// No price anywhere in the table: the rows come from the price-free view (`draftViewOf`).

export type RowPieces =
  | { readonly mode: 'NONE' }
  | { readonly mode: 'TOTAL'; readonly total: number }
  | { readonly mode: 'SIZES'; readonly total: number; readonly sizes: readonly SizeAsk[] }
  | { readonly mode: 'PEOPLE'; readonly people: number; readonly inSheet: boolean }

/** One product row of the table, whatever the line's kind (a row never jumps: by seq). */
export interface ProductRow {
  readonly id: string
  readonly seq: number
  readonly catalogue: boolean
  /** The customer's own words for it (a row in their words), or null. */
  readonly words: string | null
  /** The style it names (a catalogue row's, or the one a row in their words names), or null. */
  readonly style: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly sizing: Sizing | null
  /** The colour in words (a row in their words) or the colourway's name (a catalogue row); null = not decided yet. */
  readonly colour: string | null
  readonly colourwayId: string | null
  /** A catalogue row's colourways to pick from (null: the colour is typed). */
  readonly colours: readonly { readonly id: string; readonly code: string; readonly name: string }[] | null
  /** A catalogue row's sizes on offer (its size grid's columns). */
  readonly offered: readonly string[]
  readonly pieces: RowPieces
  readonly choices: readonly DraftChoice[]
  readonly files: readonly DraftFile[]
  readonly problems: readonly Problem[]
  /** od-fx2 (B-TH-304): a catalogue row copied from a past order — the customer's own number and PO only (never the office's SO-…). */
  readonly from?: RowFrom | null
  /** owr-b-83 (F16): a catalogue row's LEATHER by name (the server's, as Confirm reads it); null: not decided yet; absent: not read. */
  readonly leather?: string | null
}

/** Nothing is ordered on these rows yet: no product and no words for one. */
export const saysNothing = (rows: readonly Pick<ProductRow, 'style' | 'words'>[]): boolean => rows.every((row) => row.style === null && !row.words?.trim())

/** Where a reordered row came from: the customer's own order number, its PO, its day. */
export interface RowFrom {
  readonly yourNumber: OwnNumber
  readonly customerRef: string | null
  readonly orderDate: string | null
}

/** Where a reorder line came from, in words: "from your order 12 (your PO BA-PO-4410)", else by its day — never SO-…. */
export function fromOrderText(source: RowFrom, t: Translate, day: (date: string) => string): string {
  const ref = source.customerRef
  if (source.yourNumber) return ref ? t('lines.fromOwnRef', { seq: source.yourNumber.seq, ref }) : t('lines.fromOwn', { seq: source.yourNumber.seq })
  const when = source.orderDate ? day(source.orderDate) : '—'
  return ref ? t('lines.fromDayRef', { day: when, ref }) : t('lines.fromDay', { day: when })
}

/** The rows of the table, in one order by seq (catalogue and the customer's own words together). */
export function productRowsOf(request: Pick<DraftViewRequest, 'lines' | 'files'> & Partial<Pick<DraftViewRequest, 'customLines'>>, locale?: Locale): ProductRow[] {
  const files = draftFilesOf(request)
  const all = [...files.logos, ...files.references, ...files.sheets]
  const filesOf = (lineId: string) => all.filter((file) => file.lineId === lineId)
  return entriesInOrder(request).map((entry): ProductRow => {
    if (entry.kind === 'CATALOGUE') {
      const line = entry.line
      const sizes = line.sizes.filter((row) => row.quantity > 0).map((row) => ({ size: row.size, quantity: row.quantity }))
      return {
        id: line.id,
        seq: line.seq,
        catalogue: true,
        words: null,
        style: line.style,
        sizing: line.sizing ?? null,
        colour: line.colourway?.name ?? null,
        colourwayId: line.colourway?.id ?? null,
        colours: line.colours,
        offered: columnsOf(line),
        pieces: line.pieces > 0 ? { mode: 'SIZES', total: line.pieces, sizes } : { mode: 'NONE' },
        choices: line.choices ?? [],
        files: filesOf(line.id),
        problems: line.problems,
        from: line.source ? { yourNumber: line.source.yourNumber, customerRef: line.source.customerRef, orderDate: line.source.orderDate } : null,
        ...(line.leather !== undefined ? { leather: line.leather?.name ?? null } : {}), // owr-b-83 (F16)
      }
    }
    const line = entry.line
    const pieces: RowPieces = line.byPerson
      ? line.people.length > 0 || line.peopleInSheet
        ? { mode: 'PEOPLE', people: line.people.length, inSheet: line.peopleInSheet }
        : { mode: 'NONE' }
      : line.quantity !== null
        ? line.sizes.length > 0
          ? { mode: 'SIZES', total: line.quantity, sizes: line.sizes }
          : { mode: 'TOTAL', total: line.quantity }
        : { mode: 'NONE' }
    return {
      id: line.id,
      seq: line.seq,
      catalogue: false,
      words: line.description && line.description.trim() !== '' ? line.description.trim() : line.garmentType ? (locale ? line.garmentType.words[locale] : line.garmentType.code) : null,
      style: line.style,
      sizing: line.sizing ?? (line.kind === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : null),
      colour: line.colourText ?? line.colourway?.name ?? null,
      colourwayId: line.colourway?.id ?? null,
      colours: null,
      offered: [],
      pieces,
      choices: line.choices ?? [],
      files: filesOf(line.id),
      problems: line.problems,
    }
  })
}

/** A row's product in words: the customer's words, else the style ("SEED-JKT-02 Seed crew jacket"); null = not decided yet. */
/** od-fx8 W-25: ONE name for a product everywhere — the customer's words, else the style's name (its code is drawn beside it in the table). */
export const rowProductOf = (row: Pick<ProductRow, 'words' | 'style'>): string | null => row.words ?? (row.style ? row.style.name.trim() || row.style.code : null)

/** "Custom race suit · row 1", or "Row 3" while its product is not decided yet. */
export const rowLabelOf = (row: Pick<ProductRow, 'words' | 'style' | 'seq'>, t: Translate): string => {
  const product = rowProductOf(row)
  return product ? t('still.row', { product, seq: row.seq }) : t('row.label', { seq: row.seq })
}

/** A row's pieces in words: "6 people" · "12 pieces" · "5 pieces" (+ its size run on a second line); null = not decided yet. */
export function rowPiecesWords(pieces: RowPieces, t: Translate, count: (n: number) => string): { main: string; sizes: string | null } | null {
  switch (pieces.mode) {
    case 'NONE':
      return null
    case 'PEOPLE':
      return { main: pieces.people > 0 ? t('cell.people', { count: pieces.people }) : t('draftPage.line.inSheet'), sizes: null }
    case 'TOTAL':
      return { main: t('cell.total', { pieces: count(pieces.total) }), sizes: null }
    case 'SIZES':
      return { main: t('cell.total', { pieces: count(pieces.total) }), sizes: pieces.sizes.map((row) => t('cell.sizeRun', { size: row.size, quantity: row.quantity })).join(' · ') }
  }
}

/** An option as a chip: "Leather: Not decided yet" · "Protection class: AAA". */
export const choiceWords = (choice: DraftChoice, t: Translate): string => `${choice.topic}: ${choice.picked ?? t('state.OPEN')}`

/** The domain's limits on a row's options (13-backend § 1a): up to 10 options, each 2–6 choices, names only. */
export const CHOICE_LIMITS = Object.freeze({ options: 10, choices: 6, minChoices: 2, topic: 60, choice: 60 })

/** The choices typed in the Options window ("one per row"): trimmed, each once, at most six. */
export const choicesTyped = (text: string): string[] =>
  [...new Set(text.split(/\r?\n/).map((part) => part.trim()).filter((part) => part !== ''))].slice(0, CHOICE_LIMITS.choices).map((part) => part.slice(0, CHOICE_LIMITS.choice))

/** Why "Add the option" cannot go (a key), or null: a name, two choices at least, no name twice, room for one more. */
export function optionHeld(choices: readonly DraftChoice[], topic: string, typed: string): string | null {
  const name = topic.trim()
  if (choices.length >= CHOICE_LIMITS.options) return 'opt.full'
  if (name === '') return 'opt.needTopic'
  if (choices.some((choice) => choice.topic.trim().toLowerCase() === name.toLowerCase())) return 'opt.twice'
  if (choicesTyped(typed).length < CHOICE_LIMITS.minChoices) return 'opt.needChoices'
  return null
}

/** Still open (information only, R1): one item per row with what is open there, and the delivery date — from the server's list. */
export interface StillOpenEntry {
  readonly id: string
  /** "Custom race suit · row 1", "Requested delivery date". */
  readonly label: string
  /** "Sizing · Colour · Pieces", "Leather"; null for the date. */
  readonly what: string | null
  /** The row it moves the focus to (null: the date card). */
  readonly rowId: string | null
  /** owr-s2-12 (walk 107): the field of that row the cursor goes to (the New order window's one-row-per-field list); absent: the row. */
  readonly field?: StillOpenField | null
  /** owr-s2-12: false = a row with nowhere to go ("A mockup for the new design"); absent: it takes you there. */
  readonly go?: boolean
}

/** owr-s2-12 (walk 107): the fields of a line a Still open row takes the cursor to (lib/lines-grid/draft `CELL_OF_FIELD`: its cell in the grid). */
export type StillOpenField = 'model' | 'material' | 'sizes' | 'pieces' | 'colour' | 'price'
const FIELD_OF_KIND: Readonly<Partial<Record<StillOpenKind, StillOpenField>>> = { PRODUCT: 'model', COLOUR: 'material', SIZING: 'sizes', PIECES: 'pieces' }
/**
 * What holds Send, in words (Session 2 PR 2; the Owner's rule: a stop is never silent): the FIRST problem the domain's `holdsSend` names
 * ("Line 2: SEED-JKT-05 is no longer sold to you: remove the line."), how many more there are, and where "Show me" goes — the line's cell,
 * the date or the address on top. `prices`: the prices on the lines are no longer today's, so its button takes today's instead.
 */
export interface SendHold {
  readonly words: string
  readonly more: number
  readonly prices: boolean
  readonly entry: StillOpenEntry
}
const FIELD_OF_PROBLEM: Readonly<Partial<Record<Problem['code'], StillOpenField>>> = { COLOUR_DISCONTINUED: 'colour', SIZES_NOT_TOTAL: 'pieces', PRICE_CHANGED: 'price', MTM_CLOSED: 'sizes', GARMENT_TYPE_GONE: 'sizes' }
const fieldOfProblem = (problem: Pick<Problem, 'code'>): StillOpenField => FIELD_OF_PROBLEM[problem.code] ?? 'model'

/** What holds Send on one line, for its own cell (the foot says the first of all; the cell says its own): the same rule, the same words. */
export interface LineHold {
  readonly lineId: string
  readonly field: StillOpenField
  readonly words: string
}
export const lineHoldsOf = (request: Pick<DraftRequest, 'problems' | 'lines' | 'customLines'>, kit: WordsKit): LineHold[] =>
  request.problems.flatMap((problem) => (problem.lineId !== null && holdsSend(problem.code) ? [{ lineId: problem.lineId, field: fieldOfProblem(problem), words: problemWords(problem, request.lines, kit, request.customLines ?? []) }] : []))
/**
 * PR-25 (the Owner's R3: a business check is a warning, never a stop): the office's grid says on a line's Product cell that its product is
 * not in this customer's catalogue (the office may name one of our range; its Confirm then asks to go on anyway) — the office's voice
 * (`office.problem.STYLE_NOT_SOLD`, the kit's door). Nothing else of the customer's Send holds is said in the office's grid.
 */
export const officeLineWarningsOf = (request: Pick<DraftRequest, 'problems' | 'lines' | 'customLines'> | null | undefined, kit: WordsKit): LineHold[] =>
  request ? lineHoldsOf({ ...request, problems: request.problems.filter((problem) => problem.code === 'STYLE_NOT_SOLD') }, kit) : []
/** What a draft holds that says whether it may be sent. */
export type HoldFacts = Pick<DraftRequest, 'problems' | 'lines' | 'customLines'>
const onLine = (request: HoldFacts, lineId: string | null, words: string, t: WordsKit['t']): string => {
  const seq = [...request.lines, ...(request.customLines ?? [])].find((line) => line.id === lineId)?.seq
  return seq === undefined ? words : t('window.holdLine', { seq, words })
}
/** Everything that holds Send, each with its line, said before the press ("Line 2: … is no longer sold to you: remove the line."). `prices`: today's prices can be taken. */
export function sendHoldsOf(request: HoldFacts, kit: WordsKit): { readonly words: readonly string[]; readonly prices: boolean } {
  const holding = request.problems.filter((problem) => holdsSend(problem.code))
  return { words: holding.map((problem) => onLine(request, problem.lineId, problemWords(problem, request.lines, kit, request.customLines ?? []), kit.t)), prices: holding.some((problem) => problem.code === 'PRICE_CHANGED') }
}
/**
 * What the server said when it did not send, in the reader's language: each reason with its line, else its sentence. Null: it gave no reason that can be read
 * here (no answer came, or its sentence is not known in this language); then the page has words of its own.
 */
export function sendRefusedOf(error: unknown, request: HoldFacts | null, kit: WordsKit): readonly string[] | null {
  if (!isApiError(error) || !['conflict', 'invalid', 'forbidden', 'not_found'].includes(error.kind)) return null
  const read = (sentence: string | undefined, words: { readonly en: string; readonly it: string } | undefined) => words?.[kit.locale === 'it' ? 'it' : 'en'] ?? (kit.locale === 'it' ? undefined : sentence)
  const reasons = error.issues.flatMap((issue) => {
    const path = issuePath(issue)
    const words = path === 'request' || path.startsWith('lines/') ? read(issue.message, issue.words) : undefined
    return words === undefined ? [] : [request ? onLine(request, path.startsWith('lines/') ? path.slice('lines/'.length) : null, words, kit.t) : words]
  })
  if (reasons.length > 0) return reasons
  return kit.locale === 'it' && error.message === error.english ? null : [error.message]
}
export function sendHoldOf(request: HoldFacts, rows: readonly Pick<ProductRow, 'id' | 'seq'>[], kit: WordsKit): SendHold | null {
  const holding = request.problems.filter((problem) => holdsSend(problem.code))
  const first = holding[0]
  if (!first) return null
  const seq = rows.find((row) => row.id === first.lineId)?.seq
  const words = problemWords(first, request.lines, kit, request.customLines ?? [])
  const id = first.lineId !== null ? 'line' : first.code === 'SHIP_TO_ARCHIVED' ? 'address' : first.code === 'DATE_PAST' ? 'date' : 'lines'
  return {
    words: seq === undefined ? words : kit.t('window.holdLine', { seq, words }),
    more: holding.length - 1,
    prices: first.code === 'PRICE_CHANGED',
    entry: { id, label: words, what: null, rowId: first.lineId, field: first.lineId !== null ? fieldOfProblem(first) : null },
  }
}

/** The order of a line's rows (the table's own order: material, the options, sizes, pieces). */
const FIELD_RANK: Readonly<Record<string, number>> = { COLOUR: 0, CHOICE: 1, SIZING: 2, PIECES: 3 }
const MATERIAL_TOPIC_WORDS = /^(material|materiale|materials|materiali|leather|pelle)$/i

/**
 * owr-s2-12 (walk 107; prototype portal.js `cmpOpenHTML` — moved on purpose: one row per LINE with "Sizing · Colour · Pieces" under it):
 * the New order window's Still open, ONE row per FIELD — "The model of line 1" (and nothing more of that line until it has one), "The
 * material of line 1", "The sizes of line 1", "The pieces of line 1", "<option> of line 1"; "A mockup for the new design" (a line with
 * a new design and no mockup yet: nowhere to go); "The date you want it". Each row names the field its press puts the cursor in.
 */
export function stillOpenFieldsOf(stillOpen: StillOpen | undefined, rows: readonly Pick<ProductRow, 'id' | 'seq'>[], t: Translate, extra: { readonly mockup?: boolean } = {}): StillOpenEntry[] {
  const out: StillOpenEntry[] = []
  const open = (stillOpen?.items ?? []).filter((item) => item.state !== 'DECIDED' && (STILL_OPEN_KINDS as readonly string[]).includes(item.kind))
  for (const row of rows) {
    const mine = open.filter((item) => item.lineId === row.id)
    if (mine.length === 0) continue
    if (mine.some((item) => item.kind === 'PRODUCT')) {
      out.push({ id: `model-${row.id}`, label: t('still.field.model', { seq: row.seq }), what: null, rowId: row.id, field: 'model' })
      continue
    }
    const seen = new Set<string>()
    for (const item of [...mine].sort((a, b) => (FIELD_RANK[a.kind] ?? 9) - (FIELD_RANK[b.kind] ?? 9))) {
      const material = item.kind === 'COLOUR' || (item.kind === 'CHOICE' && MATERIAL_TOPIC_WORDS.test((item.topic ?? '').trim()))
      const key = material ? 'material' : item.kind === 'CHOICE' ? `choice:${item.topic ?? ''}` : item.kind
      if (seen.has(key)) continue
      seen.add(key)
      const field: StillOpenField | null = material ? 'material' : (FIELD_OF_KIND[item.kind as StillOpenKind] ?? null)
      const label = material ? t('still.field.material', { seq: row.seq }) : item.kind === 'CHOICE' ? t('still.field.choice', { topic: item.topic ?? '', seq: row.seq }) : t(`still.field.${field ?? 'model'}`, { seq: row.seq })
      out.push({ id: `${key}-${row.id}`, label, what: null, rowId: row.id, field })
    }
  }
  if (extra.mockup) out.push({ id: 'mockup', label: t('still.field.mockup'), what: null, rowId: null, go: false })
  if (open.some((item) => item.kind === 'DATE')) out.push({ id: 'date', label: t('still.date'), what: null, rowId: null })
  if (open.some((item) => item.kind === 'SHIP_TO')) out.push({ id: 'shipTo', label: t('row.shipTo'), what: null, rowId: null })
  return out
}

const STILL_OPEN_COLUMN: Readonly<Partial<Record<StillOpenKind, string>>> = { PRODUCT: 'col.product', SIZING: 'col.sizing', COLOUR: 'col.colour', PIECES: 'col.pieces' }

export function stillOpenEntries(stillOpen: StillOpen | undefined, rows: readonly ProductRow[], t: Translate): StillOpenEntry[] {
  if (!stillOpen) return []
  const open = stillOpen.items.filter((item) => item.state !== 'DECIDED' && (STILL_OPEN_KINDS as readonly string[]).includes(item.kind))
  const out: StillOpenEntry[] = []
  for (const row of rows) {
    const mine = open.filter((item) => item.lineId === row.id)
    if (mine.length === 0) continue
    const what = mine.map((item) => (item.kind === 'CHOICE' ? (item.topic ?? '') : t(STILL_OPEN_COLUMN[item.kind as StillOpenKind] ?? 'col.product'))).filter((word) => word !== '')
    out.push({ id: `row-${row.id}`, label: rowLabelOf(row, t), what: [...new Set(what)].join(' · '), rowId: row.id })
  }
  if (open.some((item) => item.kind === 'DATE')) out.push({ id: 'date', label: t('row.date'), what: null, rowId: null })
  if (open.some((item) => item.kind === 'SHIP_TO')) out.push({ id: 'shipTo', label: t('row.shipTo'), what: null, rowId: null })
  return out
}

/** How "saved" says when (od-fx8 W-21): the time today ("10:42"), else the day and the time ("12/11/2026, 10:42"). */
export interface SavedWhen {
  readonly time: (iso: string) => string
  /** The day of a stamp; absent: the time only. */
  readonly day?: (iso: string) => string
  /** Today, YYYY-MM-DD in the site's zone (`todayIn`). */
  readonly today?: string
}

/** When the draft was saved last, in words: the time today ("10:42"), else the day and the time ("12/11/2026, 10:42"). */
export function savedWhenOf(request: Pick<DraftRequest, 'updatedAt' | 'lastEditedAt'>, t: Translate, how: SavedWhen): string {
  const stamp = request.lastEditedAt ?? request.updatedAt
  const sameDay = !how.day || !how.today || todayIn(new Date(stamp)) === how.today
  return sameDay ? t('head.at', { time: how.time(stamp) }) : t('head.on', { day: how.day!(stamp), time: how.time(stamp) })
}

/**
 * owb-po-lm2e (prototype `cmp-saved`, lead: no "by …" in the window): the New order window's head says only "Draft saved 10:42" —
 * whoever saved it. Another day keeps its day ("Draft saved 12/11/2026, 10:42"): never a time that
 * reads as today's.
 */
export function draftSavedWords(request: Pick<DraftRequest, 'updatedAt' | 'lastEditedAt'>, t: Translate, how: SavedWhen): string {
  return t('save.draftSaved', { when: savedWhenOf(request, t, how) })
}

/** Who changed the draft meanwhile (a 409's re-read): a colleague by name, any office save as "the factory". */
export const changedByOf = (request: Pick<DraftRequest, 'lastEditedBy'> & Partial<Pick<DraftRequest, 'savedBy'>>): SavedBy | null =>
  request.savedBy ?? (request.lastEditedBy ? { who: 'COLLEAGUE', name: request.lastEditedBy } : null)
// ---- end od-w1.2

/**
 * owr-s2-12 P4 (R5 P4; prototype core.js:499-500 remakeOfDraft): the customer's own order number a subject names as a remake, in the
 * portal's two languages — "Remake of order 13", "remake of your order #13", "Rifacimento dell'ordine 13". owr-s2-7: the ONE rule is the
 * domain's (packages/factory-domain sales/portal-ordering/remake.ts, owr-s2-2 #2308), re-exported here, never a copy: the web reads it as
 * the Subject is left and asks the server to copy that order; the server finds the customer's OWN order (never another customer's).
 */
export { remakeNumberOf } from '@nexus/factory-domain/sales/portal-ordering/remake'
