/**
 * FBA home › Proposals (`?view=proposals`, `?proposal=<id>` = the open card) — the pure part. Spec P2 §B1–B2; boards
 * F01FbaAutoHome (+Phone) and F05FbaDraftReview (+Phone: the states of one card — edit quantities, the skip menu, approved,
 * a line refused). Framework-free: the tests import it in Node.
 *
 * Reads (all real): GET /api/fba/inbound/automation (cover bands), GET …/automation/runs (the run line),
 * GET …/automation/proposals?status= (cards + counts), GET …/automation/proposals/:id (a card with its snapshot: inputs,
 * result, steps), GET /api/fba/inbound/plans?view=drafts (the open draft a card adds to).
 * Writes: PATCH …/proposals/:id (Edit quantities, not keyed), POST …/:id/approve|skip|undo (Idempotency-Key, sendCommand);
 * approve takes { newDraft: true }, skip takes { snooze: true } (the snoozed SKUs and their list: `snoozeModel.ts`).
 * Every number on a card is the run's stored number (the snapshot), never today's: the card says so.
 * FW-13 (board X12): a line carries the run's cap reason (FB-13a `lines[].cap`); a line own stock left at 0 is on the card
 * as "waits for own stock" — shown with its reason and refill, never counted in the totals, never edited or approved.
 */
import type { RunwayBand } from '@/design-system/charts/runway'
import type { StageSegment } from '@/design-system/charts/stage-bar'
import type { WaterfallStep } from '@/design-system/charts/waterfall'
import type { Tone } from '@/design-system/primitives'
import { fbaCapDay, type FbaCapCode } from '@nexus/shared/fba-cap-reason'

import { FBA_BAND_LEVELS, FBA_BAND_LEVEL_STAGE, FBA_BAND_LEVEL_WORDS, fbaBandLevelCounts, fbaBandRank, fbaBandTone, fbaBandWords, fbaRunwayZones, lowOrCriticalWords, type FbaBand } from '../fbaBand'
import { needWaterfall } from '../fbaWaterfall'

/* ── shapes (the server's, only the fields read) ──────────────────────────────────────────────── */

/** A band as the server answers it; on screen the one ladder (`fbaBand.ts`: HIGH and REORDER say Low). */
export type Band = FbaBand
export const BANDS: readonly Band[] = ['CRITICAL', 'HIGH', 'REORDER', 'OK']
export type ProposalStatus = 'PENDING' | 'OBSERVED' | 'APPROVED' | 'SKIPPED' | 'EXPIRED'

export interface CaseCount { unitsPerCase: number; cases: number }
export interface SnapshotSettings { packMode?: string; rounding?: string; daysToAmazon: number; safetyDays: number; targetCoverDays: number; keepBackDays?: number }
export interface AmazonSays { qty: number | null; asOf: string | null }
export interface LineSnapshot {
  band: Band | null
  cover: number | null
  need: number
  ours: number | null
  decision: string
  reason: string | null
  speed: number | null
  fbaAvailable: number | null
  fbaInTransit: number | null
  inOpenPlansOrDrafts: number | null
  warehouseFree: number | null
  keepBack: number | null
  limitedBy: 'WAREHOUSE' | 'CASES' | null
  settings: SnapshotSettings | null
  amazonSays: AmazonSays | null
  steps: string[]
}
/** Why the run sent less than the need (FB-13a, stored with the line at the run). */
export interface LineCap {
  cappedTo: number
  need: number
  reasons: Array<{ code: FbaCapCode | string; units: number; words: string }>
  /** The open PO / inbound that refills the own warehouse; null when none does. */
  refill: { poId: string | null; poNumber: string | null; inboundId: string | null; eta: string | null; units: number; words: string } | null
}
export interface ProposalLine {
  productId: string
  sku: string
  name: string | null
  imageUrl: string | null
  cases: CaseCount[]
  looseUnits: number
  units: number
  proposedUnits: number
  skipped: boolean
  skipReason: string | null
  editReason: string | null
  editedBy: string | null
  inDraft: boolean
  refused: string | null
  /** The skip snoozed this SKU, and it still sleeps: until then no run suggests it. */
  snoozedUntil: string | null
  snapshot: LineSnapshot | null
  cap: LineCap | null
}
export interface Proposal {
  id: string
  ruleId: string
  ruleName: string | null
  runId: string | null
  market: string
  fromCode: string
  runDay: string
  status: ProposalStatus
  units: number
  skus: number
  worstBand: Band | null
  lines: ProposalLine[]
  planId: string | null
  /** The open draft that Approve adds to and how many older ones are open too; null = none is open; undefined = an older server. */
  goesInto?: { id: string; name: string; skus: number; units: number; older: number } | null
  /** Who decided it, by name; null = the person has none (never an e-mail). */
  decidedByName: string | null
  decidedAt: string | null
  skipReason: string | null
  expiresAt: string | null
  createdAt: string
}
export interface ProposalList { proposals: Proposal[]; counts: Record<ProposalStatus, number> }
export interface OpenDraft { id: string; name: string; fromCode: string; market: string; skus: number; units: number }
export interface RunRow {
  id: string
  ruleId: string
  ruleName: string | null
  level: string
  runDay: string
  status: string
  skipReason: string | null
  startedAt: string | null
  /** `snoozed` SKUs are in `skipped` too; `snoozedOut` = those that Amazon had none of. */
  counts: { looked: number; proposals: number; skipped: number; inDraft: number; units: number; snoozed: number; snoozedOut: number }
}
export interface AutomationRead {
  bands: Record<Band, number> | null
  rules: Array<{ id: string; name: string; level: string }>
  /** The level in force (the business switch under the server switch); null when the answer has none. */
  level: string | null
  kill: boolean
}

