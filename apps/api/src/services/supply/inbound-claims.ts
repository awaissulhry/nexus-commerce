/**
 * Which pieces of a delivery stand in a claim to the supplier, so that nobody asks the supplier twice for one piece.
 *
 * A claim is a problem (InboundDiscrepancy) about pieces that lie here: "Quality issue" or "Damaged". Its rows in InboundClaimLine
 * say how many pieces of which line, and where they lie now: held, failed, passed into stock, or scrapped.
 *
 *   standingsOf      the claims of one line, from its rows (pure). A problem of before these rows is worked out: one that a scrap
 *                    wrote claims the scrapped pieces, any other claims failed pieces first, then held ones
 *   freeIn           how many pieces of a place no claim has
 *   lineStandings    the same inside a transaction. 🔴 The line must be locked (FOR UPDATE): receive, pass, scrap and claim of one line
 *                    then run one after the other, and two presses can never claim the same piece
 *   moveClaimed      pieces go from one place to another (a scrap, a pass): the claims move along
 *
 * A waived claim holds nothing: we let it go, so the pieces are free. A resolved one still holds its pieces: the supplier answered.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma

export const PIECE_REASONS = ['QUALITY_ISSUE', 'DAMAGED'] as const
export const claimsPieces = (reasonCode: string) => (PIECE_REASONS as readonly string[]).includes(reasonCode)

export type Place = 'held' | 'failed' | 'passed' | 'scrapped'
/** Where pieces lie: the four counts of a line (healed by the caller when they are old). */
export type Lying = Record<Place, number>
export const lyingOf = (c: { quantityHeld: number; quantityFailed: number; quantityPassed: number; quantityScrapped: number }): Lying =>
  ({ held: c.quantityHeld, failed: c.quantityFailed, passed: c.quantityPassed, scrapped: c.quantityScrapped })

export interface Standing extends Lying {
  /** The row of InboundClaimLine; null = an older problem without one. */
  rowId: string | null
  discrepancyId: string
  status: string
  quantity: number
  /** False: waived, its pieces are free. */
  live: boolean
  changed: boolean
}
export interface ClaimProblem {
  id: string
  status: string
  reasonCode: string
  quantityImpact: number | null
  reportedAt: Date
  inboundShipmentItemId: string | null
  claimLines: Array<{ id: string; inboundShipmentItemId: string; quantity: number } & Lying>
}

const placed = (s: Lying) => s.held + s.failed + s.passed + s.scrapped
export const claimedIn = (standings: readonly Standing[], place: Place): number => standings.reduce((n, s) => n + (s.live ? s[place] : 0), 0)
export const freeIn = (lying: Lying, standings: readonly Standing[], place: Place): number => Math.max(0, lying[place] - claimedIn(standings, place))

/** For a page: how many pieces of a line stand in a claim, by where they lie, and in which claims (open ones first). */
export const claimedOf = (standings: readonly Standing[]) => ({
  held: claimedIn(standings, 'held'), failed: claimedIn(standings, 'failed'), passed: claimedIn(standings, 'passed'),
  problems: standings.filter((s) => s.live && (s.held || s.failed || s.passed)).map((s) => ({ id: s.discrepancyId, status: s.status })),
})

/** Lay pieces of a claim that have no place yet onto free pieces, in this order. Returns how many found one. */
export function layDown(target: Standing, lying: Lying, standings: readonly Standing[], order: readonly Place[]): number {
  let left = target.quantity - placed(target), found = 0
  for (const place of order) {
    const n = Math.min(left, freeIn(lying, standings, place))
    if (n <= 0) continue
    target[place] += n
    target.changed = true
    left -= n
    found += n
  }
  return found
}

/** A problem that a scrap wrote stands within a minute of the scrap, on the same line (as inbound-qc-decided.ts finds it). */
const byScrap = (at: Date, scraps: readonly Date[]) => scraps.some((t) => at.getTime() >= t.getTime() - 5_000 && at.getTime() <= t.getTime() + 60_000)
/** Bad pieces first; then what is scrapped but claimed by nobody; pieces that passed into stock last. */
export const REPORT_ORDER: readonly Place[] = ['failed', 'held', 'scrapped', 'passed']

