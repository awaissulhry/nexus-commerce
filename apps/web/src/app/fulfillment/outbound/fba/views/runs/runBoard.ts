/**
 * FBA home › Run log v3 (FBA v3 FW-24, board F38 FbaRunLogV3) — the board's words: the 30 nights in €, the runs with what
 * each decided (booked · stopped for you · watched · voided) and, open, one line per send. Framework-free (Node tests).
 *
 * Reads (no new route): the run log (`runLogModel` RUN_READS), the stored decision of every send (GET
 * /api/fba/inbound/automation/decisions, FB-11: verdict, the limit checks, the € quote, who decided) and Today's
 * `voidWindows` (FB-17, the home's live read). A booking is drawn from the run's own card (FB-17d: €, who booked, the void
 * window, a void) and, while its window is open, from Today's live read. A
 * field no read carries yet is drawn "—" with why (RULING L6), never a number made up. Nothing here changes an Amazon FBA
 * quantity.
 */
import { euros } from '@nexus/shared/fba-limits'

import type { DayBarsDay, DayBarsKey } from '@/design-system/charts/day-bars'
import type { Tone } from '@/design-system/primitives'
import { checkChips, type CheckChip } from '../exceptions/exceptionsModel'
import { fbaLevelOut } from '../fbaLevel'
import { laterOf, type TodayAnswer, type TodayCheck, type TodayOverride } from '../today/todayModel'
import {
  STATUS_TONE, STATUS_WORDS, addDay, batchRuns, dayWords, errorWords, kindWords, personWords, runTime,
  type BatchStatus, type Read, type RunBatch, type RunBooking, type RunCounts, type RunProposal, type RunRow, type SkuLine,
} from './runLogModel'

/* ── the decisions read (FB-11) ──────────────────────────────────────────────────────────────── */