/* ── readers ──────────────────────────────────────────────────────────────────────────────────── */

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const band = (v: unknown): Band | null => ((BANDS as readonly unknown[]).includes(v) ? (v as Band) : null)
const STATUSES: readonly ProposalStatus[] = ['PENDING', 'OBSERVED', 'APPROVED', 'SKIPPED', 'EXPIRED']

function readSnapshot(raw: unknown): LineSnapshot | null {
  if (!isRecord(raw)) return null
  const inputs = isRecord(raw.inputs) ? raw.inputs : {}
  const result = isRecord(raw.result) ? raw.result : {}
  const st = isRecord(inputs.settings) ? inputs.settings : null
  const says = isRecord(inputs.amazonSays) ? inputs.amazonSays : null
  const lim = result.limitedBy
  return {
    band: band(raw.band) ?? band(result.band),
    cover: num(raw.cover) ?? num(result.fbaCover),
    need: num(raw.need) ?? num(result.need) ?? 0,
    ours: num(raw.ours),
    decision: str(raw.decision) ?? '',
    reason: str(raw.reason),
    speed: num(result.speed) ?? num(inputs.speed),
    fbaAvailable: num(result.fbaAvailable) ?? num(inputs.fbaAvailable),
    fbaInTransit: num(result.fbaInTransit),
    inOpenPlansOrDrafts: num(result.inOpenPlansOrDrafts),
    warehouseFree: num(result.warehouseFree),
    keepBack: num(result.keepBack),
    limitedBy: lim === 'WAREHOUSE' || lim === 'CASES' ? lim : null,
    settings: st && num(st.daysToAmazon) != null && num(st.safetyDays) != null && num(st.targetCoverDays) != null
      ? { packMode: str(st.packMode) ?? undefined, rounding: str(st.rounding) ?? undefined, daysToAmazon: st.daysToAmazon as number, safetyDays: st.safetyDays as number, targetCoverDays: st.targetCoverDays as number, keepBackDays: num(st.keepBackDays) ?? undefined }
      : null,
    amazonSays: says ? { qty: num(says.qty), asOf: str(says.asOf) } : null,
    steps: Array.isArray(raw.steps) ? raw.steps.filter((s): s is string => typeof s === 'string') : [],
  }
}

function readCap(raw: unknown): LineCap | null {
  if (!isRecord(raw) || num(raw.cappedTo) == null || num(raw.need) == null) return null
  const reasons = Array.isArray(raw.reasons)
    ? raw.reasons.filter(isRecord).flatMap((r) => (str(r.code) && str(r.words) ? [{ code: r.code as string, units: num(r.units) ?? 0, words: r.words as string }] : []))
    : []
  const f = isRecord(raw.refill) ? raw.refill : null
  return {
    cappedTo: raw.cappedTo as number, need: raw.need as number, reasons,
    refill: f ? { poId: str(f.poId), poNumber: str(f.poNumber), inboundId: str(f.inboundId), eta: str(f.eta), units: num(f.units) ?? 0, words: str(f.words) ?? '' } : null,
  }
}

function readLine(raw: unknown): ProposalLine | null {
  if (!isRecord(raw) || typeof raw.productId !== 'string' || typeof raw.sku !== 'string') return null
  const cases = Array.isArray(raw.cases)
    ? raw.cases.filter(isRecord).map((c) => ({ unitsPerCase: num(c.unitsPerCase) ?? 0, cases: num(c.cases) ?? 0 })).filter((c) => c.unitsPerCase > 0 && c.cases > 0)
    : []
  const units = num(raw.units) ?? 0
  return {
    productId: raw.productId, sku: raw.sku, name: str(raw.name), imageUrl: str(raw.imageUrl), cases,
    looseUnits: num(raw.looseUnits) ?? 0, units, proposedUnits: num(raw.proposedUnits) ?? units,
    skipped: raw.skipped === true, skipReason: str(raw.skipReason), editReason: str(raw.editReason), editedBy: str(raw.editedBy),
    inDraft: raw.inDraft === true, refused: str(raw.refused), snoozedUntil: str(raw.snoozedUntil), snapshot: readSnapshot(raw.snapshot), cap: readCap(raw.cap),
  }
}

const draftNameOf = (name: unknown, id: string): string => (str(name) ?? '').trim() || `Plan #${id.slice(-6)}`

