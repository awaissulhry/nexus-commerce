export interface Sums { spend: number; sales: number; orders: number; clicks: number }
/** The one money of some campaigns; null when they pay in two kinds, or when a person may not see money. */
export function addUsefulKinds(cs: ReadonlyArray<{ currency: string | null; places: Partial<Record<string, { spendCents?: number }>> }>): string | null {
  const paid = cs.filter((c) => Object.values(c.places).some((p) => (p?.spendCents ?? 0) > 0)), kinds = [...new Set(paid.map((c) => c.currency ?? 'EUR'))]
  return kinds.length === 1 ? kinds[0]! : kinds.length ? null : cs.some((c) => Object.values(c.places).some((p) => p?.spendCents !== undefined)) ? 'EUR' : null
}
