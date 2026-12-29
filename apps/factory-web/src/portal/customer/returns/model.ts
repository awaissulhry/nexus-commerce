import type { MilestoneStep } from '@nexus/ui/components/MilestoneTracker/index'
import { stageReachedWords } from '@nexus/factory-domain/sales/portal-returns/rules'
import { STAGES } from '@nexus/factory-domain/quality/capa/rules'
import { isApiError, issuePath, uploadsClosed } from '../../../lib/api/errors'
import { amountDraft, isTab, say, type SheetCase, type SheetLine, type Tab } from '../../../lib/returns-grid/model' // s4 (N28)
import type { Locale } from '../../../lib/i18n/locales'
import type { CaseType, ComplaintRecord, ComplaintRow, ReturnableItem, ReturnMilestone, ReturnRecord, Words } from './api'
// B-TH-275: the portal record frame's tab rule.
import { tabOrFirst } from '../../shell/record/model'
import { sizedCsv } from '../../../lib/size'

/**
 * SCR-187 — the customer's Returns & claims (B-W2b-197; design portal.customer.returns), pure: the addresses, the tabs,
 * tones, the steps of the MilestoneTracker (a return's five, a complaint's 8D), why an action waits (in OUR words, by
 * code: never the API's sentence), the photos a person picks, a refusal in our words and the CSV of the sheet's cases (s4
 * N28). No call, no React: the containers read, the views draw, these rules decide (the tests hold them).
 */

export const NS = 'portal-returns'

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

// ── addresses ────────────────────────────────────────────────────────────────────────────────────────────────────────
// ---- B-TH-275 (P-CUS-RET.body, P-CUS-CMP.body; tabs 3 → 2): Request and Status; the case's conversation docks beside both (the
// portal record frame, B-TH-273). An old `?tab=messages` opens Status (the record's first stop) with the conversation shown.
export const RECORD_TABS = ['request', 'status'] as const
export type RecordTab = (typeof RECORD_TABS)[number]
/** The record opens on Status (design rec meta "address: /p/<party>/returns/<id>?tab=status"); an old Messages address too. */
export const tabOf = (value: string | null | undefined): RecordTab => tabOrFirst(['status', 'request'] as const, value)
// ---- end B-TH-275

/** s4 (N28): the sheet's tab in the address; an old `?chip=` opens the tab of the same name; OPEN is the server's default. */
export const sheetTabOf = (tab: string | null | undefined, chip?: string | null): Tab => (isTab('portal', tab) ? tab : isTab('portal', chip) ? chip : 'OPEN')