export function readProposal(raw: unknown): Proposal | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  const status = (STATUSES as readonly unknown[]).includes(raw.status) ? (raw.status as ProposalStatus) : null
  if (!status) return null
  const from = isRecord(raw.from) ? raw.from : {}
  const into = isRecord(raw.goesInto) && typeof raw.goesInto.id === 'string' ? raw.goesInto : null
  return {
    id: raw.id, ruleId: str(raw.ruleId) ?? '', ruleName: str(raw.ruleName), runId: str(raw.runId), market: str(raw.market) ?? '',
    fromCode: str(from.code) ?? str(from.id) ?? '', runDay: str(raw.runDay) ?? '', status, units: num(raw.units) ?? 0,
    skus: num(raw.skus) ?? 0, worstBand: band(raw.worstBand),
    lines: Array.isArray(raw.lines) ? raw.lines.map(readLine).filter((l): l is ProposalLine => !!l) : [],
    ...(raw.goesInto === undefined ? {} : { goesInto: into && { id: into.id as string, name: draftNameOf(into.name, into.id as string), skus: num(into.skus) ?? 0, units: num(into.units) ?? 0, older: num(into.older) ?? 0 } }),
    planId: str(raw.planId), decidedByName: str(raw.decidedByName), decidedAt: str(raw.decidedAt), skipReason: str(raw.skipReason),
    expiresAt: str(raw.expiresAt), createdAt: str(raw.createdAt) ?? '',
  }
}

export function readProposalList(status: number, body: unknown): ProposalList | null {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.proposals)) return null
  const c = isRecord(body.counts) ? body.counts : {}
  const counts = Object.fromEntries(STATUSES.map((s) => [s, num(c[s]) ?? 0])) as Record<ProposalStatus, number>
  return { proposals: body.proposals.map(readProposal).filter((p): p is Proposal => !!p), counts }
}

export function readOpenDrafts(status: number, body: unknown): OpenDraft[] | null {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.plans)) return null
  return body.plans.filter(isRecord).filter((p) => p.status === 'DRAFT' && typeof p.id === 'string').map((p) => {
    const from = isRecord(p.from) ? p.from : {}
    return {
      id: p.id as string, name: draftNameOf(p.name, p.id as string),
      fromCode: str(from.code) ?? '', market: str(p.market) ?? '', skus: num(p.skus) ?? 0, units: num(p.units) ?? 0,
    }
  })
}

export function readRuns(status: number, body: unknown): RunRow[] | null {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.runs)) return null
  return body.runs.filter(isRecord).map((r) => {
    const c = isRecord(r.counts) ? r.counts : {}
    return {
      id: String(r.id), ruleId: str(r.ruleId) ?? '', ruleName: str(r.ruleName), level: str(r.level) ?? '', runDay: str(r.runDay) ?? '',
      status: str(r.status) ?? '', skipReason: str(r.skipReason), startedAt: str(r.startedAt),
      counts: { looked: num(c.looked) ?? 0, proposals: num(c.proposals) ?? 0, skipped: num(c.skipped) ?? 0, inDraft: num(c.inDraft) ?? 0, units: num(c.units) ?? 0, snoozed: num(c.snoozed) ?? 0, snoozedOut: num(c.snoozedOut) ?? 0 },
    }
  })
}

export function readAutomation(status: number, body: unknown): AutomationRead | null {
  if (status < 200 || status >= 300 || !isRecord(body)) return null
  const b = isRecord(body.bands) ? body.bands : null
  return {
    bands: b ? (Object.fromEntries(BANDS.map((k) => [k, num(b[k]) ?? 0])) as Record<Band, number>) : null,
    rules: Array.isArray(body.rules) ? body.rules.filter(isRecord).map((r) => ({ id: String(r.id), name: str(r.name) ?? '', level: str(r.level) ?? 'OFF' })) : [],
    level: str(body.level),
    kill: body.kill === true,
  }
}

/** The level notice over the cards: Off or the kill switch say no run makes new proposals; null while the level runs. */
export function levelNotice(a: Pick<AutomationRead, 'level' | 'kill'> | null): { title: string; text: string } | null {
  if (!a) return null
  if (a.kill) return { title: COPY.killOn, text: COPY.killOnWhy }
  if (a.level === 'OFF') return { title: COPY.levelOff, text: COPY.levelOffWhy }
  return null
}

/** The error words of a refused write (`{ ok: false, error }`), else a fallback. */
export function errorWords(body: unknown, fallback: string): string {
  return isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error : fallback
}

/* ── routes ───────────────────────────────────────────────────────────────────────────────────── */

const enc = encodeURIComponent
export const PROPOSAL_ROUTES = {
  automation: '/api/fba/inbound/automation',
  runs: '/api/fba/inbound/automation/runs?limit=30',
  list: (status: ProposalStatus) => `/api/fba/inbound/automation/proposals?status=${status}&limit=100`,
  one: (id: string) => `/api/fba/inbound/automation/proposals/${enc(id)}`,
  drafts: '/api/fba/inbound/plans?view=drafts&limit=100',
  test: (ruleId: string) => `/api/fba/inbound/automation/rules/${enc(ruleId)}/test`,
} as const
/** What a press on a card asks for. "Approve into a new draft" and "Skip and snooze" are other requests than Approve and Skip,
 *  so each has a key of its own. */
export type ProposalVerb = 'approve' | 'approve-new' | 'skip' | 'snooze' | 'undo'
/** One key slot per intent and card (`commandKeyFor`). */
export const proposalSlot = (verb: ProposalVerb, id: string): string => `fba-proposal-${verb}:${id}`

/* ── words ────────────────────────────────────────────────────────────────────────────────────── */

