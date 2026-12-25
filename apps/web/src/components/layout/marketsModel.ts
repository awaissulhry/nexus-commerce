/** The markets of a channel by part of the world, and the search in them. Pure. */
const REGIONS: ReadonlyArray<{ name: string; codes: readonly string[] }> = [
  { name: 'Europe', codes: ['IT', 'DE', 'FR', 'ES', 'UK', 'NL', 'SE', 'PL', 'BE', 'AT', 'CH', 'IE', 'TR'] },
  { name: 'Americas', codes: ['US', 'CA', 'MX', 'BR'] }, { name: 'Middle East', codes: ['AE', 'SA'] }, { name: 'Asia and the Pacific', codes: ['JP', 'AU', 'HK', 'SG', 'MY'] },
]
/** A market that no region names stands under "Other", so a new one is never lost. */
export function marketsByRegion(markets: ReadonlyMap<string, number>, names: Record<string, string>, search: string): Array<{ name: string; rows: Array<[string, number]> }> {
  const q = search.trim().toLowerCase(), fits = (code: string) => !q || code.toLowerCase().includes(q) || (names[code] ?? '').toLowerCase().includes(q)
  const known = new Set(REGIONS.flatMap((one) => one.codes)), row = (code: string): [string, number] => [code, markets.get(code) ?? 0]
  return [...REGIONS.map((one) => ({ name: one.name, rows: one.codes.filter((code) => markets.has(code) && fits(code)).map(row) })), { name: 'Other', rows: [...markets.keys()].filter((code) => !known.has(code) && fits(code)).map(row) }].filter((one) => one.rows.length)
}
