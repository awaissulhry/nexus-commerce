/** The names the sentences use (a test holds that none is missing here). */
export const FACT_NAMES = ['title', 'customer', 'supplier', 'what', 'number', 'time', 'count', 'entered', 'left', 'pieces'] as const
const NOTHING: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries(FACT_NAMES.map((name) => [name, ''])))

/**
 * The facts of a notification a sentence may quote by their own name ({customer}, {count}, {pieces} …): words as they are, a number by `amount`.
 * What the server did not write is left out of the sentence, never shown as a "{name}". Money and marks are no plain facts: they have their own words.
 */
export const plainFacts = (params: Readonly<Record<string, unknown>>, amount: (value: number) => string): Record<string, string> => ({
  ...NOTHING,
  ...Object.fromEntries(Object.entries(params).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value]] : typeof value === 'number' ? [[name, amount(value)]] : []))),
})