/** The page's address: the tab (OPEN is left out), the search and the filter bar (N33, `f`). */
export function listQuery(tab: Tab, q: string, f = ''): string {
  const params = new URLSearchParams()
  if (tab !== 'OPEN') params.set('tab', tab)
  if (q.trim()) params.set('q', q.trim())
  if (f) params.set('f', f)
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** `?start=…` (an order's line, an older link) opens once: REPAIR the repair's window, anything else "New return or claim". */
export const startOf = (value: string | null | undefined): 'new' | 'repair' | null => (value ? (value === 'REPAIR' ? 'repair' : 'new') : null)

/** s4 (N28): a sheet's case as the pages name it (the portal's sheet holds returns and complaints). */
export const caseTypeOf = (item: Pick<SheetCase, 'kind'>): CaseType => (item.kind === 'COMPLAINT' ? 'COMPLAINT' : 'RETURN')

/** A case's own page: a return at `/returns/<id>`, a complaint at `/returns/complaints/<id>` (the same tabs). */
export function caseHref(prefix: string, type: CaseType, id: string, tab: RecordTab = 'status'): string {
  const base = type === 'RETURN' ? `${prefix}/returns/${encodeURIComponent(id)}` : `${prefix}/returns/complaints/${encodeURIComponent(id)}`
  return `${base}?tab=${tab}`
}

// ---- B-TH-275 (P-CUS-RET-LIST.list): a row's "Messages" (and its new-messages mark) opens the case with its docked conversation
// shown and the box focused — the frame's arrival term `tab=messages` (the page then reads Status and cleans the address).
export function caseThreadHref(prefix: string, type: CaseType, id: string): string {
  const base = type === 'RETURN' ? `${prefix}/returns/${encodeURIComponent(id)}` : `${prefix}/returns/complaints/${encodeURIComponent(id)}`
  return `${base}?tab=messages`
}
// ---- end B-TH-275

/** The record type of a case in the API's threads (its Messages). */
export const threadTypeOf = (type: CaseType): string => (type === 'RETURN' ? 'ReturnAuthorisation' : 'Complaint')

// ── tones and words by code ──────────────────────────────────────────────────────────────────────────────────────────
const RETURN_TONES: Readonly<Record<string, Tone>> = { REQUESTED: 'info', SEND_IT_BACK: 'warning', BACK_WITH_US: 'info', INSPECTED: 'info', DONE: 'success', NOT_ACCEPTED: 'danger', CANCELLED: 'neutral' }
const COMPLAINT_TONES: Readonly<Record<string, Tone>> = { RECEIVED: 'info', INVESTIGATING: 'info', ANSWERED: 'success', CLOSED: 'neutral' }

export const stateTone = (type: CaseType, state: string): Tone => (type === 'RETURN' ? RETURN_TONES[state] : COMPLAINT_TONES[state]) ?? 'neutral'

/** The state in OUR words (`state.RETURN.SEND_IT_BACK`), the API's pair only for a code this page does not know yet. */
export function stateWords(t: Translate, locale: Locale, type: CaseType, state: string, fallback: Words): string {
  const known = type === 'RETURN' ? state in RETURN_TONES : state in COMPLAINT_TONES
  return known ? t(`state.${type}.${state}`) : fallback[locale]
}

/** How the case reached us (PORTAL, LINK, OFFICE; a complaint also EMAIL, PHONE …): our words, else the code's own. */
export const VIA_CODES = ['PORTAL', 'LINK', 'OFFICE', 'EMAIL', 'PHONE'] as const
export const viaKey = (via: string): string => ((VIA_CODES as readonly string[]).includes(via) ? `via.${via}` : 'via.OTHER')

// ── the steps ────────────────────────────────────────────────────────────────────────────────────────────────────────
const SHOWN: Readonly<Record<ReturnMilestone['state'], MilestoneStep['state']>> = { DONE: 'done', CURRENT: 'current', TODO: 'todo', SKIPPED: 'skipped' }

/** A return's five steps for the DS MilestoneTracker: Asked · Decided · Back with us · Inspected · Outcome, each with its day. */
/** Where the goods of a return are while it is approved: still to be sent, or on their way as the customer told us. In every other state they are here, or none are expected: null. */
export const goodsAwayOf = (record: Pick<ReturnRecord, 'status' | 'progress'>): 'SEND_IT_BACK' | 'ON_ITS_WAY' | null =>
  record.status !== 'AUTHORISED' || !record.progress.instructions ? null : record.progress.saidSent ? 'ON_ITS_WAY' : 'SEND_IT_BACK'

/** `away`: while the goods are not here their step never says "Back with us", it says what they wait for (goodsAwayOf). */
export function returnSteps(milestones: readonly ReturnMilestone[], t: Translate, at: (iso: string) => string, away: 'SEND_IT_BACK' | 'ON_ITS_WAY' | null = null): MilestoneStep[] {
  const words = (step: ReturnMilestone): string => (away && step.step === 'BACK_WITH_US' && step.state === 'CURRENT' ? `step.${away}` : `step.${step.step}`)
  return milestones.map((step) => ({ id: step.step, label: t(words(step)), state: SHOWN[step.state], current: step.state === 'CURRENT', date: step.at ? at(step.at) : null }))
}

/** A complaint's investigation steps (D1–D8, or Plan · Act · Check) for the tracker, with the day each was left or reached. */
export function disciplineSteps(steps: NonNullable<NonNullable<ComplaintRecord['investigation']>['steps']>, locale: Locale, day: (iso: string) => string): MilestoneStep[] {
  return steps.map((step) => ({ id: step.stage, label: step.words[locale], state: step.state === 'DONE' ? 'done' : step.state === 'CURRENT' ? 'current' : 'todo', current: step.state === 'CURRENT', date: step.on ? day(step.on) : null }))
}

/**
 * How far an 8D got, for the complaints list's bar (design "8D step reached"): the list names the step in words only, so the
 * words are matched against the domain's own (`stageReachedWords`) — D4 reached is 3 of 8 done, D8 closed is 8 of 8. A
 * plain CAPA (Plan · Act · Check) or an unknown step: null (words only, no bar).
 */
export function eightDProgress(stepReached: Words | null): { done: number; of: number } | null {
  if (!stepReached) return null
  const stages = STAGES.EIGHT_D
  const closed = stageReachedWords('EIGHT_D', 'CLOSED')
  if (closed && closed.en === stepReached.en) return { done: stages.length, of: stages.length }
  const at = stages.findIndex((stage) => stageReachedWords('EIGHT_D', stage)?.en === stepReached.en)
  return at >= 0 ? { done: at, of: stages.length } : null
}

// ── why an action waits (OUR words: a key of the catalogue) ─────────────────────────────────────────────────────────
export interface WhoActs {
  /** An office preview: it reads, never acts. */
  preview: boolean
  /** portal.returns.request. */
  mayRequest: boolean
  offline: boolean
}

const RETURN_OPEN = ['REQUESTED', 'AUTHORISED', 'RECEIVED', 'INSPECTED']
const GOODS_BACK = ['RECEIVED', 'INSPECTED']

/** "Cancel this request?" is offered on an open return; null: it may be cancelled now. */
export const offersCancel = (record: Pick<ReturnRecord, 'status'>): boolean => RETURN_OPEN.includes(record.status)

export function cancelHeld(record: Pick<ReturnRecord, 'status' | 'actions'>, who: WhoActs & { busy?: boolean }): string | null {
  if (who.preview) return 'held.preview'
  if (!who.mayRequest) return 'held.mayRequest'
  if (GOODS_BACK.includes(record.status)) return 'held.goodsBack'
  if (!RETURN_OPEN.includes(record.status) || !record.actions.cancel.allowed) return 'held.closed'
  if (who.offline) return 'held.offline'
  if (who.busy) return 'held.busy'
  return null
}

const RETURN_PHOTOS = ['REQUESTED', 'AUTHORISED', 'RECEIVED']
const COMPLAINT_PHOTOS = ['NEW', 'TRIAGED', 'INVESTIGATING']

/** Add photos waits: why (a key), or null. `mayUpload`: the person's upload right (with the right to ask). */
export function photosHeld(type: CaseType, record: { status: string; actions: { addPhotos: { allowed: boolean } } }, who: WhoActs & { mayUpload: boolean }): string | null {
  if (who.preview) return 'held.preview'
  if (!who.mayRequest || !who.mayUpload) return 'held.mayUpload'
  const open = type === 'RETURN' ? RETURN_PHOTOS.includes(record.status) : COMPLAINT_PHOTOS.includes(record.status)
  if (!open) return type === 'RETURN' ? 'held.decided' : 'held.answered'
  if (!record.actions.addPhotos.allowed) return 'held.mayUpload'
  if (who.offline) return 'held.offline'
  return null
}

/** "New return or claim" and "Ask for a repair" wait: why, or null. */
export function startHeld(who: WhoActs): string | null {
  if (who.preview) return 'held.preview'
  if (!who.mayRequest) return 'held.mayRequest'
  if (who.offline) return 'held.offline'
  return null
}

// ── photos ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What the API takes (modules/sales/portal-returns/files.ts): a photo, at most 15 MB, at most 10 on one case. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const
export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.webp,.heic'
export const PHOTO_MAX_BYTES = 15 * 1_048_576
export const PHOTOS_PER_CASE = 10

export interface PickedPhoto {
  id: string
  name: string
  type: string
  size: number
  state: 'waiting' | 'sending' | 'sent' | 'failed'
  /** Why it cannot go or did not go (a key). */
  problem: string | null
}

/** A picked file's problem before anything is sent (a key), or null. */
export function photoProblem(file: { type: string; size: number }): string | null {
  const type = file.type.toLowerCase()
  if (!(PHOTO_TYPES as readonly string[]).includes(type === 'image/jpg' ? 'image/jpeg' : type)) return 'photos.problem.type'
  if (file.size > PHOTO_MAX_BYTES) return 'photos.problem.size'
  return null
}

/** How many more photos the target takes (the API counts each record: the request, one line, the complaint). */
export function photosLeft(already: number, picked: readonly PickedPhoto[]): number {
  return Math.max(0, PHOTOS_PER_CASE - already - picked.filter((photo) => photo.state !== 'failed' && photo.problem === null).length)
}

/** Send waits: why (a key), or null. */
export function sendPhotosHeld(picked: readonly PickedPhoto[], held: string | null, busy: boolean): string | null {
  if (held) return held
  if (busy) return 'held.busy'
  if (!picked.some((photo) => photo.state === 'waiting' && photo.problem === null)) return 'photos.held.none'
  return null
}

// ── a delivered item in words (a repair's garment) ───────────────────────────────────────────────────────────────────
/** An item's line under its name: order and line, size, colourway. */
export function itemFacts(item: ReturnableItem, t: Translate): string[] {
  return [
    item.order ? orderFact(item.order, t) : null, // follow-up (th9-web-b)
    item.invoice?.number ? t('start.invoice', { number: item.invoice.number }) : null,
    item.size ? t('item.size', { size: item.size }) : null,
    item.colourway ? item.colourway.name : null,
  ].filter((part): part is string => part !== null)
}

// ---- follow-up (th9-web-b; plan §0.5 "counts do not leak"): the order an item came on, by the customer's OWN number ("your order 7,
// line 2"), else the PO they gave ("your PO BA-PO-771, line 2"), else "one of your orders" — never the office series (SO-…).
export function orderFact(order: NonNullable<ReturnableItem['order']>, t: Translate): string {
  if (order.yourNumber) return t('start.orderLine', { seq: order.yourNumber.seq, line: order.lineSeq })
  if (order.yourRef) return t('start.orderRefLine', { ref: order.yourRef, line: order.lineSeq })
  return t('start.orderLineOnly', { line: order.lineSeq })
}
// ---- end follow-up

// ── a refusal in our words ───────────────────────────────────────────────────────────────────────────────────────────
/** The key of what went wrong with a write (the API's English message is for logs). */
export function refusalKey(error: unknown): string {
  if (!isApiError(error)) return 'problem.internal'
  if (uploadsClosed(error)) return 'photos.problem.closed' // glitch hunt C5: no scanner here yet — never "we cannot be reached"
  if (error.kind === 'forbidden') return 'problem.forbidden'
  if (error.kind === 'not_found') return 'problem.missing'
  if (error.kind === 'conflict') return 'problem.changed'
  if (error.kind === 'invalid') {
    if (error.issues.some((issue) => /contentType$/.test(issuePath(issue)))) return 'photos.problem.type'
    if (error.issues.some((issue) => /sizeBytes$/.test(issuePath(issue)))) return 'photos.problem.size'
    return 'problem.invalid'
  }
  if (error.kind === 'rate_limited') return 'problem.tooMany'
  if (error.kind === 'unavailable') return 'problem.unavailable'
  if (error.kind === 'signed_out') return 'problem.signedOut'
  return 'problem.internal'
}

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const csvCell = (value: string): string => (/[",\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value)

/**
 * s4 (N28): the sheet's cases as CSV, one line per row (a complaint: one per item). MONEY WALL: the two amounts and their currency are
 * columns only with the price right, as plain numbers ("480.00"). `sheet` = the sheet's own words, `nameOf` a case as it names it.
 */
export function sheetCsv(cases: readonly SheetCase[], options: { readonly seesPrices: boolean; readonly locale: Locale; readonly t: Translate; readonly sheet: Translate; readonly nameOf: (item: SheetCase) => string; readonly at: (iso: string) => string }): string {
  const { seesPrices, locale, t, sheet, nameOf, at } = options
  const head = [sheet('col.case'), t('col.yourRef'), sheet('col.item'), t('col.size'), sheet('col.pieces'), sheet('col.reason'), sheet('col.wish.portal'), sheet('col.status'), sheet('col.next'), t('col.opened'), t('col.updated'), ...(seesPrices ? [sheet('col.brand.portal'), sheet('col.factory'), t('col.currency')] : [])]
  const lineOf = (item: SheetCase, line: SheetLine | null): string[] => [
    nameOf(item),
    item.yourRef ?? '',
    ...(line ? [line.item.description, sizedCsv(line.item.size) ?? '', line.pieces > 0 ? String(line.pieces) : '', [say(line.reason.words, locale), line.reasonNote].filter(Boolean).join(': '), say(line.wish.words, locale)] : ['', '', '', '', '']),
    say(item.status.words, locale),
    item.next ? say(item.next.words, locale) : '',
    at(item.opened),
    at(item.lastUpdate),
    ...(seesPrices ? [amountDraft(line?.money?.brand ?? null), amountDraft(line?.money?.factory ?? null), line?.money?.currency ?? ''] : []),
  ]
  // A claim that names no item keeps its one line.
  return [head, ...cases.flatMap((item) => (item.lines.length > 0 ? item.lines : [null]).map((line) => lineOf(item, line)))].map((cells) => cells.map(csvCell).join(';')).join('\n')
}

/** The Quality list's "answer due" cell: answered on, due on, or none. */
export function answerCell(row: Pick<ComplaintRow, 'answerDueOn' | 'answeredAt'>, t: Translate, day: (iso: string) => string, at: (iso: string) => string): string {
  if (row.answeredAt) return t('complaints.answeredOn', { date: at(row.answeredAt) })
  if (row.answerDueOn) return t('complaints.dueOn', { date: day(row.answerDueOn) })
  return '—'
}

/** The return's line a numbered inspection result belongs to. */
export const lineBySeq = (record: ReturnRecord, seq: number) => record.request.lines.find((line) => line.seq === seq) ?? null

/** The complaint's status in customer words' code (the Quality list carries the office status). */
export function complaintStateOfStatus(status: string): string {
  if (status === 'NEW') return 'RECEIVED'
  if (status === 'TRIAGED' || status === 'INVESTIGATING') return 'INVESTIGATING'
  return status
}

/**
 * Where a complaint is, in customer words (design rec Status "Where it is" for a complaint): Received · Being investigated ·
 * Answered · Closed — the day it reached us and the day we answered; a complaint closed without our letter skips Answered.
 */
export function complaintSteps(record: Pick<ComplaintRecord, 'status' | 'request' | 'progress'>, t: Translate, at: (iso: string) => string): MilestoneStep[] {
  const answered = record.progress.answeredAt
  const closed = record.status === 'CLOSED'
  const investigating = record.status === 'NEW' || record.status === 'TRIAGED' || record.status === 'INVESTIGATING'
  return [
    { id: 'RECEIVED', label: t('step.RECEIVED'), state: 'done', date: at(record.request.opened) },
    { id: 'INVESTIGATING', label: t('step.INVESTIGATING'), state: investigating ? 'current' : 'done', current: investigating },
    { id: 'ANSWERED', label: t('step.ANSWERED'), state: answered ? 'done' : closed ? 'skipped' : 'todo', date: answered ? at(answered) : null },
    { id: 'CLOSED', label: t('step.CLOSED'), state: closed ? 'done' : record.status === 'ANSWERED' ? 'current' : 'todo', current: record.status === 'ANSWERED' },
  ]
}

/** The request to send the goods of this return back, among what waits for the customer; null: none, or a colleague answers it. */
export const sendTaskOf = <Row extends { readonly kind: string; readonly href: string; readonly act: 'inline' | 'link'; readonly done?: unknown }>(groups: readonly { readonly rows: readonly Row[] }[], returnId: string): Row | null =>
  groups.flatMap((group) => group.rows).find((row) => row.kind === 'SEND_GOODS_BACK' && (row.act === 'inline' || !!row.done) && row.href.includes(`/ReturnAuthorisation/${returnId}`)) ?? null
