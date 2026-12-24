/** Cents in words: "€49.90", "£12.00", "80.00 PLN". */
const SIGN: Record<string, string> = { EUR: '€', GBP: '£', USD: '$' }
export const money = (value: number, currency: string) => (SIGN[currency] ? `${SIGN[currency]}${(value / 100).toFixed(2)}` : `${(value / 100).toFixed(2)} ${currency}`)