const n = (v: number) => Math.round(v).toLocaleString('en-GB')
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`

export const STATUS_WORDS: Record<ProposalStatus, string> = { PENDING: 'Pending', OBSERVED: 'Watch only', APPROVED: 'Approved', SKIPPED: 'Skipped', EXPIRED: 'Expired' }
export const STATUS_TONE: Record<ProposalStatus, Tone> = { PENDING: 'info', OBSERVED: 'neutral', APPROVED: 'success', SKIPPED: 'neutral', EXPIRED: 'neutral' }

export const COPY = {
  label: 'Proposals',
  why: 'Why? Run log',
  whyPhone: 'Why?',
  test: 'Test on today\'s data',
  testing: 'Testing…',
  bandsTitle: 'Cover at Amazon, every SKU in a rule',
  worst: 'worst',
  approve: (units: number) => `Approve → draft · ${n(units)} units`,
  approveShort: (units: number) => `Approve → draft · ${n(units)}`,
  approvePhone: (units: number) => `Approve · ${n(units)}`,
  approveObserved: 'Approve',
  observedHeld: 'This rule is on Watch: it only shows what it would propose. Switch the rule to Propose in Rules to approve.',
  skip: 'Skip',
  edit: 'Edit quantities',
  cancelEdits: 'Cancel edits',
  resetOurs: 'Reset to ours',
  newDraftInstead: 'Approve into a new draft instead',
  newDraftTitle: (draft: string) => `The units go into a new draft. ${draft} stays as it is.`,
  snooze: (skus: number) => `Skip and snooze ${skus === 1 ? 'this SKU' : 'these SKUs'} 7 days…`,
  snoozeWhy: 'No run suggests a send for them until then',
  snoozeWhyOne: 'No run suggests a send for it until then',
  skipReasons: ['Enough at Amazon', 'Stock needed for our own shop', 'Product is ending', 'Wrong data'] as const,
  other: 'Other…',
  otherAsk: 'Say why in a few words',
  skipLine: (sku: string) => `Take ${sku} out (skip this SKU)`,
  editReasons: ['Too much', 'Too little', 'Promo ends', 'Other'] as const,
  whyEdit: (units: number, ours: number) => `Why ${n(units)} instead of ${n(ours)}?`,
  reasonNeeded: 'Say why for every changed line first (a chip, or Other and a few words).',
  showMaths: 'Show the maths',
  storedNote: (when: string) => `Stored with the run of ${when}: these are the numbers the run used, not today's.`,
  noSnapshot: 'The run stored no maths for this line (it was carried from an earlier proposal).',
  moreSkus: (k: number) => `${plural(k, 'more SKU')}`,
  fewerSkus: 'Show fewer',
  whyUnits: (units: number) => `Why ${n(units)}?`,
  open: 'Open the draft',
  undo: 'Undo',
  empty: 'No proposals today',
  emptyWhy: 'The daily run proposes a draft when a SKU in a rule falls to its reorder point. None did.',
  openRunLog: 'Open the run log',
  /** The failed read's thing (`_ui/ReadError`: "Could not read the proposals"). */
  readThing: 'the proposals',
  levelOff: 'Automation is off for this business',
  levelOffWhy: 'No run makes new proposals while the level is Off. A card already here can still be approved or skipped.',
  killOn: 'The FBA automation is stopped',
  killOnWhy: 'The kill switch is on: no run makes new proposals. A card already here can still be approved or skipped.',
  openSettings: 'Open FBA settings',
  noRun: 'No run yet: the daily run has not run for any rule.',
  footnote: 'One card per rule, From warehouse and market. Approve makes or adds to a DRAFT only.',
  footnotePhone: 'Approve makes a draft only.',
  keysLabel: 'Keys',
  keys: [
    { keyLabel: 'J / K', label: 'Next / previous card' },
    { keyLabel: 'A', label: 'Approve the open card' },
    { keyLabel: 'E', label: 'Edit quantities' },
    { keyLabel: 'X', label: 'Skip (choose a reason)' },
  ],
  amazonNotRead: 'Amazon says: not read',
  capped: 'Capped',
  cappedOwn: 'Capped · own stock 0',
  waitsOwn: (k: number) => `${plural(k, 'SKU')} ${k === 1 ? 'waits' : 'wait'} for own stock`,
  waitTitle: (name: string) => `${name} waits for own stock.`,
  waitTail: 'The run re-checks this SKU when it is received and adds it to this card; you approve as usual. Nothing is sent before that.',
  waitTailNoRefill: 'No open PO or inbound refills it yet: the run proposes it again once own stock is free.',
  supplyStory: 'Supply story',
} as const

/** "14 Dec 06:30" in the business's time zone. */
export function whenText(iso: string | null, timeZone: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
  return `${day} ${time}`
}

/** "IT-MAIN → Amazon IT". */
export const cardTitle = (p: Pick<Proposal, 'fromCode' | 'market'>): string => `${p.fromCode} → Amazon ${p.market}`

export const activeLines = (p: Pick<Proposal, 'lines'>): ProposalLine[] => p.lines.filter((l) => !l.skipped && l.units > 0)

const OWN_CODES = new Set(['OWN_STOCK', 'OWN_FLOOR'])
/** A 0-unit line own stock (or the own floor) holds back (X12): shown with its reason, never in totals, edits or approve. */
export const isWaiting = (l: Pick<ProposalLine, 'skipped' | 'units' | 'cap'>): boolean =>
  !l.skipped && l.units <= 0 && !!l.cap && l.cap.reasons.some((r) => OWN_CODES.has(r.code))
export const waitingLines = (p: Pick<Proposal, 'lines'>): ProposalLine[] => p.lines.filter(isWaiting)

