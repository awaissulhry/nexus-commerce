/**
 * ads-works.ts — the page What works: what the judge found of the changes that Nexus made alone on Amazon, one lesson for each kind of
 * change and its maker, and the changes that made it worse. Only what is settled is counted. eBay is not judged yet.
 */
export const ADS_WORK_LEVERS = ['bid', 'budget', 'place'] as const
export type AdsWorkLever = (typeof ADS_WORK_LEVERS)[number]
export type AdsWorkVerdict = 'helps' | 'little' | 'worse' | 'mixed'
/** From so many cases on a kind of change is a lesson; under it, it is too early to say. */
export const ADS_WORK_ENOUGH = 10
export interface AdsWorkCount { better: number; same: number; worse: number; /** Judged, but with too few numbers to say: not in `better`, `same` or `worse`. */ few: number }
export interface AdsWorkLesson extends AdsWorkCount {
  id: string
  lever: AdsWorkLever
  /** The way of the change. */
  up: boolean
  maker: { kind: 'rule' | 'engine' | 'claude'; /** The rule, the engine. */ id: string | null; name: string }
  n: number
  verdict: AdsWorkVerdict
  markets: string[]
}
/** A change that made it worse and that still stands. Values: cents of a bid or a budget, percent of a place. */
export interface AdsWorkWorse { id: string; name: string; campaign: { id: string; name: string } | null; market: string | null; currency: string | null; lever: AdsWorkLever; from: number | null; to: number | null; at: string; maker: string; acosWas: number | null; acosIs: number | null }
export interface AdsWorks { days: number; at: string; counts: AdsWorkCount; lessons: AdsWorkLesson[]; early: AdsWorkLesson[]; worse: AdsWorkWorse[] }
/** POST /advertising/works/back — one line for each change that a person wants back. `look`: what would go back; nothing was written. */
export interface AdsWorkBack { id: string; ok: boolean; from: number | null; to: number | null; /** It raises a bid or a budget again. */ raises: string | null; /** The limits of the person that the old value is past, as the server names them: with a yes to exactly that it goes all the same. */ over?: string[]; error: string | null; actionLogId: string | null }
