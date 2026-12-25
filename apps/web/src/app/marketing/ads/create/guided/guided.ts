/** Guided: the four of Quick with the person's own names, words and rules. What it keeps and what it sends. Pure. */
import { fourName, fourPlans, goalStops, launchBody, noRules, planStops, renamed, startGoal, withStart, FOUR, type BidGoal, type Block, type Plan, type Rules, type Stop, type Word } from '../_makers/plans'
import { placeStops, type PlaceFormPart } from '../_makers/common'
import type { AdsStartAt } from '@nexus/shared/ads-makers'

export interface GuidedForm extends PlaceFormPart { goal: BidGoal; bid: string; day: string; /** Also a campaign on the pages of others. */ pages: boolean; plans: Plan[]; words: Word[]; blocks: Block[]; rules: Rules; /** After this: the pages for these. */ next: string[]; startAt: AdsStartAt }
export const guidedStart = (): GuidedForm => ({ market: '', group: '', portfolio: '', products: [], goal: startGoal(), bid: '', day: '', pages: true, plans: fourPlans('', '', ''), words: [], blocks: [], rules: noRules(), next: [], startAt: 'low' })
const PAGES = 'q-product-target', RESEARCH = 'q-research'
export const guidedPlans = (f: Pick<GuidedForm, 'plans' | 'pages'>): Plan[] => f.plans.filter((p) => f.pages || p.id !== PAGES)
export const guidedNames = (group: string, plans: readonly Plan[]): Plan[] => renamed(plans, (p) => fourName(group, FOUR.find((x) => x.id === p.id)?.role ?? p.id))
export const guidedNumbers = (f: GuidedForm, n: { bid?: string; day?: string }): Partial<GuidedForm> => ({ ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { day: n.day } : {}), plans: f.plans.map((p) => ({ ...p, ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { budget: n.day } : {}) })) })
/** The person's words start in "Research", with the match and bid each has; what sells moves on by the rules. */
export const guidedFull = (f: GuidedForm): Plan[] => guidedPlans(f).map((p) => (p.id === RESEARCH ? { ...p, words: f.words, blocks: f.blocks } : p))
export const guidedRules = (f: GuidedForm): Rules => withStart(f.rules, guidedPlans(f))
export const guidedBody = (f: GuidedForm) => launchBody({ maker: 'guided', market: f.market, group: f.group, portfolioId: f.portfolio, products: f.products, plans: guidedFull(f), rules: guidedRules(f), goal: f.goal, startAt: f.startAt })
export const guidedStops = (f: GuidedForm, currency: string): Stop[] => [...placeStops(f, 'who'), ...goalStops(f.goal, currency, 'who'), ...planStops(guidedFull(f), currency, 'build')]
