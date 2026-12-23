import { capAt, scannedOperations, standingKey, type DefectLine, type ScanFact, type ScanOperation } from '../scans/rules'

/**
 * How many garments of a basket are at a step (`null`: at the end of its route, Ready to ship). The one count of it: the worker's page, the
 * final check, the boards and what the customer reads all say this number, never the one printed on the basket's card.
 *
 *   what the step before passed on (its standing report's good; the basket's garments at the first step, or where the step before is not reported)
 *   never more than any standing report from the step on calls good: a garment found bad there is none because the rest came back
 *   a count corrected AFTER later steps were reported: those steps counted the basket while it was bigger, so what each of them found bad comes off
 *   the corrected count, one after the other (twelve; the second step counts eleven good, one bad; the basket comes back and the first step is
 *   corrected to eleven good, one bad: ten are left, not eleven). This is the only place that takes a later loss off.
 *
 * `flow` is the basket's flow (production/bundles/split bundleFlow: split off garments are gone, garments of a finished rework are back).
 */
export function garmentsAt(basket: BasketId, route: readonly ScanOperation[], stepId: string | null, flow: BasketFlowFacts): number {
  const step = stepId === null ? null : route.find((operation) => operation.id === stepId)
  if (step === undefined) return flow.quantity
  const cap = step ? capAt(route, step, { code: basket.code, quantity: flow.quantity }, flow.standing, basket.id) : null
  const reports = scannedOperations(route)
    .flatMap((operation) => {
      const report = flow.standing.get(standingKey(basket.id, operation.id))
      return report ? [{ seq: operation.seq, report }] : []
    })
    .sort((a, b) => a.seq - b.seq)
  const good = reports.filter(({ seq }) => step === null || seq >= step.seq).map(({ report }) => report.goodQuantity)
  const corrected = reports
    .filter(({ report }) => report.kind === 'CORRECTION')
    .map((count) =>
      reports
        .filter(({ seq, report }) => seq > count.seq && report.serverTime.getTime() < count.report.serverTime.getTime())
        .reduce((left, { report }) => {
          const bad = report.scrapQuantity + report.reworkQuantity
          return left < report.goodQuantity + bad ? left - bad : Math.min(left, report.goodQuantity)
        }, count.report.goodQuantity),
    )
  return Math.max(0, Math.min(flow.quantity, ...(cap?.ok ? [cap.cap] : []), ...good, ...corrected))
}

type BasketId = { readonly id: string; readonly code: string }
type BasketFlowFacts = { readonly quantity: number; readonly standing: ReadonlyMap<string, ScanFact> }
/** The counts of one report, as a correction asks them. */
type StepCounts = Pick<ScanFact, 'goodQuantity' | 'scrapQuantity' | 'reworkQuantity'>

/** How many garments are left at the step once its count is corrected to `counts` (now: after every report that stands). */
export function leftAfterCount(basket: BasketId, route: readonly ScanOperation[], stepId: string, flow: BasketFlowFacts, counts: StepCounts): number {
  const key = standingKey(basket.id, stepId)
  const counted = flow.standing.get(key)
  if (!counted) return garmentsAt(basket, route, stepId, flow)
  const newest = Math.max(...[...flow.standing.values()].map((report) => report.serverTime.getTime()))
  const corrected: ScanFact = { ...counted, ...counts, kind: 'CORRECTION', serverTime: new Date(newest + 1) }
  return garmentsAt(basket, route, stepId, { quantity: flow.quantity, standing: new Map([...flow.standing, [key, corrected]]) })
}

/**
 * A basket that came back is counted at this step already, and one count stands for each step. A garment found bad now is a loss that count does
 * not hold: these are the counts that hold both, as a correction of it asks them. They stay the count of THIS step (twelve printed, one found bad now:
 * eleven good), also when a later step found another one bad: that loss is the later step's, and garmentsAt takes it off (`left`: ten). Where a later
 * step passed on less without saying why, the count goes down until the garments that are there come out right. The same reason stands once, with both
 * its garments.
 */
export function cameBackCounts(input: {
  readonly basket: BasketId
  readonly route: readonly ScanOperation[]
  readonly stepId: string
  readonly flow: BasketFlowFacts
  readonly standing: Pick<ScanFact, 'goodQuantity'>
  readonly standingLines: readonly DefectLine[]
  readonly found: readonly DefectLine[]
}): { readonly good: number; readonly scrap: number; readonly rework: number; readonly lines: DefectLine[]; readonly left: number } {
  const joined = new Map<string, DefectLine>()
  for (const line of [...input.standingLines, ...input.found]) {
    const key = [line.kind, line.reason, line.causedAtOperationId ?? ''].join('|')
    joined.set(key, { ...line, quantity: (joined.get(key)?.quantity ?? 0) + line.quantity })
  }
  const lines = [...joined.values()]
  const sum = (list: readonly DefectLine[], kind?: DefectLine['kind']) => list.reduce((total, line) => total + (kind === undefined || line.kind === kind ? line.quantity : 0), 0)
  const [scrap, rework, found] = [sum(lines, 'SCRAP'), sum(lines, 'REWORK'), sum(input.found)]
  const left = Math.max(0, garmentsAt(input.basket, input.route, input.stepId, input.flow) - found)
  let good = Math.max(0, input.standing.goodQuantity - found)
  while (good > left && leftAfterCount(input.basket, input.route, input.stepId, input.flow, { goodQuantity: good, scrapQuantity: scrap, reworkQuantity: rework }) > left) good -= 1
  return { good, scrap, rework, lines, left }
}

/**
 * The new count as the call for it says it, the same in every language: good ones, bad ones and those to repair as signs with their numbers, each
 * reason in English and, where it differs, in the words of who counted.
 */
export function newCountNote(count: { readonly good: number }, found: readonly DefectLine[], labelsOf: (line: DefectLine) => readonly string[]): string {
  const said = (kind: DefectLine['kind'], sign: string) =>
    found.filter((line) => line.kind === kind).map((line) => `${sign} ${line.quantity} ${[...new Set(labelsOf(line))].join(' / ')}`)
  return [`✓ ${count.good}`, ...said('SCRAP', '✗'), ...said('REWORK', '↻')].join(' · ')
}
