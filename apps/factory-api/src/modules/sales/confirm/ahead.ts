import type { GateTarget } from '@nexus/factory-domain/compliance/gates/gate'
import { isCertificateCoverage } from '@nexus/factory-domain/compliance/requirements/rules'
import type { Issue } from '@nexus/factory-domain/core/errors'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { CommandTx } from '../../../core/command'
import { decideGate } from '../../compliance/gates/gate'
import { countryOf, marketOfCountry, readMarkets } from '../../compliance/gates/facts'
import { readLines } from '../portal-ordering/store'

/**
 * What stands in the way of an order, ALL of it at once: the look at a Confirm (./look) names every stop it has, and what would stop its Print
 * later, each with who solves it and the place where. A person then goes to each place once, and comes back to one press.
 *
 *   HELD               a line still lacks its product or its pieces: the window's own fields ask it
 *   INVOICE_ADDRESS    the customer has no invoice address: on the customer's page
 *   OTHER              any other problem that no reason passes (a price that does not read, an address in use that ended), in its own words
 *   CERTIFICATE        a product lacks what the law asks for the release: the Confirm goes on, the Print would stop
 */
export const AHEAD_CODES = ['HELD', 'INVOICE_ADDRESS', 'OTHER', 'CERTIFICATE'] as const
export type AheadCode = (typeof AHEAD_CODES)[number]

export interface Ahead {
  readonly code: AheadCode
  /** What it stops: this Confirm, or the Print after it. */
  readonly stops: 'CONFIRM' | 'PRINT'
  readonly words: string
  /** The record where it is solved (the customer's, the product's); null: in the window itself. */
  readonly on: { readonly type: 'Party' | 'Style'; readonly id: string; readonly label: string } | null
}

export const NO_INVOICE_ADDRESS = 'body/billToAddressId'

/** The stops of the Confirm itself: `held` = what the window's own fields still lack; `problems` = what its command answers beside the kit's checks. */
export async function confirmStops(tx: CommandTx, request: { readonly partyId: string }, held: string | null, problems: readonly Issue[]): Promise<Ahead[]> {
  const out: Ahead[] = held ? [{ code: 'HELD', stops: 'CONFIRM', words: held, on: null }] : []
  // Asked by itself too: a line that lacks its product hides every later check, and nobody should come back twice.
  const billTo = await tx.partyAddress.findFirst({ where: { partyId: request.partyId, status: 'ACTIVE', isDefaultBillTo: true }, select: { id: true } })
  const said = problems.find((problem) => problem.path === NO_INVOICE_ADDRESS)
  if (!billTo || said) {
    const party = await tx.party.findUnique({ where: { id: request.partyId }, select: { legalName: true, tradeName: true } })
    out.push({ code: 'INVOICE_ADDRESS', stops: 'CONFIRM', words: said?.message ?? 'The customer has no default invoice address: add one or choose it.', on: { type: 'Party', id: request.partyId, label: party?.tradeName ?? party?.legalName ?? '' } })
  }
  for (const problem of problems) if (problem !== said && !out.some((entry) => entry.words === problem.message)) out.push({ code: 'OTHER', stops: 'CONFIRM', words: problem.message, on: null })
  return out
}

/** What would stop the Print of these lines: each product once, with the law's own words of what it lacks (the gate of the release asks the same). */
export async function printStops(tx: CommandTx, request: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly shipToAddressId: string | null }, now: Date): Promise<Ahead[]> {
  const lines = (await readLines(tx, [request.id])).filter((line) => line.styleId !== null)
  if (lines.length === 0) return []
  const styles = await tx.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId!))] } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } })
  const address = await tx.partyAddress.findFirst({ where: request.shipToAddressId ? { id: request.shipToAddressId, partyId: request.partyId } : { partyId: request.partyId, status: 'ACTIVE', isDefaultShipTo: true }, select: { country: true } })
  const destination = countryOf(address)
  const market = marketOfCountry(destination, await readMarkets(tx))
  const out: Ahead[] = []
  const colours = new Map((await tx.colourway.findMany({ where: { id: { in: lines.flatMap((line) => (line.colourwayId ? [line.colourwayId] : [])) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  for (const style of styles) {
    // Each colour and size the lines name; a line without a size yet (made to measure, or later) is asked for its colour.
    const targets = new Map<string, GateTarget>()
    for (const line of lines.filter((entry) => entry.styleId === style.id)) {
      for (const size of line.sizes.length > 0 ? line.sizes.map((entry) => entry.size) : [null]) {
        const colour = line.colourwayId ? (colours.get(line.colourwayId) ?? null) : null
        const key = `${line.colourwayId ?? ''}|${size ?? ''}`
        targets.set(key, { key, label: [colour, size].filter(Boolean).join(' ') || style.code, colourwayId: line.colourwayId, colourwayCode: colour, size, destination, market, sellsThere: false })
      }
    }
    const { decision } = await decideGate(tx, {
      gate: 'WORK_ORDER_RELEASE',
      subjectType: 'WorkOrder',
      subjectId: request.id,
      subjectWords: style.code,
      companyId: request.companyId,
      siteId: null,
      styleId: style.id,
      targets: [...targets.values()].slice(0, 40),
      day: businessDate(now),
      now,
    })
    // Its label and its papers are asked when the work orders are there; the certificate takes days: it is said now.
    const missing = decision.lines.find((line) => line.blocks && line.state === 'MISSING' && isCertificateCoverage(line.requirement))
    if (missing) out.push({ code: 'CERTIFICATE', stops: 'PRINT', words: missing.message, on: { type: 'Style', id: style.id, label: `${style.code} · ${style.name}` } })
  }
  return out
}
