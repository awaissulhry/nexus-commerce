/**
 * FBA exceptions (FBA v3 FW-22; boards F35 FbaExceptionCards, F36 FbaExceptionWindow, F43 FbaExceptionPhone) — the pure
 * part. Framework-free: the tests import it in Node.
 *
 *   All exceptions   `?exceptions=all` on Today (F35 sits under the Today tab; Today's "All exceptions" link): every open
 *                    card with an exception, one per send, from GET /api/fba/inbound/automation/exceptions (`&code=` narrows
 *                    to one kind). Each card is Today's card (`todayModel.cardView`): the same words, meter and fixes.
 *   The window       `?exception=<proposalId>` over any FBA view (F36): GET …/automation/exceptions/:id — the card, its
 *                    proposal (lines, cartons, the plan), every limit check of its decision, "1 of 2" among the open ones.
 *                    Tabs Overview · Lines · Placement and carrier · Boxes · Limits; ▲ / ▼ walk the list it was opened from.
 *   Decide           the same call from a card and from the window (`useExceptionDecide`).
 *
 * Who may pick what is the fix's (`who`): OWNER fixes are held with why for anyone else, NEVER fixes are not offered,
 * a LATER fix is held in the server's words ("Pallets are off for this market: …", `todayModel.fixAction`). Nothing here changes an
 * Amazon FBA quantity.
 */
import { FBA_EXCEPTION_TITLES } from '@nexus/shared/fba-exceptions'

import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import { fbaBandTone, fbaBandWords, isFbaBand } from '../fbaBand'
import { STATUS_WORDS, packText, readProposal, type Proposal, type ProposalLine, type ProposalStatus } from '../proposals/proposalsModel'
import {
  checkLabel, checkValue, laterWords, type DecideContext, type TodayAnswer, type TodayCard, type TodayCheck, type TodayException,
  type TodayFix, type TodayOverride,
} from '../today/todayModel'

/* ── routes and the address ───────────────────────────────────────────────────────────────────── */

export const EXCEPTIONS_ROUTE = '/api/fba/inbound/automation/exceptions'
/** The window's read (F36). */
export const exceptionRoute = (proposalId: string) => `${EXCEPTIONS_ROUTE}/${encodeURIComponent(proposalId)}`
/** The list (F35): the open cards (PENDING, the server's default), newest first; `code` narrows to one kind. */
export const exceptionsListRoute = (code: string | null) => `${EXCEPTIONS_ROUTE}?limit=100${code ? `&code=${encodeURIComponent(code)}` : ''}`

/** `?exceptions=all`: Today shows every exception card (F35) instead of its sections. */
export const ALL_EXCEPTIONS_KEY = 'exceptions'
export const ALL_EXCEPTIONS_HREF = `${FBA_HOME}?${ALL_EXCEPTIONS_KEY}=all`
/** The list's own narrowing (`&code=EUR_PER_SEND`). */
export const EXCEPTION_CODE_KEY = 'code'

export const isAllExceptions = (query: string): boolean => new URLSearchParams(query).get(ALL_EXCEPTIONS_KEY) === 'all'
/** The kind the list is narrowed to, when it is one the engine knows. */
export function codeFilter(query: string): string | null {
  const code = new URLSearchParams(query).get(EXCEPTION_CODE_KEY)
  return code && Object.prototype.hasOwnProperty.call(FBA_EXCEPTION_TITLES, code) ? code : null
}

/** A card's name on the current page opens its window there (Today, All exceptions, any view): `exception=<id>` added. */
export function windowHref(query: string, proposalId: string): string {
  const next = new URLSearchParams(query)
  next.set('exception', proposalId)
  return `${FBA_HOME}?${next.toString()}`
}

/* ── the answers (apps/api/src/services/fba-automation/exceptions.service.ts) ─────────────────────── */

