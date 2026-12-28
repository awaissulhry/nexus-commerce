/**
 * FBA home › Proposals — "Skip and snooze these SKUs 7 days" and the list "Snoozed SKUs" (28 December 2026), the pure part.
 *
 * Read: GET /api/fba/inbound/automation/snoozes (who, until when, why, and what Amazon has now).
 * Writes: POST …/proposals/:id/skip { reason, productIds?, snooze: true } · POST …/snoozes/:id/wake { until } — both with an
 * Idempotency-Key. A snooze is for one SKU and one From → To; it ends by itself after seven days on the clock of the business.
 */
import type { SkipTarget } from './proposalRows'
import { COPY, activeLines, cardTitle, type Proposal, type ProposalLine } from './proposalsModel'

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const n = (v: number) => Math.round(v).toLocaleString('en-GB')
const skus = (k: number) => `${n(k)} SKU${k === 1 ? '' : 's'}`

/* ── the list ─────────────────────────────────────────────────────────────────────────────────── */

export interface SnoozeRow {
  id: string
  sku: string
  name: string | null
  imageUrl: string | null
  /** "IT-MAIN → Amazon IT". */
  where: string
  until: string
  snoozedAt: string
  reason: string
  by: string | null
  /** null = not known; `notRead` says why when Nexus knows it. */
  atAmazon: { available: number; onTheWay: number | null; cover: number | null } | null
  notRead: string | null
  soldOut: boolean
  /** Woken up on this page: the row stays in its place until the page is read again. */
  awake: boolean
}
export interface SnoozeList { rows: SnoozeRow[]; timeZone: string }

export const SNOOZES_ROUTE = '/api/fba/inbound/automation/snoozes'
export const wakeRoute = (id: string): string => `${SNOOZES_ROUTE}/${encodeURIComponent(id)}/wake`
export const wakeSlot = (id: string): string => `fba-snooze-wake:${id}`

export function readSnoozes(status: number, body: unknown): SnoozeList | null {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.snoozes)) return null
  return {
    timeZone: str(body.timeZone) ?? 'Europe/Rome',
    rows: body.snoozes.filter(isRecord).flatMap((r): SnoozeRow[] => {
      const id = str(r.id), until = str(r.until)
      if (!id || !until) return []
      const from = isRecord(r.from) ? str(r.from.code) : null
      const at = isRecord(r.atAmazon) && num(r.atAmazon.available) !== null ? r.atAmazon : null
      return [{
        id, until, sku: str(r.sku) ?? '', name: str(r.name), imageUrl: str(r.imageUrl), where: cardTitle({ fromCode: from ?? '?', market: str(r.market) ?? '?' }),
        snoozedAt: str(r.snoozedAt) ?? '', reason: str(r.reason) ?? '', by: str(r.by), notRead: str(r.notRead), soldOut: r.soldOut === true, awake: false,
        atAmazon: at && { available: num(at.available)!, onTheWay: num(at.onTheWay), cover: num(at.cover) },
      }]
    }),
  }
}

/**
 * The rows after a newer read: nobody leaves the place where a person saw them. A SKU woken here stays as "awake"; one that
 * ended elsewhere goes; a new one comes at the end.
 */
export function keepPlaces(shown: readonly SnoozeRow[], next: readonly SnoozeRow[], woken: ReadonlySet<string>): SnoozeRow[] {
  const byId = new Map(next.map((r) => [r.id, r]))
  const kept = shown.flatMap((r) => {
    const now = byId.get(r.id)
    return now ? [now] : woken.has(r.id) ? [{ ...r, awake: true }] : []
  })
  const there = new Set(kept.map((r) => r.id))
  return [...kept, ...next.filter((r) => !there.has(r.id))]
}

/** "3 SKUs snoozed" and how many of them Amazon has none of (null = none). */
export function snoozeCounts(rows: readonly SnoozeRow[]): { asleep: number; words: string; out: string | null } {
  const asleep = rows.filter((r) => !r.awake)
  const out = asleep.filter((r) => r.soldOut).length
  return { asleep: asleep.length, words: `${skus(asleep.length)} snoozed`, out: out ? `${n(out)} out of stock at Amazon` : null }
}

/** "Mon 4 Jan 10:40" on the clock of the business. */
export function untilText(iso: string, timeZone: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).replace(/,/g, '')
}

/** "in 6 days" / "in 5 hours" / "ends now". */
export function leftText(iso: string, now: number): string {
  const hours = (new Date(iso).getTime() - now) / 3_600_000
  if (!(hours > 0)) return 'ends now'
  const [v, unit] = hours >= 24 ? [Math.floor(hours / 24), 'day'] : [Math.max(1, Math.floor(hours)), 'hour']
  return `in ${v} ${unit}${v === 1 ? '' : 's'}`
}

