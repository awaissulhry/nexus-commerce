/**
 * Quality check › "Claim to supplier" for many pieces (POST /api/fulfillment/inbound/qc-claim, services/supply/inbound-claim-many.ts).
 * Pure: which pieces can be claimed, one claim for each shipment, the body of the press and its answer in words.
 *
 * A piece that stands in a claim already is never in the plan. A shipment without a supplier has nobody to claim from. Nothing is sent
 * to the supplier: the claim stands in Problems, and a person writes from there.
 */
import { claimedIn, clampTake, euro, planCents, planUnits, unclaimedIn, unitsIn, type PlanLine, type QcBucket, type QcRow } from './qcModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** The ticked lines with their free pieces. */
export const claimPlan = (rows: readonly QcRow[], b: QcBucket): PlanLine[] =>
  rows.filter((r) => hasSupplier(r) && unclaimedIn(r, b) > 0).map((r) => ({ row: r, seen: unitsIn(r, b), take: unclaimedIn(r, b), lot: '', bin: '' }))
/** "Own production" is no supplier: there is nobody to ask. */
const hasSupplier = (r: QcRow) => !!r.supplier && r.supplier !== 'Own production'

export const setClaimTake = (plan: readonly PlanLine[], id: string, b: QcBucket, v: string | number): PlanLine[] =>
  plan.map((l) => (l.row.id === id ? { ...l, take: clampTake(v, unclaimedIn(l.row, b)) } : l))

/** Why the button is held, or null. */
export function claimHeld(rows: readonly QcRow[], b: QcBucket): string | null {
  if (claimPlan(rows, b).length) return null
  return rows.some((r) => unclaimedIn(r, b) > 0) ? 'No supplier stands on these shipments: there is nobody to claim from' : 'All these pieces stand in a claim already'
}

/** What of the ticked lines is not in the claim, in words; null: everything is. */
export function leftOutWords(rows: readonly QcRow[], b: QcBucket): string | null {
  const claimed = rows.reduce((n, r) => n + (hasSupplier(r) ? claimedIn(r, b) : 0), 0)
  const alone = rows.filter((r) => !hasSupplier(r))
  const parts = [
    claimed ? `${plural(claimed, 'piece')} ${claimed === 1 ? 'stands' : 'stand'} in a claim already` : null,
    alone.length ? `${alone.map((r) => r.sku).join(', ')}: no supplier on the shipment` : null,
  ].filter(Boolean)
  return parts.length ? `Left out: ${parts.join('; ')}.` : null
}

export interface ClaimGroup { shipmentId: string; supplier: string; title: string; lines: PlanLine[]; units: number; money: string }
/** One claim for each shipment, in the order the lines stand in. */
export function claimGroups(plan: readonly PlanLine[]): ClaimGroup[] {
  const by = new Map<string, PlanLine[]>()
  for (const l of plan) by.set(l.row.shipmentId, [...(by.get(l.row.shipmentId) ?? []), l])
  return [...by].map(([shipmentId, lines]) => {
    const m = planCents(lines)
    return { shipmentId, supplier: lines[0].row.supplier ?? '', title: lines[0].row.shipmentTitle, lines, units: planUnits(lines), money: `${euro(m.cents)}${m.unpriced ? ` + ${plural(m.unpriced, 'line')} not priced` : ''}` }
  })
}

export function claimTitle(groups: readonly ClaimGroup[]): string {
  const units = groups.reduce((n, g) => n + g.units, 0), claims = groups.filter((g) => g.units > 0).length
  return claims > 1 ? `Claim ${plural(units, 'piece')} in ${claims} claims` : `Claim ${plural(units, 'piece')} from the supplier`
}

export const claimBody = (plan: readonly PlanLine[], b: QcBucket, reason: string) => ({
  reason: reason.trim(),
  lines: plan.filter((l) => l.take > 0).map((l) => ({ shipmentId: l.row.shipmentId, itemId: l.row.id, from: b, quantity: l.take, expectedQuantity: l.seen })),
})

export interface ClaimAnswer {
  claims?: Array<{ shipmentId: string; discrepancyId: string; supplier: string; shipment: string; lines: number; units: number }>
  refused?: Array<{ shipmentId: string; code: string; error: string }>
  error?: string
}

/** "1 claim for Riders Gear: 5 pieces. Nothing is sent: write to the supplier from Problems." */
export function claimDone(a: ClaimAnswer): string | null {
  const made = a.claims ?? []
  if (!made.length) return null
  const each = made.map((c) => `${c.supplier}, ${c.shipment}: ${plural(c.units, 'piece')}`)
  return `${plural(made.length, 'claim')} made. ${each.slice(0, 3).join('; ')}${each.length > 3 ? ` and ${each.length - 3} more` : ''}.`
}
export const NOT_SENT = 'Nothing was sent. Open the claim in Problems to print it or to write to the supplier.'

/** Why there is no claim for the rest: the server's sentences; an answer that never came is safe to send again. */
export function claimRefusal(status: number | null, a: ClaimAnswer | null): { title: string; text: string; reload: boolean } {
  if (status === null) return { title: 'No answer yet', text: 'Nexus did not answer. Try again: the same press is sent again, so each claim is made once.', reload: false }
  if (status === 403) return { title: 'Nothing was claimed', text: 'You need the "Manage inbound" right to claim pieces.', reload: false }
  const refused = a?.refused ?? []
  const some = (a?.claims ?? []).length > 0
  return { title: some ? `${plural(refused.length, 'shipment')} without a claim` : 'Nothing was claimed', text: refused.map((r) => r.error).join(' ') || a?.error || `Nexus answered ${status}.`, reload: refused.some((r) => r.code === 'COUNT_MOVED' || r.code === 'ALREADY_CLAIMED' || r.code === 'NOT_FOUND') }
}