/** The card's table: the lines that send and the ones that wait, worst band first (the server's order within a band). */
export function tableLines(p: Pick<Proposal, 'lines'>): ProposalLine[] {
  const shown = p.lines.filter((l) => (!l.skipped && l.units > 0) || isWaiting(l))
  const rank = (l: ProposalLine) => fbaBandRank(l.snapshot?.band ?? 'OK')
  return shown.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l)
}

/** "1 SKU waits for own stock" over the card (amber); null when none waits. */
export function waitsWords(p: Pick<Proposal, 'lines'>): string | null {
  const k = waitingLines(p).length
  return k ? COPY.waitsOwn(k) : null
}

/** The amber line above the table: whose send waits, why (the run's stored words, with the refill) and what happens next. */
export function waitNotice(line: ProposalLine): { title: string; words: string } {
  const own = line.cap?.reasons.filter((r) => OWN_CODES.has(r.code)) ?? []
  const why = own.map((r) => r.words).join(' ')
  return { title: COPY.waitTitle(line.name ?? line.sku), words: `${why}${why ? ' ' : ''}${line.cap?.refill ? COPY.waitTail : COPY.waitTailNoRefill}` }
}

/** The waiting line's Ours words: "0 now · re-check 18 Dec" (the refill's date), else "0 now". */
export function waitOursWords(line: Pick<ProposalLine, 'cap'>): string {
  const eta = line.cap?.refill?.eta
  return eta ? `0 now · re-check ${fbaCapDay(eta)}` : '0 now'
}

/** The Ours cell's pill: a waiting line "Capped · own stock 0", a cut line "Capped" (the reasons as its title). */
export function capPill(line: ProposalLine): { label: string; title: string | undefined } | null {
  const title = line.cap?.reasons.map((r) => r.words).join(' ') || undefined
  if (isWaiting(line)) return { label: COPY.cappedOwn, title }
  if (line.units > 0 && (line.cap || line.snapshot?.limitedBy === 'WAREHOUSE')) return { label: COPY.capped, title }
  return null
}

/** "4 × 24" / "3 loose" / "1 × 24 + 2 loose". */
export function packText(line: Pick<ProposalLine, 'cases' | 'looseUnits'>): string {
  const parts = line.cases.map((c) => `${n(c.cases)} × ${n(c.unitsPerCase)}`)
  if (line.looseUnits > 0) parts.push(`${n(line.looseUnits)} loose`)
  return parts.join(' + ')
}

/** The card's second line: `Rule "…" · 4 SKUs · 204 units · 13 cases · run 14 Dec 06:30` (only what the server sent). */
export function cardSubline(p: Proposal, timeZone: string, phone = false): string {
  const lines = activeLines(p)
  const cases = lines.reduce((a, l) => a + l.cases.reduce((b, c) => b + c.cases, 0), 0)
  const parts = [
    ...(phone || !p.ruleName ? [] : [`Rule "${p.ruleName}"`]),
    plural(p.skus, 'SKU'),
    `${n(p.units)} units${waitingLines(p).length ? ' now' : ''}`,
    ...(cases > 0 ? [plural(cases, 'case')] : []),
    ...(phone ? [] : [`run ${whenText(p.createdAt, timeZone)}`]),
  ]
  return parts.join(' · ')
}

/** The Watch card's line: `Rule "…" is on Watch · 1 SKU · would propose 22 units`. */
export function observedSubline(p: Proposal): string {
  return `${p.ruleName ? `Rule "${p.ruleName}" is on Watch · ` : ''}${plural(p.skus, 'SKU')} · would propose ${n(p.units)} units`
}

/** The open draft this card's Approve adds to: the server says which one (`goesInto`, the newest of this From → To). */
export function draftFor(p: Pick<Proposal, 'fromCode' | 'market' | 'goesInto'>, drafts: readonly OpenDraft[] | null): OpenDraft | null {
  if (p.goesInto !== undefined) return p.goesInto && { id: p.goesInto.id, name: p.goesInto.name, fromCode: p.fromCode, market: p.market, skus: p.goesInto.skus, units: p.goesInto.units }
  return drafts?.find((d) => d.fromCode === p.fromCode && d.market === p.market) ?? null
}

/** "Approve adds these lines to the open one: Draft …"; with several open: to the newest one; with none: it makes one. */
export function approveLine(p: Proposal, draft: OpenDraft | null): { lead: string; draftName: string | null; tail: string } {
  const send = 'Nothing goes to Amazon until a person presses Send there.'
  const older = p.goesInto?.older ?? 0
  if (draft && older) return { lead: `${n(older + 1)} drafts are open for ${cardTitle(p)}. Approve adds these lines to the newest one:`, draftName: draft.name, tail: `(${plural(draft.skus, 'SKU')}, ${n(draft.units)} units). ${send}` }
  if (draft) return { lead: 'Approve adds these lines to the open one:', draftName: draft.name, tail: `(${plural(draft.skus, 'SKU')}, ${n(draft.units)} units). ${send}` }
  return { lead: `Approve makes a new draft for ${cardTitle(p)}.`, draftName: null, tail: send }
}

/* ── the run line ─────────────────────────────────────────────────────────────────────────────── */

export interface RunLine { when: string; parts: string[] }