/** One page of 200 stored decisions of the last 30 nights (newest first). */
export const DECISIONS_READ = (cursor: string | null) =>
  `/api/fba/inbound/automation/decisions?days=30&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
/** How many decision pages the view reads at once. */
export const DECISION_PAGES = 5

export interface SendDecision {
  id: string; runId: string | null; proposalId: string | null; planId: string | null; ruleId: string
  level: string; verdict: string; checks: TodayCheck[]; held: number; total: number; words: string
  estimateCents: number | null; decidedAt: string; decidedBy: string
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const OVERRIDES: readonly TodayOverride[] = ['OWNER', 'ROLE', 'NEVER']

function readCheck(raw: unknown): TodayCheck | null {
  if (!isRecord(raw) || !str(raw.code)) return null
  const override = OVERRIDES.includes(raw.override as TodayOverride) ? (raw.override as TodayOverride) : 'NEVER'
  return { code: String(raw.code), limit: num(raw.limit), value: num(raw.value), pass: typeof raw.pass === 'boolean' ? raw.pass : null, words: str(raw.words) ?? '', override }
}

export function readDecision(raw: unknown): SendDecision | null {
  if (!isRecord(raw) || !str(raw.id) || !str(raw.decidedAt)) return null
  const checks = Array.isArray(raw.checks) ? raw.checks.map(readCheck).filter((c): c is TodayCheck => c !== null) : []
  const money = isRecord(raw.money) ? raw.money : {}
  return {
    id: String(raw.id), runId: str(raw.runId), proposalId: str(raw.proposalId), planId: str(raw.planRowId), ruleId: str(raw.ruleId) ?? '',
    level: str(raw.level) ?? '', verdict: str(raw.verdict) ?? '', checks,
    held: num(raw.held) ?? checks.filter((c) => c.pass === true).length, total: num(raw.total) ?? checks.length,
    words: str(raw.words) ?? '', estimateCents: num(money.estimateCents), decidedAt: String(raw.decidedAt), decidedBy: str(raw.decidedBy) ?? 'auto',
  }
}

export function readDecisions(status: number, body: unknown): Read<{ decisions: SendDecision[]; next: string | null }> {
  const b = isRecord(body) && isRecord(body.data) ? body.data : body
  if (status < 200 || status >= 300 || !isRecord(b) || !Array.isArray(b.decisions)) return { ok: false, message: errorWords(status, body) }
  return { ok: true, value: { decisions: b.decisions.map(readDecision).filter((d): d is SendDecision => d !== null), next: str(b.next) } }
}

/* ── bookings (FB-17, Today's read) ──────────────────────────────────────────────────────────── */

/** Why a booking is not drawn: the server's own words while FB-17 is not in, else what no read carries yet. */
export const BOOKING_LATER_DEFAULT = 'only a booking whose void window is still open is in a read; older bookings and voids are not kept per run yet'

/** What the board says of a booked send. */
export type SendBooking = Pick<RunBooking, 'planId' | 'bookedBy' | 'person' | 'mode' | 'amountCents' | 'voidableUntil' | 'voided' | 'refundCents'> & { urgent: boolean }

export interface Bookings {
  /** Booked sends by plan id: every void window, open, closed or voided. */
  byPlan: ReadonlyMap<string, SendBooking>
  /** Why € booked / voided are "—" (RULING L6). */
  later: string
}

export function bookingsOf(today: TodayAnswer | null | undefined, runs: readonly RunRow[] = []): Bookings {
  const windows = today?.voidWindows
  const server = today?.lastNight ? laterOf(today.lastNight.comingLater, 'booked') ?? laterOf(today.lastNight.comingLater, 'voidWindowsOpen') : null
  return {
    byPlan: new Map<string, SendBooking>([
      ...runs.flatMap((r) => r.proposals.flatMap((p) => (p.booking?.booked ? [[p.booking.planId, { ...p.booking, urgent: false }] as const] : []))),
      ...(windows ?? []).map((w) => [w.planId, { ...w, person: null, voided: false, refundCents: null }] as const),
    ]),
    later: windows ? BOOKING_LATER_DEFAULT : server ?? BOOKING_LATER_DEFAULT,
  }
}

/* ── one send ────────────────────────────────────────────────────────────────────────────────── */

export interface Send {
  proposal: RunProposal
  run: RunRow
  /** The run's own decision ('auto'); null when the send was decided before decisions were kept, or is watch only. */
  auto: SendDecision | null
  /** A person's later decision on the same card (a fix, a booking), else null. */
  person: SendDecision | null
  planId: string | null
}

/** The latest decision per card: the run's own and a person's. */
export function decisionsByCard(decisions: readonly SendDecision[]): Map<string, { auto: SendDecision | null; person: SendDecision | null }> {
  const out = new Map<string, { auto: SendDecision | null; person: SendDecision | null }>()
  for (const d of decisions) {
    if (!d.proposalId) continue
    const at = out.get(d.proposalId) ?? { auto: null, person: null }
    const slot = d.decidedBy === 'auto' ? 'auto' : 'person'
    const cur = at[slot]
    if (!cur || d.decidedAt > cur.decidedAt) at[slot] = d
    out.set(d.proposalId, at)
  }
  return out
}

/** The sends of a run time (one per card), with their stored decisions. `detail` (the open run's read) adds planId and SKUs. */
export function sendsOf(batch: RunBatch, byCard: ReturnType<typeof decisionsByCard>, detail: readonly RunRow[] | null = null): Send[] {
  const more = new Map((detail ?? []).flatMap((r) => r.proposals.map((p) => [p.id, p] as const)))
  return batch.runs.flatMap((run) => run.proposals.map((p) => {
    const proposal = { ...p, ...(more.get(p.id) ?? {}) }
    const d = byCard.get(p.id) ?? { auto: null, person: null }
    return { proposal, run, auto: d.auto, person: d.person, planId: proposal.planId ?? d.auto?.planId ?? d.person?.planId ?? null }
  }))
}

export type SendKind = 'BOOKED' | 'INSIDE' | 'PROPOSED' | 'STOPPED' | 'WATCHED'

const stoppedVerdict = (v: string | undefined) => v === 'STOP' || v === 'NEEDS_PERSON'

export function sendKind(s: Send, bookings: Bookings): SendKind {
  if (s.proposal.status === 'OBSERVED') return 'WATCHED'
  if (s.planId && bookings.byPlan.has(s.planId)) return 'BOOKED'
  if (stoppedVerdict(s.auto?.verdict)) return 'STOPPED'
  if (s.auto?.verdict === 'PASS' && fbaLevelOut(s.auto.level) === 'AUTO') return 'INSIDE'
  return 'PROPOSED'
}

/** Its booking is not known: a send that may be booked (Auto's pass, an approved card) with no booking in any read. */
const bookingUnknown = (s: Send, kind: SendKind) =>
  s.proposal.booking === undefined && (kind === 'INSIDE' || (kind === 'PROPOSED' && s.proposal.status === 'APPROVED'))

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "17 h 43 min", "34 min", "under a minute". */
export function leftWords(ms: number): string {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'under a minute'
  const h = Math.floor(min / 60)
  return h ? `${h} h ${min % 60} min` : `${min} min`
}

export type VoidCell =
  | { kind: 'text'; words: string; held?: string; urgent?: boolean }
  /** A stopped card still waiting: "Needs you" opens its exception window (`?exception=<proposalId>`, FW-22). */
  | { kind: 'needsYou'; proposalId: string }

export interface SendRowView {
  id: string
  title: string
  /** The plan window (`?plan=<id>`) when the send has a plan. */
  planId: string | null
  decision: string
  tone: Tone
  why: string
  /** The limits that did not hold (red · amber), then "8 of 9 held"; null = not checked (its words). */
  chips: CheckChip[]
  heldWords: string | null
  notChecked: string | null
  money: string
  moneyHeld: string | null
  void: VoidCell
}

const CARD_STATUS: Record<string, string> = { APPROVED: 'Approved', SKIPPED: 'Skipped', EXPIRED: 'Expired', PENDING: 'Needs you', OBSERVED: 'Watched' }
const KIND_RANK: Record<SendKind, number> = { BOOKED: 0, INSIDE: 1, PROPOSED: 2, STOPPED: 3, WATCHED: 4 }

export interface SendContext { codeOf: (locationId: string | null) => string | null; bookings: Bookings; now: number; me?: string | null }

export function sendRowView(s: Send, c: SendContext): SendRowView {
  const p = s.proposal
  const kind = sendKind(s, c.bookings)
  const what = `${p.units.toLocaleString('en-GB')} u${p.skus != null ? ` of ${plural(p.skus, 'SKU')}` : ''}`
  const title = `${c.codeOf(p.fromLocationId) ?? 'Own stock'} → Amazon ${s.run.market ?? '—'} · ${p.units.toLocaleString('en-GB')} u`
  const later = `Coming later: ${c.bookings.later}`
  const base = { id: p.id, title, planId: s.planId, chips: [] as CheckChip[], heldWords: null as string | null, notChecked: null as string | null, moneyHeld: null as string | null }
  const limits = s.auto
    ? { chips: checkChips(s.auto.checks).filter((x) => x.state !== 'ok'), heldWords: s.auto.total ? `${s.auto.held} of ${s.auto.total} held` : null, notChecked: s.auto.total ? null : 'not checked' }
    : { chips: [], heldWords: null, notChecked: 'not checked' }

  if (kind === 'WATCHED') {
    return { ...base, decision: 'Watched', tone: 'neutral', why: `Would send ${what} · rule on Watch`, notChecked: 'not checked (Watch)', money: '—', void: { kind: 'text', words: '—' } }
  }
  if (kind === 'BOOKED') {
    const b = c.bookings.byPlan.get(s.planId!)!
    const byAuto = b.bookedBy === 'AUTO'
    const until = b.voidableUntil ? Date.parse(b.voidableUntil) - c.now : null
    return {
      ...base, ...limits,
      decision: byAuto ? 'Booked by Auto' : `Proposed · ${s.person ? personWords(s.person.decidedBy, c.me ?? null) : b.person ? personWords(b.person, c.me ?? null) : 'a person'} booked`,
      tone: byAuto ? 'success' : 'info',
      why: s.auto?.words && !stoppedVerdict(s.auto.verdict) ? `${what}; ${s.auto.words.toLowerCase()}` : what,
      money: b.amountCents == null ? '—' : euros(b.amountCents),
      void: b.voided ? { kind: 'text', words: `voided${b.refundCents == null ? '' : ` · ${euros(b.refundCents)} back`}` } : until == null ? { kind: 'text', words: 'no void deadline' } : until > 0 ? { kind: 'text', words: `void open · ${leftWords(until)}`, urgent: b.urgent } : { kind: 'text', words: 'void closed' },
    }
  }
  if (kind === 'STOPPED') {
    return {
      ...base, ...limits,
      decision: 'Stopped', tone: s.auto!.verdict === 'STOP' ? 'danger' : 'warning', why: s.auto!.words || what, money: '€0',
      void: p.status === 'PENDING' ? { kind: 'needsYou', proposalId: p.id } : { kind: 'text', words: `${CARD_STATUS[p.status] ?? p.status}${s.person ? ` · ${personWords(s.person.decidedBy, c.me ?? null)}` : ''}` },
    }
  }
  if (kind === 'INSIDE') {
    return { ...base, ...limits, decision: 'Inside limits · Auto', tone: 'success', why: `${what}; ${(s.auto!.words || 'inside every limit').toLowerCase()}`, money: '—', moneyHeld: bookingUnknown(s, kind) ? later : 'Not booked', void: { kind: 'text', words: '—', held: bookingUnknown(s, kind) ? later : 'Not booked' } }
  }
  const status = p.status === 'PENDING' ? 'Proposed' : `Proposed · ${(CARD_STATUS[p.status] ?? p.status).toLowerCase()}`
  return {
    ...base, ...limits, decision: status, tone: p.status === 'APPROVED' || p.status === 'PENDING' ? 'info' : 'neutral', why: s.auto?.words ? `${what}; ${s.auto.words.toLowerCase()}` : what,
    money: '—', moneyHeld: bookingUnknown(s, kind) ? later : null,
    void: bookingUnknown(s, kind) ? { kind: 'text', words: '—', held: later } : { kind: 'text', words: '—' },
  }
}

/** The open run's send lines, booked first, then inside limits, proposed, stopped, watched. */
export function sendRows(sends: readonly Send[], c: SendContext): SendRowView[] {
  return sends
    .map((s, i) => ({ s, i, rank: KIND_RANK[sendKind(s, c.bookings)] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ s }) => sendRowView(s, c))
}

/* ── a run time's row ────────────────────────────────────────────────────────────────────────── */

/** A run time that could not book: Run now (always watch only) or every rule on Watch. */
export const watchOnly = (b: Pick<RunBatch, 'kind' | 'runs'>): boolean => b.kind === 'MANUAL' || b.runs.every((r) => fbaLevelOut(r.level) === 'WATCH')

export type RowStatus = BatchStatus | 'WATCHED'

export interface Cell { words: string; held: string | null }

export interface RunRowView {
  id: string; when: string; kind: string; status: RowStatus; statusWords: string; tone: Tone
  looked: string; booked: Cell; stopped: string; watched: string; voided: Cell
}

/** `bookedCents` = the € that stay spent; a voided send's € are in `voidedCents` (a void inside the window refunds it in full). */
export interface Tally { booked: number; bookedCents: number; voided: number; voidedCents: number; unknown: number; stopped: number; decided: number; watched: number; autoSends: number }

export function tally(sends: readonly Send[], bookings: Bookings): Tally {
  const t: Tally = { booked: 0, bookedCents: 0, voided: 0, voidedCents: 0, unknown: 0, stopped: 0, decided: 0, watched: 0, autoSends: 0 }
  for (const s of sends) {
    const kind = sendKind(s, bookings)
    if (kind === 'BOOKED') {
      const b = bookings.byPlan.get(s.planId!)
      t.booked += 1
      if (b?.voided) { t.voided += 1; t.voidedCents += b.refundCents ?? b.amountCents ?? 0 } else t.bookedCents += b?.amountCents ?? 0
    }
    if (bookingUnknown(s, kind)) t.unknown += 1
    if (kind === 'STOPPED') { t.stopped += 1; if (s.proposal.status !== 'PENDING' || s.person) t.decided += 1 }
    if (kind === 'WATCHED') t.watched += 1
    // With its booking read, a send is Auto's when Auto booked it; a pass that booked nothing is not a send.
    if (s.proposal.booking !== undefined ? kind === 'BOOKED' && bookings.byPlan.get(s.planId!)?.bookedBy === 'AUTO'
      : s.auto?.verdict === 'PASS' && fbaLevelOut(s.auto.level) === 'AUTO') t.autoSends += 1
  }
  return t
}

/** `unread`: why the stored decisions could not be read (Booked and Stopped for you are then "—"), else null. */
export function runRowView(b: RunBatch, sends: readonly Send[], bookings: Bookings, timeZone: string, unread: string | null = null): RunRowView {
  const watch = watchOnly(b)
  const status: RowStatus = b.status === 'DONE' && watch ? 'WATCHED' : b.status
  const t = tally(sends, bookings)
  const looked = b.runs.some((r) => r.counts) ? String(b.counts.looked) : '0'
  const later = `Coming later: ${bookings.later}`
  const booked: Cell = unread && !watch ? { words: '—', held: unread } : watch
    ? { words: t.watched ? `0 (would ${t.watched})` : '0', held: null }
    : t.unknown ? { words: '—', held: later } : { words: t.booked ? `${t.booked} · ${euros(t.bookedCents)}` : '0', held: null }
  return {
    id: b.id, when: runTime(b.startedAt, timeZone), kind: kindWords(b.kind), status,
    statusWords: status === 'WATCHED' ? 'Watched' : STATUS_WORDS[status], tone: status === 'WATCHED' ? 'info' : STATUS_TONE[status],
    looked, booked, stopped: unread ? '—' : String(t.stopped), watched: watch ? '—' : String(t.watched),
    voided: t.unknown ? { words: '—', held: later } : { words: t.voided ? `${t.voided} · ${euros(t.voidedCents)}` : watch ? '—' : '0', held: null },
  }
}

/* ── an open run ─────────────────────────────────────────────────────────────────────────────── */

export function sendsHeading(n: number): string {
  return `${n ? plural(n, 'send') : 'No send'} decided · stored numbers kept 90 days`
}

/** "Per SKU: 42 looked · 16 due · 11 sent · 2 capped by max a SKU · 1 under min · 2 in a draft." */
export function perSkuWords(c: RunCounts | null, watch: boolean): string {
  if (!c) return 'Per SKU: nothing looked at.'
  return `Per SKU: ${[
    `${c.looked} looked`, `${c.due} due`, `${c.proposed} ${watch ? 'would send' : 'sent'}`,
    c.capped ? `${c.capped} capped by max a SKU` : null, c.belowMin ? `${c.belowMin} under min` : null, c.inDraft ? `${c.inDraft} in a draft` : null,
  ].filter(Boolean).join(' · ')}.`
}

/** The SKUs the board names for their stored waterfall: those sent, watched or capped, worst cover first (as read), up to 3. */
export function skuPicks(lines: readonly SkuLine[], max = 3): SkuLine[] {
  return lines.filter((l) => l.decision === 'PROPOSE' || l.decision === 'OBSERVE' || l.decision === 'CAPPED').slice(0, max)
}

/** A skipped or failed rule run of the open run time, in words ("Skipped — data not fresh"). */
export function ruleOutcomes(runs: readonly RunRow[]): string[] {
  return runs
    .filter((r) => r.status === 'SKIPPED' || r.status === 'FAILED')
    .map((r) => `${r.ruleName}: ${r.status === 'SKIPPED' ? `skipped — ${r.skipReason ?? 'no reason stored'}` : `failed — ${r.error ?? 'no error stored'}`}`)
}

/* ── the 30 nights ───────────────────────────────────────────────────────────────────────────── */

export const NIGHT_KEYS: readonly DayBarsKey[] = [
  { id: 'parcels', label: 'Parcels booked', tone: 'cat-1' },
  { id: 'pallets', label: 'Pallets booked (by a person)', tone: 'cat-3' },
  { id: 'voided', label: 'Voided (back)', tone: 'neutral', hatch: true },
  { id: 'runSkipped', label: 'Run skipped', tone: 'bad', hatch: false },
]

/** A night with only a skipped run still shows a short red stub (a share of the busiest night), so it is seen. */
const STUB_SHARE = 0.08

export interface Night { day: string; batches: RunBatch[]; sends: Send[] }

/** Every run time of the window with its sends, by night. */
export function nightsOf(runs: readonly RunRow[], byCard: ReturnType<typeof decisionsByCard>, today: string, span: number): Night[] {
  const batches = batchRuns(runs)
  const days = Array.from({ length: span }, (_, i) => addDay(today, i - span + 1))
  return days.map((day) => {
    const bs = batches.filter((b) => b.runDay === day)
    return { day, batches: bs, sends: bs.flatMap((b) => sendsOf(b, byCard)) }
  })
}

const cents = (c: number) => Math.round(c) / 100

export function nightBars(nights: readonly Night[], bookings: Bookings): DayBarsDay[] {
  const money = nights.map((n) => {
    let parcels = 0
    let pallets = 0
    let voided = 0
    for (const s of n.sends) {
      if (sendKind(s, bookings) !== 'BOOKED') continue
      const b = bookings.byPlan.get(s.planId!)!
      if (b.voided) voided += b.refundCents ?? b.amountCents ?? 0
      else if (b.mode === 'PALLET') pallets += b.amountCents ?? 0
      else parcels += b.amountCents ?? 0
    }
    return { parcels: cents(parcels), pallets: cents(pallets), voided: cents(voided) }
  })
  const busiest = Math.max(1, ...money.map((m) => m.parcels + m.pallets + m.voided))
  const stub = Math.max(0.5, Math.round(busiest * STUB_SHARE * 10) / 10)
  return nights.map((n, i) => {
    const skipped = n.batches.filter((b) => b.status === 'SKIPPED' || b.status === 'FAILED')
    const runSkipped = skipped.length ? stub : 0
    const m = money[i]
    return { id: n.day, value: m.parcels + m.pallets + m.voided + runSkipped, label: nightLabel(n, bookings), parts: { parcels: m.parcels, pallets: m.pallets, voided: m.voided, runSkipped } }
  })
}

/** "14 Dec · 2 sends booked €234.40 · 2 stopped for you · 1 watched" · "13 Dec: run skipped, data not fresh". */
export function nightLabel(n: Night, bookings: Bookings): string {
  const day = dayWords(n.day)
  if (n.batches.length === 0) return `${day}: no run`
  const ran = n.batches.filter((b) => b.status !== 'SKIPPED' && b.status !== 'FAILED')
  if (ran.length === 0) {
    const why = [...new Set(n.batches.flatMap((b) => b.runs.map((r) => r.skipReason ?? r.error)).filter((x): x is string => !!x))]
    return `${day}: run skipped${why.length ? `, ${why.join('; ')}` : ''}`
  }
  const t = tally(n.sends, bookings)
  return [
    day,
    t.unknown ? `${plural(t.booked + t.unknown, 'send')} passed, booked € —` : `${plural(t.booked, 'send')} booked ${euros(t.bookedCents)}`,
    ...(t.voided ? [`${t.voided} voided ${euros(t.voidedCents)}`] : []),
    `${t.stopped} stopped for you`,
    `${t.watched} watched`,
  ].join(' · ')
}

export interface NightsSummary { ran: number; skipped: number; failed: number; autoSends: number; spent: string; voided: string; stopped: number; decided: number }

/** "29 ran · 1 skipped · 31 sends by Auto · €2,388.40 spent · — voided · 9 stopped for you (7 decided)". */
export function nightsSummary(nights: readonly Night[], bookings: Bookings): NightsSummary {
  const batches = nights.flatMap((n) => n.batches)
  const t = tally(nights.flatMap((n) => n.sends), bookings)
  return {
    ran: batches.filter((b) => b.status === 'DONE' || b.status === 'RUNNING').length,
    skipped: batches.filter((b) => b.status === 'SKIPPED').length,
    failed: batches.filter((b) => b.status === 'FAILED').length,
    autoSends: t.autoSends,
    spent: t.unknown ? '€ —' : euros(t.bookedCents),
    voided: t.unknown ? '—' : euros(t.voidedCents),
    stopped: t.stopped,
    decided: t.decided,
  }
}

/** The line under the nights: why € are "—" (an older server), else what a voided € is; null when nothing is to say. */
export function nightsNote(nights: readonly Night[], bookings: Bookings): string | null {
  const t = tally(nights.flatMap((n) => n.sends), bookings)
  if (t.unknown) return `€ booked and voided: coming later — ${bookings.later}.`
  return t.voided ? 'Voided = the booked €, which a void inside its window gives back in full; what Amazon paid back is not read yet.' : null
}

/* ── words ───────────────────────────────────────────────────────────────────────────────────── */

export const BOARD_COPY = {
  nightsTitle: 'Last 30 nights',
  nightsTitlePhone: 'Last 14 nights',
  nightsLabel: (span: number) => `Money per night, last ${span} nights`,
  runsTitle: 'Runs · nightly, on low stock, by hand',
  runNow: 'Run now · watch only',
  columns: ['Run', 'Kind', 'Status', 'SKUs looked', 'Booked', 'Stopped for you', 'Watched', 'Voided'] as const,
  sendColumns: ['Send', 'Decision', 'Why', 'Limits', '€', 'Void'] as const,
  needsYou: 'Needs you',
  pick: 'Pick a SKU for its stored waterfall:',
  count: (range: string) => `${range} runs · kept 90 days`,
  foot: 'Per night: what was decided and why, money spent and voids. A bar picks its night.',
  keys: 'Keys: J Next run · K Previous run · Enter Open · R Run now (watch only)',
  decisionsUnread: 'The stored decisions could not be read: Booked, Stopped for you and the sends show "—".',
} as const
