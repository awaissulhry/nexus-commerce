/**
 * The two size lists most clothes are made in: suits and jackets by number, shirts and knitwear by letter. "Fill in the usual things"
 * (platform/admin/setup) makes them for a factory that has no size list at all; every other one is typed under Products › Sizes.
 * The codes are the sizes as they are said; no body measures: those are the maker's own. Pure.
 */
export interface UsualScale {
  readonly code: string
  readonly name: string
  readonly sizes: readonly string[]
}

export const USUAL_SCALES: readonly UsualScale[] = Object.freeze([
  { code: 'EU-44-60', name: '44 to 60', sizes: Object.freeze(['44', '46', '48', '50', '52', '54', '56', '58', '60']) },
  { code: 'S-XXL', name: 'S to XXL', sizes: Object.freeze(['S', 'M', 'L', 'XL', 'XXL']) },
])