/** The newest run day's runs, summed: "Run 14 Dec 06:30 · 3 rules · 42 SKUs checked · 2 proposals · 1 watch only · …". */
export function runLine(runs: readonly RunRow[] | null, timeZone: string): RunLine | null {
  if (!runs || runs.length === 0) return null
  const day = runs.reduce((d, r) => (r.runDay > d ? r.runDay : d), '')
  const today = runs.filter((r) => r.runDay === day)
  const at = today.map((r) => r.startedAt).filter((s): s is string => !!s).sort().pop() ?? null
  const sum = (pick: (r: RunRow) => number) => today.reduce((a, r) => a + pick(r), 0)
  const rules = new Set(today.map((r) => r.ruleId)).size
  const proposals = sum((r) => (r.level === 'PROPOSE' ? r.counts.proposals : 0))
  const observed = sum((r) => (r.level !== 'PROPOSE' ? r.counts.proposals : 0))
  const snoozed = sum((r) => r.counts.snoozed)
  const snoozedOut = sum((r) => r.counts.snoozedOut)
  const skipped = sum((r) => r.counts.skipped) - snoozed
  const inDraft = sum((r) => r.counts.inDraft)
  const runsSkipped = today.filter((r) => r.status === 'SKIPPED' || r.status === 'FAILED').length
  const parts = [
    plural(rules, 'rule'),
    `${n(sum((r) => r.counts.looked))} SKUs checked`,
    plural(proposals, 'proposal'),
    ...(observed ? [`${n(observed)} watch only`] : []),
    ...(skipped > 0 ? [`${n(skipped)} skipped`] : []),
    ...(snoozed ? [`${n(snoozed)} snoozed${snoozedOut ? ` (${n(snoozedOut)} sold out)` : ''}`] : []),
    ...(inDraft ? [`${n(inDraft)} already in a draft`] : []),
    ...(runsSkipped ? [`${plural(runsSkipped, 'run')} did not run`] : []),
  ]
  return { when: at ? whenText(at, timeZone) : day, parts }
}

/* ── the band strip ───────────────────────────────────────────────────────────────────────────── */

/** The strip Critical · Low · OK (the one ladder; a part's id is the SKUs view's `&band=`). */
export function bandSegments(bands: Record<Band, number>): StageSegment[] {
  const counts = fbaBandLevelCounts(bands)
  return FBA_BAND_LEVELS.map((l) => ({ id: l.toLowerCase(), label: FBA_BAND_LEVEL_WORDS[l], value: counts[l], tone: FBA_BAND_LEVEL_STAGE[l], heldReason: `No SKU in ${FBA_BAND_LEVEL_WORDS[l]}` }))
}

/** The SKUs counted and "18 low or critical" (null when none is). */
export function bandSummary(bands: Record<Band, number>): { total: number; below: number; belowWords: string | null } {
  const below = bands.CRITICAL + bands.HIGH + bands.REORDER
  return { total: BANDS.reduce((a, b) => a + bands[b], 0), below, belowWords: lowOrCriticalWords(below) }
}

/** A band's pill (the one ladder). */
export const bandPill = (band: Band): { words: string; tone: Tone } => ({ words: fbaBandWords(band), tone: fbaBandTone(band) })

/* ── one line's maths ─────────────────────────────────────────────────────────────────────────── */

/** Target cover days L + SD + C (the run's settings). */
export const targetDays = (s: SnapshotSettings): number => s.daysToAmazon + s.safetyDays + s.targetCoverDays

/** Cover after the send: ⌊(at Amazon + on the way + units) ÷ speed⌋, from the snapshot; null when it cannot be said. */
export function coverAfter(snap: LineSnapshot | null, units: number): number | null {
  if (!snap || !snap.speed || snap.speed <= 0 || snap.fbaAvailable == null) return null
  return Math.floor((snap.fbaAvailable + (snap.fbaInTransit ?? 0) + units) / snap.speed)
}

/** "3 d → 51 d" (or "3 d" when after cannot be said). */
export function coverText(snap: LineSnapshot | null, units: number): { now: string; after: string | null } {
  const now = snap?.cover != null ? `${n(snap.cover)} d` : '—'
  const after = coverAfter(snap, units)
  return { now, after: after != null ? `${n(after)} d` : null }
}

/** The runway's zones from the run's settings: the one ladder (`fbaRunwayZones`: Critical · Low · OK). */
export function runwayBands(s: SnapshotSettings): RunwayBand[] {
  return fbaRunwayZones(s)
}

export interface RunwayProps {
  speed: number
  onHand: number
  send: { units: number; arriveDay: number }
  targetDays: number
  cap: { units: number; reason: string } | null
  bands: RunwayBand[]
}

/**
 * The RunwayChart's input from the snapshot: on hand = at Amazon + on the way (the run's cover counts both), the send
 * lands after the days to Amazon. A capped line shows the cap (hatched) — drawn at most as tall as the send itself, so
 * one far-off need does not flatten the lines (the words keep the number).
 */
export function runwayProps(line: ProposalLine, units: number, fromCode: string): RunwayProps | null {
  const s = line.snapshot
  if (!s || !s.settings || s.speed == null || s.fbaAvailable == null) return null
  const onHand = s.fbaAvailable + (s.fbaInTransit ?? 0)
  const capped = (s.limitedBy === 'WAREHOUSE' || isWaiting(line)) && s.need > units
  const shown = capped ? units + Math.min(s.need - units, Math.max(units, onHand, 10)) : units
  return {
    speed: s.speed,
    onHand,
    send: { units: shown, arriveDay: s.settings.daysToAmazon },
    targetDays: targetDays(s.settings),
    cap: capped ? { units, reason: waitRunwayWords(line) ?? capWords(s, fromCode) } : null,
    bands: runwayBands(s.settings),
  }
}

