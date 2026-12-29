/**
 * Which pairs of numbers of an answer give a secret away: a sum, a difference, a product or a quotient of two of them (a percent also as
 * a part of 1) is one of the `secrets`, or one number is with a rate that everybody knows (`rates`: the sales tax). For the tests of rights.
 */
export function countsFrom(answer: unknown, secrets: readonly number[], rates: readonly number[] = []): string[] {
  const all: Array<[string, number]> = [], walk = (v: unknown, at: string): void => { if (typeof v === 'number' && Number.isFinite(v) && v !== 0) all.push([at, v]); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`) }
  walk(answer, '')
  for (const r of rates) all.push([`tax ${r}`, r], [`with tax ${r}`, 1 + r], [`tax in it ${r}`, r / (1 + r)])
  // Half a percent off is still the secret: a percent is said with one digit.
  const near = (x: number) => secrets.some((s) => Math.abs(Math.abs(x) - s) <= s * 0.005), out: string[] = []
  for (const [a, x] of all) {
    if (near(x)) out.push(a)
    for (const [b, y] of all) if (a !== b) for (const [how, z] of [['+', x + y], ['-', x - y], ['×', x * y], ['÷', x / y], ['× %', (x * y) / 100], ['÷ %', (x / y) * 100]] as const) if (near(z)) out.push(`${a} ${how} ${b}`)
  }
  return out
}
