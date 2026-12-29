import type { BothWords } from '../../core/errors'
import { mayStayEmpty, type MayStayEmpty } from './rules'

/**
 * What is still open on a product, what each open thing stops, and which right solves it (apps/factory-api product/new-product open.ts; the
 * card "What is still open" of a product, and the words after "Make it"). Pure.
 *
 *   NOTHING   it may stay empty: the product is ordered, printed and made without it
 *   ASKS      the print asks first; a person who may passes it
 *   RELEASE   the product stays a draft until it is there
 *   LAW       the first print stops until it is there: nobody passes it
 */
export const OPEN_CODES = ['PROTECTION', 'SIZES', 'COLOURWAY', 'CLASS', 'LEATHER', 'CHECK', 'CERTIFICATE', 'RELEASE', 'LABEL', 'PICTURE', 'PRICE', 'MATERIALS', 'AMOUNTS', 'COLOUR', 'ROUTE', 'MINUTES'] as const
export type OpenCode = (typeof OPEN_CODES)[number]
export const OPEN_STOPS = ['NOTHING', 'ASKS', 'RELEASE', 'LAW'] as const
export type OpenStop = (typeof OPEN_STOPS)[number]

/** Who can solve it: the right it needs. DRAFT: whoever may write the product's draft (its manager, or the designer while it is a draft). */
export const OPEN_SOLVERS = ['DRAFT', 'RELEASE', 'CERTIFICATE', 'LABEL', 'PRICE'] as const
export type OpenSolver = (typeof OPEN_SOLVERS)[number]

const RULES: Readonly<Record<OpenCode, { readonly stops: OpenStop; readonly solver: OpenSolver }>> = Object.freeze({
  // Nobody said yet if it protects its rider: its first print and its release wait for the answer, and what the law asks follows from it.
  PROTECTION: { stops: 'LAW', solver: 'DRAFT' },
  SIZES: { stops: 'RELEASE', solver: 'DRAFT' },
  COLOURWAY: { stops: 'RELEASE', solver: 'DRAFT' },
  CLASS: { stops: 'RELEASE', solver: 'DRAFT' },
  LEATHER: { stops: 'RELEASE', solver: 'DRAFT' },
  CHECK: { stops: 'RELEASE', solver: 'DRAFT' },
  CERTIFICATE: { stops: 'LAW', solver: 'CERTIFICATE' },
  RELEASE: { stops: 'ASKS', solver: 'RELEASE' },
  LABEL: { stops: 'ASKS', solver: 'LABEL' },
  PICTURE: { stops: 'NOTHING', solver: 'DRAFT' },
  PRICE: { stops: 'NOTHING', solver: 'PRICE' },
  MATERIALS: { stops: 'NOTHING', solver: 'DRAFT' },
  AMOUNTS: { stops: 'NOTHING', solver: 'DRAFT' },
  COLOUR: { stops: 'NOTHING', solver: 'DRAFT' },
  ROUTE: { stops: 'NOTHING', solver: 'DRAFT' },
  MINUTES: { stops: 'NOTHING', solver: 'DRAFT' },
})

/** What the release check finds empty, as the page says it: how much of a material, which colour of it, how long a department works. */
const EMPTY: Readonly<Record<MayStayEmpty, OpenCode>> = Object.freeze({
  NO_LINES: 'MATERIALS',
  NO_STEPS: 'ROUTE',
  MINUTES_NOT_POSITIVE: 'MINUTES',
  QUANTITY_NOT_POSITIVE: 'AMOUNTS',
  SIZE_QUANTITY_MISSING: 'AMOUNTS',
  SIZE_QUANTITIES_ALL_ZERO: 'AMOUNTS',
  COLOUR_MISSING: 'COLOUR',
})
/** Each once, in the order of the codes; what stops the release is not here. */
export function emptyParts(blockers: readonly string[]): readonly OpenCode[] {
  const found = new Set(blockers.filter(mayStayEmpty).map((code) => EMPTY[code]))
  return OPEN_CODES.filter((code) => found.has(code))
}

export interface OpenFacts {
  /** It is in use: a revision of it is released. */
  readonly released: boolean
  /** What holds the release of its draft (the release gate's blockers), each with its own words. */
  readonly blockers: readonly { readonly code: string; readonly message: string; readonly words?: BothWords | undefined }[]
  /** What the version in use (or the draft) has empty (emptyParts). Left out: not read. */
  readonly empty?: readonly OpenCode[] | undefined
  /** False: nobody said yet if it protects its rider (left out: said). */
  readonly protectionSaid?: boolean | undefined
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

/** What stops the release and has a place of its own to be filled in; every other stop is said in the release check's own words (CHECK). */
const NAMED: readonly (readonly [string, OpenCode])[] = [
  ['NO_SIZE_RANGE', 'SIZES'],
  ['NO_ACTIVE_COLOURWAY', 'COLOURWAY'],
  ['NO_CE_CLASS', 'CLASS'],
  ['NO_LEATHER', 'LEATHER'],
]

/** The open things, what stops the most first. */
export function openThings(facts: OpenFacts): OpenThing[] {
  const thing = (code: OpenCode, words: string | null = null): OpenThing => ({ code, ...RULES[code], words })
  const out: OpenThing[] = []
  const hard = facts.blockers.filter((blocker) => !mayStayEmpty(blocker.code))
  const seen = new Set<string>(['PROTECTION_NOT_SAID'])
  if (facts.protectionSaid === false) out.push(thing('PROTECTION'))
  for (const [blocker, code] of NAMED) {
    if (!hard.some((one) => one.code === blocker)) continue
    seen.add(blocker)
    out.push(thing(code))
  }
  // "Nothing to make" says again that a size or a colour is missing.
  if (seen.has('NO_SIZE_RANGE') || seen.has('NO_ACTIVE_COLOURWAY')) seen.add('SCOPE_EMPTY')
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
  for (const code of facts.empty ?? []) if (!out.some((one) => one.code === code)) out.push(thing(code))
  const rank = (row: OpenThing): number => (row.stops === 'LAW' ? 0 : row.stops === 'RELEASE' ? 1 : row.stops === 'ASKS' ? 2 : 3)
  return [...out].sort((a, b) => rank(a) - rank(b))
}