/** A waiting line's hatched cap: "Waits for own stock · PO-2662 18 Dec"; null when the line sends. */
export function waitRunwayWords(line: ProposalLine): string | null {
  if (!isWaiting(line)) return null
  const r = line.cap?.refill
  const what = r ? [r.poNumber ?? (r.inboundId ? 'an inbound' : null), r.eta ? fbaCapDay(r.eta) : null].filter(Boolean).join(' ') : ''
  return `Waits for own stock${what ? ` · ${what}` : ''}`
}

/** "IT-MAIN free 24" (+ the keep-back when there is one). */
export function capWords(s: LineSnapshot, fromCode: string): string {
  const free = s.warehouseFree != null ? `${fromCode} free ${n(s.warehouseFree)}` : `${fromCode} free stock`
  return s.keepBack ? `${free} (${n(s.keepBack)} kept back for the own shop)` : free
}

/**
 * "Why 96 units" — the stored numbers as a waterfall: speed × target − at Amazon − on the way − in plans and drafts = need,
 * then the step to Ours (round up to cases, or the cap) and, when a person changed it, the step to You.
 */
/** "Why N units": the run's stored numbers in the one waterfall form the SKU window draws too (`../fbaWaterfall.ts`). */
export function waterfallSteps(line: ProposalLine, edited: number | null, fromCode: string | null = null): WaterfallStep[] | null {
  const s = line.snapshot
  if (!s || !s.settings || s.speed == null || s.fbaAvailable == null) return null
  return needWaterfall({
    speed: s.speed, targetDays: targetDays(s.settings), available: s.fbaAvailable, inTransit: s.fbaInTransit ?? 0, plans: s.inOpenPlansOrDrafts ?? 0,
    need: s.need, ours: line.proposedUnits, pack: packText(line), rounding: s.settings.rounding ?? 'UP', limitedBy: s.limitedBy, fromCode, edited,
    capLabel: isWaiting(line) ? waitCapLabel(line, fromCode) : null,
  })
}

/** The waterfall's cap row of a waiting line: "Capped by own stock · IT-MAIN 0 free". */
function waitCapLabel(line: ProposalLine, fromCode: string | null): string {
  const codes = (line.cap?.reasons ?? []).map((r) => r.code)
  const at = fromCode ? ` · ${fromCode}` : ''
  if (codes.includes('OWN_FLOOR')) return `Capped by the own floor${at}`
  // Own stock alone took the line to 0: nothing was free at all.
  return codes.length === 1 && codes[0] === 'OWN_STOCK' ? `Capped by own stock${at}${fromCode ? ' 0 free' : ''}` : `Capped by own stock${at}`
}

/** "Ours 96 · Amazon says 80" / "You 24 · ours 48 · Amazon says 60"; Amazon's number is advice, grey "stale" past 7 days. */
export function amazonWords(line: ProposalLine, units: number, now: Date): { text: string; /** Beside the Ours column, which already says the units. */ short: string; says: number | null; stale: boolean } {
  const says = line.snapshot?.amazonSays ?? null
  const qty = says?.qty ?? null
  const stale = !!says?.asOf && now.getTime() - new Date(says.asOf).getTime() > 7 * 24 * 3_600_000
  const you = units !== line.proposedUnits ? `You ${n(units)} · ours ${n(line.proposedUnits)}` : `Ours ${n(units)}`
  const amazon = qty == null ? COPY.amazonNotRead : `Amazon says ${n(qty)}${stale ? ' (stale)' : ''}`
  return { text: `${you} · ${amazon}`, short: units !== line.proposedUnits ? `ours ${n(line.proposedUnits)} · ${amazon}` : amazon, says: qty, stale }
}

/* ── edits ────────────────────────────────────────────────────────────────────────────────────── */

export interface LineEdit { units: number; chip: string | null; other: string }
export type Edits = Record<string, LineEdit>

/** The step of a line's number field: the case size when the run packs whole cases only, else 1. */
export function editStep(line: ProposalLine): number {
  const caseOnly = line.snapshot?.settings?.packMode === 'CASE_ONLY'
  return caseOnly && line.cases.length === 1 ? line.cases[0].unitsPerCase : 1
}

export const editReason = (e: LineEdit): string | null => (e.chip === 'Other' ? (e.other.trim() || null) : e.chip)

/** The lines a person changed (number differs from the card's), each with its reason (null = not said yet). */
export function changedLines(p: Proposal, edits: Edits): Array<{ line: ProposalLine; units: number; reason: string | null }> {
  return activeLines(p).flatMap((line) => {
    const e = edits[line.productId]
    return e && e.units !== line.units ? [{ line, units: e.units, reason: editReason(e) }] : []
  })
}

/** Units on the card after the edits. */
export function editedTotal(p: Proposal, edits: Edits): number {
  return activeLines(p).reduce((a, l) => a + (edits[l.productId]?.units ?? l.units), 0)
}