export function standingsOf(itemId: string, lying: Lying, problems: readonly ClaimProblem[], scraps: readonly Date[]): Standing[] {
  const old: Standing[] = []
  const out: Standing[] = []
  for (const p of [...problems].sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime() || a.id.localeCompare(b.id))) {
    const live = p.status !== 'WAIVED'
    const row = p.claimLines.find((l) => l.inboundShipmentItemId === itemId)
    if (row) { out.push({ rowId: row.id, discrepancyId: p.id, status: p.status, quantity: row.quantity, held: row.held, failed: row.failed, passed: row.passed, scrapped: row.scrapped, live, changed: false }); continue }
    const units = Math.abs(p.quantityImpact ?? 0)
    if (p.inboundShipmentItemId !== itemId || units === 0 || !claimsPieces(p.reasonCode)) continue
    const s: Standing = { rowId: null, discrepancyId: p.id, status: p.status, quantity: units, held: 0, failed: 0, passed: 0, scrapped: byScrap(p.reportedAt, scraps) ? units : 0, live, changed: true }
    out.push(s)
    if (live && s.scrapped === 0) old.push(s)
  }
  // Counts that went down without a decision (an undone receipt): a claim never stands on more pieces than lie there.
  for (const place of ['held', 'failed', 'passed'] as const) {
    let over = claimedIn(out, place) - lying[place]
    for (const s of [...out].reverse()) {
      if (over <= 0) break
      if (!s.live || s[place] === 0) continue
      const n = Math.min(over, s[place]); s[place] -= n; s.changed = true; over -= n
    }
  }
  for (const s of old) layDown(s, lying, out, REPORT_ORDER)
  // Claimed before it was counted in: the bad pieces that came since are those.
  for (const s of out) if (s.live && s.rowId && placed(s) < s.quantity) layDown(s, lying, out, ['failed', 'held'])
  return out
}

const PROBLEM = { id: true, status: true, reasonCode: true, quantityImpact: true, reportedAt: true, inboundShipmentItemId: true, claimLines: { select: { id: true, inboundShipmentItemId: true, quantity: true, held: true, failed: true, passed: true, scrapped: true } } } as const

/** The claims of these lines, read in one go: nothing is written. `lying` must be the counts read with them. */
export async function readStandings(db: Db, lines: ReadonlyArray<{ id: string; lying: Lying }>): Promise<Map<string, Standing[]>> {
  const ids = lines.map((l) => l.id)
  if (ids.length === 0) return new Map()
  const problems = await db.inboundDiscrepancy.findMany({
    where: { reasonCode: { in: [...PIECE_REASONS] }, OR: [{ inboundShipmentItemId: { in: ids } }, { claimLines: { some: { inboundShipmentItemId: { in: ids } } } }] }, select: PROBLEM,
  })
  if (problems.length === 0) return new Map(ids.map((id) => [id, []]))
  const scraps = await db.inboundQcAction.findMany({ where: { inboundShipmentItemId: { in: ids }, action: 'SCRAP' }, select: { inboundShipmentItemId: true, createdAt: true } })
  return new Map(lines.map((l) => [l.id, standingsOf(l.id, l.lying,
    problems.filter((p) => p.inboundShipmentItemId === l.id || p.claimLines.some((c) => c.inboundShipmentItemId === l.id)),
    scraps.filter((x) => x.inboundShipmentItemId === l.id).map((x) => x.createdAt))]))
}

/** The claims of one locked line. */
export async function lineStandings(tx: Tx, itemId: string, lying: Lying): Promise<Standing[]> {
  return (await readStandings(tx, [{ id: itemId, lying }])).get(itemId) ?? []
}

/** Writes what changed; an older problem gets its row here. */
export async function saveStandings(tx: Tx, itemId: string, standings: readonly Standing[]): Promise<void> {
  for (const s of standings) {
    if (!s.changed) continue
    const data = { held: s.held, failed: s.failed, passed: s.passed, scrapped: s.scrapped }
    if (s.rowId) await tx.inboundClaimLine.update({ where: { id: s.rowId }, data })
    else await tx.inboundClaimLine.create({ data: { ...data, discrepancyId: s.discrepancyId, inboundShipmentItemId: itemId, quantity: s.quantity } })
  }
}

/**
 * `units` pieces go from one place to another. A scrap takes the claimed ones first (they are the bad ones); a pass takes the free
 * ones first. Returns how many of them stand in a claim. `lying` = the counts BEFORE the move.
 */
export function moveClaimed(standings: Standing[], lying: Lying, from: Place, to: Place, units: number): number {
  let left = to === 'scrapped' ? Math.min(units, claimedIn(standings, from)) : Math.max(0, units - freeIn(lying, standings, from))
  const moved = left
  for (const s of standings) {
    if (left <= 0) break
    if (!s.live || s[from] === 0) continue
    const n = Math.min(left, s[from])
    s[from] -= n; s[to] += n; s.changed = true; left -= n
  }
  return moved
}
