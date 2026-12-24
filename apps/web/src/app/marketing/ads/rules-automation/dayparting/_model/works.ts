/**
 * "Works?": does a plan do what it says, in one word and one sentence. Mode only says that it is switched on. Pure; the
 * order of the questions is the rule: what a person must do something about comes first.
 */
import { relativeWords } from './clock'

export type WorksWord = 'Works' | 'Refused' | 'Nexus may not' | 'Out of budget' | 'At your limit' | 'No campaigns' | 'Another plan' | 'Not running' | 'Not checked' | 'Not yet' | 'Off'
export type WorksTone = 'positive' | 'warning' | 'danger' | 'info' | 'neutral'
export const WORKS_TONE: Record<WorksWord, WorksTone> = {
  Works: 'positive', Refused: 'danger', 'Nexus may not': 'warning', 'Out of budget': 'warning', 'At your limit': 'info', 'No campaigns': 'warning', 'Another plan': 'warning',
  'Not running': 'warning', 'Not checked': 'warning', 'Not yet': 'neutral', Off: 'neutral',
}
export const WORKS_WORDS = Object.keys(WORKS_TONE) as WorksWord[]
/** The plans look every 15 minutes; two missed looks can happen, after 40 minutes something is wrong. */
export const LATE_MS = 40 * 60_000

export interface WorksFacts {
  on: boolean
  campaigns: number
  lastLook: string | null
  /** Campaigns with a change Amazon refused in the last 24 hours, and its words. */
  refused: number; refusedWhy?: string | null
  /** Campaigns Nexus is not let into. */
  closed: number; closedWhy?: string | null
  outOfBudget: number
  /** Campaigns whose highest click price holds the % down. */
  capped: number
  /** Campaigns a product plan runs instead. */
  elsewhere: number
  /** Why no plan sets anything now (stopped, Ask me, switched off); null = they do. */
  engine: string | null
}
export interface Works { word: WorksWord; why: string }

const n = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`
export function planWorks(f: WorksFacts, now: number = Date.now()): Works {
  if (!f.on) return { word: 'Off', why: 'It sets nothing.' }
  if (!f.campaigns) return { word: 'No campaigns', why: 'It holds no campaign, so it can do nothing. Add campaigns, or delete it.' }
  if (f.engine) return { word: 'Not running', why: f.engine }
  if (f.refused) return { word: 'Refused', why: `Amazon refused a change in ${n(f.refused, 'campaign')} in the last 24 hours.${f.refusedWhy ? ` “${f.refusedWhy}”` : ''} Nexus tries again at its next look.` }
  if (f.closed) return { word: 'Nexus may not', why: `Nexus may not change ${f.closed === f.campaigns ? (f.campaigns === 1 ? 'its campaign' : `any of the ${f.campaigns} campaigns`) : `${f.closed} of the ${f.campaigns} campaigns`}. The plan does nothing there.` }
  if (f.elsewhere >= f.campaigns) return { word: 'Another plan', why: 'A plan for the whole product runs all these campaigns, so this one does nothing.' }
  if (f.outOfBudget) return { word: 'Out of budget', why: `${n(f.outOfBudget, 'campaign')} ${f.outOfBudget === 1 ? 'is' : 'are'} out of budget, so no push there now.` }
  if (f.capped) return { word: 'At your limit', why: `${n(f.capped, 'campaign')} ${f.capped === 1 ? 'stays' : 'stay'} under the plan’s %: your highest click price holds ${f.capped === 1 ? 'it' : 'them'} there.` }
  if (!f.lastLook) return { word: 'Not yet', why: 'Nexus has not looked at it yet. It looks every 15 minutes.' }
  if (now - new Date(f.lastLook).getTime() > LATE_MS) return { word: 'Not checked', why: `Nexus looked at it last ${relativeWords(f.lastLook, now)}. It should look every 15 minutes.` }
  if (f.elsewhere) return { word: 'Another plan', why: `A plan for the whole product runs ${f.elsewhere} of its ${f.campaigns} campaigns.` }
  return { word: 'Works', why: f.campaigns === 1 ? 'Its campaign holds its level.' : `All ${f.campaigns} campaigns hold their level.` }
}