/** The PATCH body: only changed lines, each with its reason. */
export function editBody(p: Proposal, edits: Edits): { lines: Array<{ productId: string; units: number; reason: string }> } | null {
  const changed = changedLines(p, edits)
  if (changed.length === 0 || changed.some((c) => !c.reason)) return null
  return { lines: changed.map((c) => ({ productId: c.line.productId, units: c.units, reason: c.reason! })) }
}

/* ── decided ──────────────────────────────────────────────────────────────────────────────────── */

export interface ApproveOutcome { planId: string; added: string[]; refused: string[] }

export function readApprove(status: number, body: unknown): ApproveOutcome | null {
  if (status < 200 || status >= 300 || !isRecord(body) || typeof body.planId !== 'string') return null
  return {
    planId: body.planId,
    added: Array.isArray(body.added) ? body.added.filter((s): s is string => typeof s === 'string') : [],
    refused: Array.isArray(body.refused) ? body.refused.filter(isRecord).map((r) => String(r.productId)) : [],
  }
}

/** A draft's name in a sentence. Most names begin with "Draft" already ("Draft IT-MAIN → Amazon IT · 2"). */
const draftTitle = (name: string): string => (/^draft\b/i.test(name) ? name : `Draft ${name}`)

/** The approved card's words (F05): title, line, and the refused SKUs' warning. */
export function approvedWords(p: Proposal, outcome: ApproveOutcome | null, draft: OpenDraft | null, timeZone: string, who: string | null) {
  const name = draft?.name ?? 'the draft'
  const added = outcome ? outcome.added.length : p.lines.filter((l) => l.inDraft).length
  const refusedLines = p.lines.filter((l) => (outcome ? outcome.refused.includes(l.productId) : !!l.refused))
  const units = p.lines.filter((l) => (outcome ? outcome.added.includes(l.productId) : l.inDraft)).reduce((a, l) => a + l.units, 0)
  return {
    banner: refusedLines.length
      ? { tone: 'warning' as const, title: `${n(added)} of ${n(added + refusedLines.length)} lines added · ${refusedLines.map((l) => l.sku).join(', ')} ${refusedLines.length === 1 ? 'was' : 'were'} already in an open draft`, text: `${n(added)} ${added === 1 ? 'line' : 'lines'} went into ${name}. A person put ${refusedLines.map((l) => l.sku).join(', ')} into an open draft by hand after the run: that draft keeps its numbers, and the run's were not added.` }
      : { tone: 'success' as const, title: draft ? `Added to ${draftTitle(name)}` : 'Added to the draft', text: draft ? `The draft now has ${plural(draft.skus, 'SKU')} and ${n(draft.units)} units. It waits in Shipments › Needs you: open it to get Amazon’s price.` : 'It waits in Shipments › Needs you: open it to get Amazon’s price.' },
    title: draft ? `${draftTitle(draft.name)} · ${n(draft.units)} units` : `Draft · ${n(units)} units added`,
    line: `Approved by ${who ?? 'a person'} ${whenText(p.decidedAt, timeZone)} · ${plural(added, 'line')} added to the draft. No Amazon call, no stock held.`.replace('  ', ' '),
  }
}

/** "Decided this week: approved 3 · skipped 1 · expired 1" — decidedAt (expired: expiresAt) in the last 7 days. */
export function decidedThisWeek(lists: Partial<Record<ProposalStatus, Proposal[]>>, now: Date): { approved: number; skipped: number; expired: number } {
  const since = now.getTime() - 7 * 24 * 3_600_000
  const within = (iso: string | null) => !!iso && new Date(iso).getTime() >= since
  return {
    approved: (lists.APPROVED ?? []).filter((p) => within(p.decidedAt)).length,
    skipped: (lists.SKIPPED ?? []).filter((p) => within(p.decidedAt)).length,
    expired: (lists.EXPIRED ?? []).filter((p) => within(p.expiresAt)).length,
  }
}

/* ── the inbox order and the keys ─────────────────────────────────────────────────────────────── */

/** Worst band first, then the most units (the server sorts the same; kept so merged lists stay in order). */
export function inboxOrder<T extends Pick<Proposal, 'worstBand' | 'units' | 'id'>>(cards: readonly T[]): T[] {
  return [...cards].sort((a, b) => (fbaBandRank(a.worstBand ?? 'OK') - fbaBandRank(b.worstBand ?? 'OK')) || b.units - a.units || (a.id < b.id ? -1 : 1))
}

/** The open card: the address's (when it is a card here), else the first pending one. */
export function openCard(cards: readonly Pick<Proposal, 'id' | 'status'>[], asked: string | null): string | null {
  if (asked && cards.some((c) => c.id === asked)) return asked
  return cards.find((c) => c.status === 'PENDING')?.id ?? null
}

/** J / K: the next / previous card id (wraps at neither end). */
export function stepCard(ids: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (ids.length === 0) return null
  const i = current ? ids.indexOf(current) : -1
  if (i < 0) return ids[0]
  return ids[Math.min(ids.length - 1, Math.max(0, i + dir))]
}

export type ProposalKey = 'next' | 'prev' | 'approve' | 'edit' | 'skip'
/** A key press as an action, or null (a field, a modifier, an open dialog — the host checks the last two). */
export function keyAction(key: string): ProposalKey | null {
  switch (key.toLowerCase()) {
    case 'j': return 'next'
    case 'k': return 'prev'
    case 'a': return 'approve'
    case 'e': return 'edit'
    case 'x': return 'skip'
    default: return null
  }
}
