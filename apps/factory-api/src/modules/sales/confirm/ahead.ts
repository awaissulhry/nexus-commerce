import type { GateTarget } from '@nexus/factory-domain/compliance/gates/gate'
import { isCertificateCoverage } from '@nexus/factory-domain/compliance/requirements/rules'
import type { Issue } from '@nexus/factory-domain/core/errors'
import type { CommandTx } from '../../../core/command'
import { decideGate } from '../../compliance/gates/gate'
import { countryOf, marketOfCountry, readMarkets } from '../../compliance/gates/facts'
import type { PlannedLine } from '@nexus/factory-domain/sales/portal-ordering/office'
import { leathersNotListed, type PickedLeather } from '../../product/leathers/not-listed'
import { pickedLeatherWord, requestLineLeathersOf } from '../portal-ordering/choice-leather'
import { readLines } from '../portal-ordering/store'
import { companyDay } from '../../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * What stands in the way of an order, ALL of it at once: the look at a Confirm (./look) names every stop it has, and what would stop its Print
 * later, each with who solves it and the place where. A person then goes to each place once, and comes back to one press.
 *
 *   HELD               a line still lacks its product or its pieces: the window's own fields ask it
 *   INVOICE_ADDRESS    the customer's invoice address cannot be used (it ended, or waits for our check): on the customer's page
 *   OTHER              any other problem that no reason passes (a price that does not read, an address in use that ended), in its own words
 *   CERTIFICATE        a product lacks what the law asks for the release: the Confirm goes on, the Print would stop
 *   PROTECTION         nobody said yet if a product protects its rider: the Confirm goes on, the Print asks
 *   LEATHER            the leather of a line is not in its product's list of materials: nothing stops, and the works would make another one
 */
export const AHEAD_CODES = ['HELD', 'INVOICE_ADDRESS', 'OTHER', 'CERTIFICATE', 'PROTECTION', 'LEATHER'] as const
export const AHEAD_STOPS = ['CONFIRM', 'PRINT', 'NOTHING'] as const
export type AheadCode = (typeof AHEAD_CODES)[number]

export interface Ahead {
  readonly code: AheadCode
  /** What it stops: this Confirm, or the Print after it; NOTHING: what is made would not be what is ordered. */
  readonly stops: (typeof AHEAD_STOPS)[number]
  readonly words: string
  /** The record where it is solved (the customer's, the product's); null: in the window itself. */
  readonly on: { readonly type: 'Party' | 'Style'; readonly id: string; readonly label: string } | null
  /** LEATHER: what the line is ordered in, and what the list says. */
  readonly leather?: { readonly ordered: string; readonly listed: string } | undefined
}

export const NO_INVOICE_ADDRESS = 'body/billToAddressId'

/** The stops of the Confirm itself: `held` = what the window's own fields still lack; `problems` = what its command answers beside the kit's checks. */
export async function confirmStops(tx: CommandTx, request: { readonly partyId: string }, held: string | null, problems: readonly Issue[]): Promise<Ahead[]> {
  const out: Ahead[] = held ? [{ code: 'HELD', stops: 'CONFIRM', words: held, on: null }] : []
  // An address that is chosen and cannot be used. None at all is no stop: the window asks whether it comes later (sales/orders/order-stops).
  const said = problems.find((problem) => problem.path === NO_INVOICE_ADDRESS)
  if (said) {
    const party = await tx.party.findUnique({ where: { id: request.partyId }, select: { legalName: true, tradeName: true } })
    out.push({ code: 'INVOICE_ADDRESS', stops: 'CONFIRM', words: said.message, on: { type: 'Party', id: request.partyId, label: party?.tradeName ?? party?.legalName ?? '' } })
  }
  for (const problem of problems) if (problem !== said && !out.some((entry) => entry.words === problem.message)) out.push({ code: 'OTHER', stops: 'CONFIRM', words: problem.message, on: null })
  return out
}

/** What would stop the Print of these lines: each product once, with the law's own words of what it lacks (the gate of the release asks the same). */
export async function printStops(tx: CommandTx, request: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly shipToAddressId: string | null }, now: Date): Promise<Ahead[]> {
  const lines = (await readLines(tx, [request.id])).flatMap((line) => (line.styleId === null ? [] : [{ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((entry) => entry.size) }]))
  if (lines.length === 0) return []
  const address = await tx.partyAddress.findFirst({ where: request.shipToAddressId ? { id: request.shipToAddressId, partyId: request.partyId } : { partyId: request.partyId, status: 'ACTIVE', isDefaultShipTo: true }, select: { country: true } })
  const missing = await certificatesMissing(tx, { id: request.id, companyId: request.companyId, destination: countryOf(address) }, lines, now)
  return missing.map((row) => ({ code: row.notSaid ? 'PROTECTION' : 'CERTIFICATE', stops: 'PRINT', words: row.words, on: { type: 'Style', id: row.style.id, label: `${row.style.code} · ${row.style.name}` } }))
}