/** What Amazon has now: "Out of stock" (danger) or "12 units · 5 d", and what is on its way. A number nobody read is never a 0. */
export function amazonStock(r: Pick<SnoozeRow, 'atAmazon' | 'notRead' | 'soldOut'>): { out: boolean; words: string; sub: string | null } {
  if (!r.atAmazon) return { out: false, words: 'Not known', sub: r.notRead }
  const { available, onTheWay, cover } = r.atAmazon
  return {
    out: r.soldOut,
    words: r.soldOut ? 'Out of stock' : `${n(available)} unit${available === 1 ? '' : 's'}${cover !== null ? ` · ${n(cover)} d` : ''}`,
    sub: onTheWay ? `${n(onTheWay)} on the way` : r.soldOut && onTheWay === 0 ? 'Nothing on the way' : null,
  }
}

/** "28 Dec by Anna Verdi" (a long name may be cut, the day never). */
export function byText(r: Pick<SnoozeRow, 'by' | 'snoozedAt'>, timeZone: string): string {
  const at = new Date(r.snoozedAt)
  const day = Number.isNaN(at.getTime()) ? '' : `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone })} `
  return `${day}by ${r.by ?? 'a person'}`
}

export const SNOOZE_LIST = {
  title: 'Snoozed SKUs',
  why: 'No run suggests a send for them before the snooze ends.',
  wake: 'Wake up now',
  wakeLabel: (sku: string) => `Wake up ${sku} now`,
  awake: 'Awake',
  awakeSub: 'for the next run',
  awakeWhy: 'Awake: the next run may suggest a send for it again.',
} as const

/* ── the window ("Skip and snooze") ───────────────────────────────────────────────────────────── */

export const OTHER_REASON = 'Another reason'
export const SNOOZE_REASONS: readonly string[] = [...COPY.skipReasons, OTHER_REASON]

/** The SKUs a press snoozes: of a whole card the ones it would send, else the ones named. */
export function snoozeLines(targets: readonly SkipTarget[]): Array<{ card: Proposal; line: ProposalLine }> {
  return targets.flatMap(({ card, productIds }) => (productIds ? card.lines.filter((l) => productIds.includes(l.productId)) : activeLines(card)).map((line) => ({ card, line })))
}

/** The window's words. `out` = the SKUs Amazon had none of at the card's run: snoozing them must be a choice, not an accident. */
export function snoozeWords(targets: readonly SkipTarget[]) {
  const lines = snoozeLines(targets)
  const k = new Set(lines.map((x) => `${cardTitle(x.card)}~${x.line.productId}`)).size
  const ways = [...new Set(targets.map((t) => cardTitle(t.card)))]
  const out = lines.filter((x) => x.line.snapshot?.fbaAvailable === 0).map((x) => x.line.sku)
  const it = k === 1 ? 'it' : 'them'
  return {
    title: `Skip and snooze ${skus(k)} for 7 days`,
    where: ways.length === 1 ? ways[0] : `${ways.length} ways: ${ways.join(', ')}`,
    lines: lines.map(({ card, line }) => ({ key: `${card.id}~${line.productId}`, name: line.name ?? line.sku, sku: line.sku, units: `${n(line.units)} unit${line.units === 1 ? '' : 's'}` })),
    out: out.length ? { title: `Amazon had none left of ${out.length === 1 ? out[0] : skus(out.length)} at the last run`, words: `${out.length > 1 ? `${out.join(', ')}. ` : ''}While ${out.length === 1 ? 'it sleeps' : 'they sleep'}, no run suggests a send.` } : null,
    note: `The units are not sent, and no run suggests a send for ${it} on ${ways.length === 1 ? 'this way' : 'these ways'} for 7 days. You can wake ${it} up earlier in the list “${SNOOZE_LIST.title}” on this page.`,
    press: `Skip and snooze ${skus(k)}`,
  }
}

/** The reason as it is kept: the choice, the person's words, or both. null = say why first. */
export function snoozeReason(choice: string, note: string): string | null {
  const words = note.trim()
  if (choice === OTHER_REASON) return words || null
  return words ? `${choice}: ${words}` : choice
}

/** After the skip, on the card: "Snoozed until Mon 4 Jan 10:40." null = nothing of it sleeps (any more). */
export function snoozedCardWords(card: Pick<Proposal, 'lines'>, timeZone: string): string | null {
  const asleep = card.lines.filter((l) => l.snoozedUntil)
  if (!asleep.length) return null
  const until = asleep.map((l) => l.snoozedUntil!).sort()[0]
  const all = asleep.length >= card.lines.filter((l) => l.units > 0).length
  return `${all ? 'Snoozed' : `${skus(asleep.length)} snoozed`} until ${untilText(until, timeZone)}.`
}
