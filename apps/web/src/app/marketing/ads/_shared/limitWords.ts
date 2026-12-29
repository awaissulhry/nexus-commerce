/**
 * A limit of the person's own, as the write gate names it ("bid 6000¢ exceeds the 180¢ ceiling (Campaign.maxBidCents on
 * c1)"), in the words of a page. The gate says no currency, so none is guessed. A sentence of another form stays as it is.
 */
export function limitWords(reason: string): string {
  const m = /^bid (\d+)¢ (exceeds the|is below the) (\d+)¢ (?:ceiling|floor) \((.*)\)$/.exec(reason.trim())
  if (!m) return reason
  const of = m[4]!.startsWith('Campaign.') ? ' for its campaign' : '', at = (c: string) => (Number(c) / 100).toFixed(2)
  return `A bid of ${at(m[1]!)} is ${m[2] === 'exceeds the' ? 'over the highest' : 'under the lowest'} bid you set${of}, ${at(m[3]!)}`
}
