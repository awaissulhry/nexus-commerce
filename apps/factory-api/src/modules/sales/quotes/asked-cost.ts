import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { QUOTES_APPROVE } from '@nexus/factory-domain/sales/quotes/permissions'
import { holdersOf } from '../../../platform/tasks/ask-holder'

/**
 * What a request keeps of a cost by hand (QuoteApproval.details, the MARGIN_FLOOR rule): the lines it asks about, and who wrote each one's cost
 * (ids, never a figure). Whoever wrote it does not decide it while somebody else may: their own figure is what is asked about.
 */
export interface HandCost {
  readonly seq: number
  readonly by: string | null
}

/** The lines a request asks about because a person wrote their cost; null: it does not ask for that. */
export function askedCostOf(details: unknown): readonly HandCost[] | null {
  const rules = (details as { rules?: unknown } | null | undefined)?.rules
  if (!Array.isArray(rules)) return null
  const rule = rules.find((one: { ownCost?: unknown } | null) => one?.ownCost === true) as { byHand?: unknown } | undefined
  if (!rule) return null
  return Array.isArray(rule.byHand) ? rule.byHand.flatMap((line: { seq?: unknown; by?: unknown } | null) => (typeof line?.seq === 'number' ? [{ seq: line.seq, by: typeof line.by === 'string' ? line.by : null }] : [])) : []
}

/** The details of a request with the lines whose cost it asks about, and who wrote each. */
export const withHandCosts = <Details extends { readonly rules: readonly object[] }>(details: Details, byHand: readonly HandCost[]): Details => ({
  ...details,
  rules: details.rules.map((rule) => ('ownCost' in rule ? { ...rule, byHand: byHand.map((line) => ({ ...line })) } : rule)),
})

const wroteOf = (asked: readonly HandCost[], person: string): number => asked.filter((line) => line.by === person).length

/**
 * May this person not decide it, for they wrote what it costs? Held while somebody else may decide who wrote fewer of these costs. When all who may
 * decide wrote as much of it, one of them decides, and the history says so: a quote never waits for nobody.
 */
export function costHeld(asked: readonly HandCost[] | null, person: string, deciders: Iterable<string>): boolean {
  const mine = asked ? wroteOf(asked, person) : 0
  return mine > 0 && [...deciders].some((other) => other !== person && wroteOf(asked!, other) < mine)
}

type Reader = Parameters<typeof holdersOf>[0]
interface Asked {
  readonly details: unknown
  readonly createdById: string | null
}

/** Who may decide this quote's margin question: they approve quotes over its company and customer, and see margins. */
export const marginApproversOf = async (db: Reader, quote: { readonly companyId: string; readonly partyId: string }, now: Date): Promise<ReadonlySet<string>> =>
  new Set(await holdersOf(db, { permission: QUOTES_APPROVE, also: [grainPermission('margin')], roleFirst: null, companyId: quote.companyId, partyId: quote.partyId }, now))

/** The people who do not decide this request, for they wrote what it costs (`costHeld`; nobody decides their own request). */
export async function costHeldFor(db: Reader, request: Asked, quote: { readonly companyId: string; readonly partyId: string }, now: Date): Promise<string[]> {
  const asked = askedCostOf(request.details)
  const writers = [...new Set((asked ?? []).flatMap((line) => (line.by ? [line.by] : [])))]
  if (writers.length === 0) return []
  const deciders = [...(await marginApproversOf(db, quote, now))].filter((person) => person !== request.createdById)
  return writers.filter((person) => costHeld(asked, person, deciders))
}