/** The lines whose leather is not in their product's list of materials: said here, because nobody else would before it is cut. */
export async function leatherAhead(tx: CommandTx, request: { readonly id: string }, planned: readonly Pick<PlannedLine, 'requestLineId' | 'styleId'>[]): Promise<Ahead[]> {
  const lines = await readLines(tx, [request.id])
  const leathers = await requestLineLeathersOf(tx, lines)
  // The products it is made of: those this Confirm makes (one the office picks in the window: the leather then in the customer's words); while
  // nothing can be planned yet, the row's own.
  const picked = lines.flatMap((line): PickedLeather[] => {
    const own = leathers.get(line.id)
    const made = planned.filter((entry) => entry.requestLineId === line.id).map((entry) => entry.styleId)
    const styles = new Set(made.length > 0 ? made : line.styleId !== null ? [line.styleId] : [])
    return [...styles].flatMap((styleId): PickedLeather[] => {
      if (own && (styleId === line.styleId || line.kind === 'CATALOGUE')) return [{ styleId, valueId: own.valueId }]
      const words = pickedLeatherWord(line.choices)
      return words === null ? [] : [{ styleId, words }]
    })
  })
  return (await leathersNotListed(tx, picked)).map(({ style, ordered, listed }): Ahead => {
    const leather = { ordered, listed: listed.join(', ') }
    return { code: 'LEATHER', stops: 'NOTHING', words: `${style.name} is ordered in ${leather.ordered}; its list of materials says ${leather.listed}.`, on: { type: 'Style', id: style.id, label: style.name }, leather }
  })
}

export interface CertificateMissing {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  readonly words: string
  /** Nobody said yet if it protects its rider: that is asked first, and whether it needs a certificate follows from the answer. */
  readonly notSaid: boolean
}
/** The products of an order (or of a sent one) that lack the certificate the law asks for before the work starts. */
export async function certificatesMissing(
  db: Parameters<typeof decideGate>[0],
  subject: { readonly id: string; readonly companyId: string; readonly destination: string | null },
  lines: readonly { readonly styleId: string; readonly colourwayId: string | null; readonly sizes: readonly string[] }[],
  now: Date,
): Promise<CertificateMissing[]> {
  const styles = await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, code: true, name: true, protectionSaid: true }, orderBy: { code: 'asc' } })
  const { destination } = subject
  const market = marketOfCountry(destination, await readMarkets(db))
  const out: CertificateMissing[] = []
  const colours = new Map((await db.colourway.findMany({ where: { id: { in: lines.flatMap((line) => (line.colourwayId ? [line.colourwayId] : [])) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  for (const { protectionSaid, ...style } of styles) {
    // Each colour and size the lines name; a line without a size yet (made to measure, or later) is asked for its colour.
    const targets = new Map<string, GateTarget>()
    for (const line of lines.filter((entry) => entry.styleId === style.id)) {
      for (const size of line.sizes.length > 0 ? line.sizes : [null]) {
        const colour = line.colourwayId ? (colours.get(line.colourwayId) ?? null) : null
        const key = `${line.colourwayId ?? ''}|${size ?? ''}`
        targets.set(key, { key, label: [colour, sizeShown(size)].filter(Boolean).join(' ') || style.code, colourwayId: line.colourwayId, colourwayCode: colour, size, destination, market, sellsThere: false })
      }
    }
    const { decision } = await decideGate(db, {
      gate: 'WORK_ORDER_RELEASE',
      subjectType: 'WorkOrder',
      subjectId: subject.id,
      subjectWords: style.code,
      companyId: subject.companyId,
      siteId: null,
      styleId: style.id,
      targets: [...targets.values()].slice(0, 40),
      day: await companyDay(db, subject.companyId, now),
      now,
    })
    // Its label and its papers are asked when the work orders are there; the certificate takes days: it is said now.
    const missing = decision.lines.find((line) => line.blocks && line.state === 'MISSING' && isCertificateCoverage(line.requirement))
    if (missing) out.push({ style, words: missing.message, notSaid: !protectionSaid })
  }
  return out
}
