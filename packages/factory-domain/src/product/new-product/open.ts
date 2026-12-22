import { mayStayEmpty } from './rules'

/**
 * What is still open on a product, what each open thing stops, and which right solves it (apps/factory-api product/new-product open.ts; the
 * card "What is still open" of a product, and the words after "Make it"). Pure.
 *
 *   NOTHING   it may stay empty: the product is ordered, printed and made without it
 *   ASKS      the print asks first; a person who may passes it
 *   RELEASE   the product stays a draft until it is there
 *   LAW       the first print stops until it is there: nobody passes it
 */
export const OPEN_CODES = ['CLASS', 'LEATHER', 'CHECK', 'CERTIFICATE', 'RELEASE', 'LABEL', 'PICTURE', 'PRICE', 'MATERIALS', 'ROUTE'] as const
export type OpenCode = (typeof OPEN_CODES)[number]
export const OPEN_STOPS = ['NOTHING', 'ASKS', 'RELEASE', 'LAW'] as const
export type OpenStop = (typeof OPEN_STOPS)[number]

/** Who can solve it: the right it needs. DRAFT: whoever may write the product's draft (its manager, or the designer while it is a draft). */
export const OPEN_SOLVERS = ['DRAFT', 'RELEASE', 'CERTIFICATE', 'LABEL', 'PRICE'] as const
export type OpenSolver = (typeof OPEN_SOLVERS)[number]

const RULES: Readonly<Record<OpenCode, { readonly stops: OpenStop; readonly solver: OpenSolver }>> = Object.freeze({
  CLASS: { stops: 'RELEASE', solver: 'DRAFT' },
  LEATHER: { stops: 'RELEASE', solver: 'DRAFT' },
  CHECK: { stops: 'RELEASE', solver: 'DRAFT' },
  CERTIFICATE: { stops: 'LAW', solver: 'CERTIFICATE' },
  RELEASE: { stops: 'ASKS', solver: 'RELEASE' },
  LABEL: { stops: 'ASKS', solver: 'LABEL' },
  PICTURE: { stops: 'NOTHING', solver: 'DRAFT' },
  PRICE: { stops: 'NOTHING', solver: 'PRICE' },
  MATERIALS: { stops: 'NOTHING', solver: 'DRAFT' },
  ROUTE: { stops: 'NOTHING', solver: 'DRAFT' },
})

export interface OpenFacts {
  /** It is in use: a revision of it is released. */
  readonly released: boolean
  /** What holds the release of its draft (the release gate's blockers), each with its own words. */
  readonly blockers: readonly { readonly code: string; readonly message: string }[]
  /** The law asks a certificate, and none covers every colour and size today. */
  readonly certificateMissing: boolean
  readonly label: boolean
  readonly pictures: number
  /** Somebody typed a price of it. Never the amount. */
  readonly priced: boolean
  readonly materials: number
  readonly steps: number
}

export interface OpenThing {
  readonly code: OpenCode
  readonly stops: OpenStop
  readonly solver: OpenSolver
  /** CHECK: what is wrong, in the release check's own words. */
  readonly words: string | null
}

/** The open things, what stops the most first. */
export function openThings(facts: OpenFacts): OpenThing[] {
  const thing = (code: OpenCode, words: string | null = null): OpenThing => ({ code, ...RULES[code], words })
  const out: OpenThing[] = []
  const hard = facts.blockers.filter((blocker) => !mayStayEmpty(blocker.code))
  if (hard.some((blocker) => blocker.code === 'NO_CE_CLASS')) out.push(thing('CLASS'))
  if (hard.some((blocker) => blocker.code === 'NO_LEATHER')) out.push(thing('LEATHER'))
  const seen = new Set(['NO_CE_CLASS', 'NO_LEATHER'])
  for (const blocker of hard) {
    if (seen.has(blocker.code)) continue
    seen.add(blocker.code)
    out.push(thing('CHECK', blocker.message))
  }
  if (facts.certificateMissing) out.push(thing('CERTIFICATE'))
  if (!facts.released) out.push(thing('RELEASE'))
  if (!facts.label) out.push(thing('LABEL'))
  if (facts.pictures === 0) out.push(thing('PICTURE'))
  if (!facts.priced) out.push(thing('PRICE'))
  if (facts.materials === 0) out.push(thing('MATERIALS'))
  if (facts.steps === 0) out.push(thing('ROUTE'))
  const rank = (row: OpenThing): number => (row.stops === 'LAW' ? 0 : row.stops === 'RELEASE' ? 1 : row.stops === 'ASKS' ? 2 : 3)
  return [...out].sort((a, b) => rank(a) - rank(b))
}
