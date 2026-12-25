/**
 * What is new at Amazon leaves here: each route beside its sender. `adsAdd` gives every press one key, and keeps it while the
 * answer is unknown, so a double press, or the same press after a lost answer, never adds or blocks a word twice.
 */
import { adsAdd, type AddResult } from '../../_shared/adsWrite'

type Body = Record<string, unknown>
export const ADDS = {
  keyword: (body: Body) => adsAdd('/api/advertising/keywords/create', body),
  product: (body: Body) => adsAdd('/api/advertising/targets/create', body),
  blockWord: (body: Body) => adsAdd('/api/advertising/negative-keywords', body),
  blockProduct: (body: Body) => adsAdd('/api/advertising/negative-targets/create', body),
} satisfies Record<string, (body: Body) => Promise<AddResult>>
/** One thing to add: which sender, and what. The files that only decide what to add name the sender, never a route. */
export interface Add { add: keyof typeof ADDS; body: Body }
export const sendAdd = ({ add, body }: Add): Promise<AddResult> => ADDS[add](body)
