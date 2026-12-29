/**
 * What a request keeps of a cost by hand (QuoteApproval.details, the MARGIN_FLOOR rule): the lines, and who wrote it (ids, never a figure). The person
 * who wrote it does not decide it: their own figure is what is asked about.
 */
export interface AskedCost {
  readonly lines: number[]
  readonly by: readonly string[]
}

export function askedCostOf(details: unknown): AskedCost | null {
  const rules = (details as { rules?: unknown } | null | undefined)?.rules
  if (!Array.isArray(rules)) return null
  const rule = rules.find((one: { ownCost?: unknown } | null) => one?.ownCost === true) as { lines?: unknown; costBy?: unknown } | undefined
  if (!rule) return null
  const lines = Array.isArray(rule.lines) ? rule.lines.flatMap((line: { seq?: unknown } | null) => (typeof line?.seq === 'number' ? [line.seq] : [])) : []
  return { lines, by: Array.isArray(rule.costBy) ? rule.costBy.filter((id): id is string => typeof id === 'string') : [] }
}

/** The details of a request with who wrote the cost that it asks about. */
export const withCostBy = <Details extends { readonly rules: readonly object[] }>(details: Details, by: readonly string[]): Details => ({ ...details, rules: details.rules.map((rule) => ('ownCost' in rule ? { ...rule, costBy: [...by] } : rule)) })
