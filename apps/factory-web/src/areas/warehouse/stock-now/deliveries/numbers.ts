/**
 * Quantities as texts, four figures behind the point, added and compared exactly (whole ten-thousandths as BigInt): a browser number would
 * make 0.1 + 0.2 something else, and a missing metre is money.
 */
const PLAIN = /^\d{1,14}(\.\d{1,4})?$/
const SCALE = 10_000n

export const isDecimal = (value: string): boolean => PLAIN.test(value)
const units = (value: string): bigint => {
  const negative = value.startsWith('-')
  const [whole, part = ''] = value.replace('-', '').split('.') as [string, string?]
  const all = BigInt(whole) * SCALE + BigInt((part + '0000').slice(0, 4))
  return negative ? -all : all
}
const text = (value: bigint): string => {
  const sign = value < 0n ? '-' : ''
  const all = value < 0n ? -value : value
  const part = (all % SCALE).toString().padStart(4, '0').replace(/0+$/, '')
  return `${sign}${all / SCALE}${part ? `.${part}` : ''}`
}
export const asDecimal = (value: string): string => text(units(value))
export const sumDecimals = (values: readonly string[]): string => text(values.reduce((sum, value) => sum + units(value), 0n))
export const subtractDecimals = (from: string, take: string): string => text(units(from) - units(take))
export const compareDecimals = (a: string, b: string): number => (units(a) < units(b) ? -1 : units(a) > units(b) ? 1 : 0)
/** a × b ÷ by, rounded down to four figures. */
export const multiplyDecimals = (a: string, b: string, by: number): string => text((units(a) * units(b)) / (SCALE * BigInt(by)))