/** One exception as stored on the card (@nexus/shared/fba-exceptions `FbaException`): the fields read. */
export interface StoredException {
  code: string
  title: string
  pass: false | null
  state: 'STOP' | 'NEEDS_PERSON'
  override: TodayOverride
  words: string
  limit: number | null
  value: number | null
  skus: string[]
  fixes: TodayFix[]
  expiresAt: string | null
}

/** `FbaExceptionCardView`: a card in the list and in the window. */
export interface ExceptionCardRead {
  proposalId: string
  version: string
  ruleId: string
  ruleName: string | null
  market: string
  from: { id: string; code: string | null }
  runDay: string
  status: ProposalStatus | string
  skus: number
  units: number
  code: string | null
  title: string | null
  state: 'STOP' | 'NEEDS_PERSON' | null
  override: TodayOverride | null
  words: string | null
  fixes: TodayFix[]
  exceptions: StoredException[]
  optionExpiresAt: string | null
  exceptionAt: string | null
  decision: TodayException['decision']
}

export interface ExceptionList { cards: ExceptionCardRead[]; byCode: Record<string, number>; next: string | null }

export interface Cartons { boxes: number; kg: number | null; m3: number | null; heavyBoxes: number | null; pallets: number | null; problems: string[] }

/** `FbaExceptionWindow`. */
export interface ExceptionWindowRead {
  card: ExceptionCardRead
  proposal: Proposal | null
  cartons: Cartons | null
  limits: { decisionId: string | null; verdict: string | null; checks: TodayCheck[]; held: number; total: number }
  position: { index: number | null; of: number; prevId: string | null; nextId: string | null }
  comingLater: Record<string, string>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const override = (v: unknown): TodayOverride => (v === 'OWNER' || v === 'NEVER' ? v : 'ROLE')

/** The server's own sentence on a refusal, else its status. */
export function answerError(status: number | null, body: unknown, thing: string): string {
  if (status === 403) return `You may not see ${thing}.`
  if (status === 404) return 'This exception is not here: the proposal is gone or has no exception.'
  if (isRecord(body) && str(body.error)) return body.error as string
  return status ? `Nexus answered ${status}.` : 'No answer from the server.'
}

function readFix(raw: unknown): TodayFix | null {
  if (!isRecord(raw) || !str(raw.id) || !str(raw.words)) return null
  return {
    id: raw.id as string, kind: str(raw.kind) ?? 'OPEN', words: raw.words as string, effect: str(raw.effect) ?? '', who: override(raw.who),
    picked: raw.picked === true, insideLimits: typeof raw.insideLimits === 'boolean' ? raw.insideLimits : null, comesWith: str(raw.comesWith),
    ...(str(raw.page) ? { page: raw.page as string } : {}),
  }
}

function readStored(raw: unknown): StoredException | null {
  if (!isRecord(raw) || !str(raw.code)) return null
  return {
    code: raw.code as string, title: str(raw.title) ?? checkLabel(raw.code as string), pass: raw.pass === false ? false : null,
    state: raw.state === 'STOP' ? 'STOP' : 'NEEDS_PERSON', override: override(raw.override), words: str(raw.words) ?? '',
    limit: num(raw.limit), value: num(raw.value), skus: Array.isArray(raw.skus) ? raw.skus.filter((s): s is string => typeof s === 'string') : [],
    fixes: Array.isArray(raw.fixes) ? raw.fixes.map(readFix).filter((f): f is TodayFix => !!f) : [], expiresAt: str(raw.expiresAt),
  }
}

function readDecision(raw: unknown): TodayException['decision'] {
  if (!isRecord(raw) || !str(raw.fixId)) return null
  return { code: str(raw.code) ?? '', fixId: raw.fixId as string, words: str(raw.words) ?? '', by: str(raw.by) ?? '', at: str(raw.at) ?? '' }
}

export function readCard(raw: unknown): ExceptionCardRead | null {
  if (!isRecord(raw) || !str(raw.proposalId) || !str(raw.version)) return null
  const from = isRecord(raw.from) ? raw.from : {}
  const state = raw.state === 'STOP' || raw.state === 'NEEDS_PERSON' ? raw.state : null
  return {
    proposalId: raw.proposalId as string, version: raw.version as string, ruleId: str(raw.ruleId) ?? '', ruleName: str(raw.ruleName),
    market: str(raw.market) ?? '', from: { id: str(from.id) ?? '', code: str(from.code) }, runDay: str(raw.runDay) ?? '',
    status: str(raw.status) ?? 'PENDING', skus: num(raw.skus) ?? 0, units: num(raw.units) ?? 0,
    code: str(raw.code), title: str(raw.title), state, override: raw.override == null ? null : override(raw.override), words: str(raw.words),
    fixes: Array.isArray(raw.fixes) ? raw.fixes.map(readFix).filter((f): f is TodayFix => !!f) : [],
    exceptions: Array.isArray(raw.exceptions) ? raw.exceptions.map(readStored).filter((e): e is StoredException => !!e) : [],
    optionExpiresAt: str(raw.optionExpiresAt), exceptionAt: str(raw.exceptionAt), decision: readDecision(raw.decision),
  }
}

/** The list's answer; throws the server's sentence when it is not one (useGet keeps the last good list). */
export function readExceptionList(status: number, body: unknown): ExceptionList {
  const b = isRecord(body) && isRecord(body.data) ? body.data : body
  if (status < 200 || status >= 300 || !isRecord(b) || !Array.isArray(b.exceptions)) throw new Error(answerError(status, body, 'the FBA exceptions'))
  const byCode: Record<string, number> = {}
  if (isRecord(b.byCode)) for (const [k, v] of Object.entries(b.byCode)) if (num(v) !== null) byCode[k] = v as number
  return { cards: b.exceptions.map(readCard).filter((c): c is ExceptionCardRead => !!c), byCode, next: str(b.next) }
}

function readCheck(raw: unknown): TodayCheck | null {
  if (!isRecord(raw) || !str(raw.code)) return null
  return {
    code: raw.code as string, limit: num(raw.limit), value: num(raw.value), pass: typeof raw.pass === 'boolean' ? raw.pass : null,
    words: str(raw.words) ?? '', override: override(raw.override),
  }
}

function readCartons(raw: unknown): Cartons | null {
  if (!isRecord(raw) || num(raw.boxes) === null) return null
  return {
    boxes: raw.boxes as number, kg: num(raw.kg), m3: num(raw.m3), heavyBoxes: num(raw.heavyBoxes), pallets: num(raw.pallets),
    problems: Array.isArray(raw.problems) ? raw.problems.filter((p): p is string => typeof p === 'string') : [],
  }
}

/** The window's answer; throws the server's sentence when it is not one. */
export function readExceptionWindow(status: number, body: unknown): ExceptionWindowRead {
  const b = isRecord(body) && isRecord(body.data) ? body.data : body
  const card = isRecord(b) ? readCard(b.card) : null
  if (status < 200 || status >= 300 || !isRecord(b) || !card) throw new Error(answerError(status, body, 'this exception'))
  const limits = isRecord(b.limits) ? b.limits : {}
  const checks = Array.isArray(limits.checks) ? limits.checks.map(readCheck).filter((c): c is TodayCheck => !!c) : []
  const pos = isRecord(b.position) ? b.position : {}
  const later: Record<string, string> = {}
  if (isRecord(b.comingLater)) for (const [k, v] of Object.entries(b.comingLater)) if (str(v)) later[k] = v as string
  return {
    card,
    proposal: readProposal(b.proposal),
    cartons: isRecord(b.proposal) ? readCartons(b.proposal.cartons) : null,
    limits: {
      decisionId: str(limits.decisionId), verdict: str(limits.verdict), checks,
      held: num(limits.held) ?? checks.filter((c) => c.pass === true).length, total: num(limits.total) ?? checks.length,
    },
    position: { index: num(pos.index), of: num(pos.of) ?? 0, prevId: str(pos.prevId), nextId: str(pos.nextId) },
    comingLater: later,
  }
}

/* ── one card as Today draws it ───────────────────────────────────────────────────────────────── */

/** The limit check an exception came from (the chip and meter words are the check's). */
const CHECK_OF: Readonly<Record<string, string>> = { DATA_STALE: 'DATA_FRESH', AMAZON_FEE_NONZERO: 'AMAZON_FEE' }

/** The exceptions of a card as its failing checks (the list read has no checks: each exception is one). */
export const exceptionChecks = (exceptions: readonly StoredException[]): TodayCheck[] =>
  exceptions.map((e) => ({ code: CHECK_OF[e.code] ?? e.code, limit: e.limit, value: e.value, pass: e.pass, words: e.words, override: e.override }))

/**
 * A card of the exceptions read in Today's shape, so it is drawn and decided as Today's (`cardView`, `decideBody`).
 * `more`: what the read knows beyond the card (the window: the checks, the boxes, the plan).
 */
export function asTodayCard(c: ExceptionCardRead, more: Partial<Pick<TodayCard, 'failing' | 'held' | 'total' | 'boxes' | 'planId' | 'decisionId'>> = {}): TodayCard {
  const primary = c.exceptions.find((e) => e.code === c.code)
  return {
    proposalId: c.proposalId, decisionId: more.decisionId ?? '', ruleId: c.ruleId, ruleName: c.ruleName, market: c.market, from: c.from,
    runDay: c.runDay, skus: c.skus, units: c.units, boxes: more.boxes ?? null, carrier: null,
    verdict: c.state === 'STOP' ? 'STOP' : 'NEEDS_PERSON', level: '',
    failing: more.failing ?? exceptionChecks(c.exceptions), held: more.held ?? 0, total: more.total ?? 0,
    words: c.words ?? primary?.words ?? '', estimateCents: null, optionExpiresAt: c.optionExpiresAt,
    planId: more.planId ?? null, voidableUntil: null, decidedAt: c.exceptionAt ?? '',
    exception: {
      code: c.code, title: c.title, state: c.state, override: c.override, words: c.words, fixes: c.fixes,
      exceptions: c.exceptions.map((e) => ({ code: e.code, title: e.title, state: e.state, words: e.words })),
      version: c.version, decision: c.decision, exceptionAt: c.exceptionAt,
    },
  }
}

/** The list's cards: Today's own card when Today has it (its checks, boxes, carrier and plan), else the list's. */
export function listCards(list: ExceptionList, today: TodayAnswer | null): TodayCard[] {
  const ofToday = new Map((today?.needsYou.cards ?? []).map((c) => [c.proposalId, c]))
  return list.cards.map((c) => {
    const t = ofToday.get(c.proposalId)
    // Today's card is as read with Today; the list may be newer (a decision): the version and decision follow the list.
    return t ? { ...t, exception: { ...t.exception, version: c.version, decision: c.decision } } : asTodayCard(c)
  })
}

/** Who may decide, from Today's read; while it is not read, every decide waits for it. */
export function decideContext(heldReason: string | null, today: TodayAnswer | null): DecideContext {
  if (today) return { heldReason, viewer: today.viewer }
  return { heldReason: heldReason ?? 'Reading who may decide…', viewer: { mayEditLimits: false, mayDecide: false, mayStop: false } }
}

/** "14 cards · one per send · 9 stopped by a limit · 5 wait for a fact" (the list's line). */
export function listWords(cards: readonly TodayCard[]): string {
  if (cards.length === 0) return 'No send needs you: every limit held.'
  const stopped = cards.filter((c) => c.verdict === 'STOP').length
  const open = cards.length - stopped
  return [`${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`, stopped ? `${stopped} stopped by a limit` : null, open ? `${open} wait for a person` : null].filter(Boolean).join(' · ')
}

/* ── the window ───────────────────────────────────────────────────────────────────────────────── */

export const WINDOW_TAB_IDS = ['overview', 'lines', 'carrier', 'boxes', 'limits'] as const
export type WindowTab = (typeof WINDOW_TAB_IDS)[number]

export interface CheckChip { code: string; label: string; state: 'ok' | 'fail' | 'open' }
export interface LimitRow { code: string; label: string; value: string; limit: string; state: 'Held' | 'Stopped' | 'Not known'; who: string }
export interface LineRow { sku: string; name: string; supply: string | null; supplyTone: 'danger' | 'warning' | 'success' | 'neutral'; pack: string; units: number; out: string | null }

export const WHO_WORDS: Readonly<Record<TodayOverride, string>> = { OWNER: 'The Owner', ROLE: 'Anyone with the FBA role', NEVER: 'Nobody' }

const STATUS_HERE = (status: string): string => (status === 'PENDING' ? 'Needs you' : STATUS_WORDS[status as ProposalStatus] ?? status)

/** Every limit of the decision as a chip (F36: the one that stopped it red, the held ones ticked, unknown amber). */
export function checkChips(checks: readonly TodayCheck[]): CheckChip[] {
  return checks.map((c) => ({ code: c.code, label: checkLabel(c.code), state: c.pass === true ? 'ok' : c.pass === false ? 'fail' : 'open' }))
}

/** A held fix's line: its effect, then why it is held. The server's effect may already end with that why: said once. */
export function fixWords(effect: string, held: string | null): string {
  if (!held) return effect
  const [why, ...rest] = held.split('. ')
  return effect.toLowerCase().includes(why.toLowerCase().replace(/\.$/, '')) ? `${effect.replace(/\.$/, '')}. ${rest.join('. ')}`.trim() : `${effect} · ${held}`
}

/** "Every other limit held." / "7 of 9 limits held." / why none was checked. */
export function checksNote(w: Pick<ExceptionWindowRead, 'limits'>): string {
  const { held, total } = w.limits
  if (total === 0) return 'The limits were not checked for this send: every one counts as not known.'
  if (held === total - 1) return 'Every other limit held.'
  return `${held} of ${total} limits held.`
}

export function limitRows(checks: readonly TodayCheck[]): LimitRow[] {
  return checks.map((c) => ({
    code: c.code, label: checkLabel(c.code),
    value: c.value === null ? '—' : checkValue(c.code, c.value), limit: c.limit === null ? '—' : checkValue(c.code, c.limit),
    state: c.pass === true ? 'Held' : c.pass === false ? 'Stopped' : 'Not known', who: WHO_WORDS[c.override],
  }))
}

export function lineRows(p: Proposal | null): LineRow[] {
  if (!p) return []
  return p.lines.map((l: ProposalLine) => {
    const band = l.snapshot?.band ?? null
    const cover = l.snapshot?.cover ?? null
    return {
      sku: l.sku, name: l.name ?? l.sku,
      supply: band && isFbaBand(band) ? `${fbaBandWords(band)}${cover !== null ? ` · FBA ${Math.round(cover)} d` : ''}` : cover !== null ? `FBA ${Math.round(cover)} d` : null,
      supplyTone: band && isFbaBand(band) ? fbaBandTone(band) : 'neutral',
      pack: packText(l) || '—', units: l.units,
      out: l.skipped ? (l.skipReason ? `Left out: ${l.skipReason}` : 'Left out') : null,
    }
  })
}

export interface WindowView {
  /** "Needs you · stopped by € per send · plan made" (the options' end is a live countdown next to it). */
  subtitle: string
  chips: CheckChip[]
  note: string
  /** The other exceptions of the send ("Also: Hazmat · No case pack"). */
  also: string[]
  lines: LineRow[]
  linesTitle: string
  tabs: Array<{ id: WindowTab; label: string; count?: number }>
  /** Amazon's placement and carrier options: the server's reason when they come later, else null. */
  optionsLater: string | null
  cartons: Cartons | null
  limits: LimitRow[]
  planId: string | null
}

export function windowView(w: ExceptionWindowRead): WindowView {
  const c = w.card
  const active = (w.proposal?.lines ?? []).filter((l) => !l.skipped && l.units > 0)
  const boxes = w.cartons?.boxes ?? null
  const units = active.reduce((n, l) => n + l.units, 0) || c.units
  const planId = w.proposal?.planId ?? null
  const subtitle = [
    STATUS_HERE(String(c.status)),
    c.title ? (c.state === 'STOP' ? `stopped by ${c.title}` : `waits for a person: ${c.title}`) : null,
    planId ? 'Amazon quoted the send' : null,
  ].filter(Boolean).join(' · ')
  const optionsLater = w.comingLater.carrierOptions ? laterWords(w.comingLater.carrierOptions) : null
  return {
    subtitle,
    chips: checkChips(w.limits.checks),
    note: checksNote(w),
    also: c.exceptions.filter((e) => e.code !== c.code).map((e) => e.title),
    lines: lineRows(w.proposal),
    linesTitle: `Lines · ${units.toLocaleString('en-GB')} u${boxes !== null ? ` in ${boxes} ${boxes === 1 ? 'box' : 'boxes'}` : ''}`,
    tabs: [
      { id: 'overview', label: 'Overview' },
      { id: 'lines', label: 'Lines', count: active.length || c.skus },
      { id: 'carrier', label: 'Placement and carrier' },
      { id: 'boxes', label: 'Boxes', ...(boxes !== null ? { count: boxes } : {}) },
      { id: 'limits', label: 'Limits' },
    ],
    optionsLater,
    cartons: w.cartons,
    limits: limitRows(w.limits.checks),
    planId,
  }
}

/** The window's card in Today's shape: the decision's checks, the boxes and the plan (Book needs Amazon's quote). */
export function windowCard(w: ExceptionWindowRead, today: TodayAnswer | null): TodayCard {
  const t = today?.needsYou.cards.find((c) => c.proposalId === w.card.proposalId)
  const failing = w.limits.checks.length ? w.limits.checks.filter((c) => c.pass !== true) : undefined
  const base = asTodayCard(w.card, {
    failing, held: w.limits.held, total: w.limits.total, boxes: w.cartons?.boxes ?? null,
    planId: w.proposal?.planId ?? t?.planId ?? null, decisionId: w.limits.decisionId ?? '',
  })
  // Today knows the carrier and the quoted € (FB-17); the window's read is the newer card.
  return t ? { ...base, carrier: t.carrier, estimateCents: t.estimateCents, voidableUntil: t.voidableUntil ?? null } : base
}

/** The fix the footer's primary button and Enter do: Nexus's pick when it may be pressed, else the first that may. */
export function defaultFixId(fixes: ReadonlyArray<{ id: string; primary: boolean; action: { kind: string } }>): string | null {
  const usable = (f: { action: { kind: string } }) => f.action.kind === 'decide' || f.action.kind === 'book' || f.action.kind === 'link'
  return (fixes.find((f) => f.primary && usable(f)) ?? fixes.find(usable) ?? fixes[0])?.id ?? null
}

/** The skip fix the footer offers on its left ("Skip today"), when the card has one. */
export const skipFixId = (fixes: ReadonlyArray<{ id: string }>): string | null => fixes.find((f) => f.id === 'SKIP_TODAY')?.id ?? null

/**
 * ▲ / ▼ in the window: the list it was opened from (All exceptions: the cards shown), else the open cards around it
 * as the server counts them ("Needs you · 1 of 2"); a decided or expired card alone has no neighbours.
 */
export function windowNav(current: string, position: ExceptionWindowRead['position'] | null, listIds: readonly string[] | null): { ids: string[]; offset: number; total: number; listLabel: string | null } {
  if (listIds && listIds.includes(current)) return { ids: [...listIds], offset: 0, total: listIds.length, listLabel: 'All exceptions' }
  if (position && position.index !== null) {
    const ids = [position.prevId, current, position.nextId].filter((id): id is string => !!id)
    return { ids, offset: position.index - 1 - (position.prevId ? 1 : 0), total: position.of, listLabel: 'Needs you' }
  }
  return { ids: [current], offset: 0, total: 1, listLabel: null }
}
