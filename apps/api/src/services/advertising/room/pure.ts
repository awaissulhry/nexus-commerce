/**
 * The rules of the Control room's list, without a database: what each helper is there for, which of its steps a person may pick,
 * whose change a line of the log is.
 */
import type { AdsRoomClosed, AdsRoomHelper, AdsRoomJob, AdsRoomKind, AdsRoomStep, AdsRoomTrouble } from '@nexus/shared/ads-room'
import { ADS_ROOM_STEPS, roomRank } from '@nexus/shared/ads-room'
import type { AdsTodayKind } from '@nexus/shared/ads-today'

/** The proof for Auto, as the server asks for it (ads-rule-crud.service.ts GRADUATION_GATE). */
export interface Need { observationDays: number; evaluations: number; matches: number }
export interface Shown { days: number; checks: number; finds: number }

const RULES = '/marketing/ads/rules-automation', BRAIN = '/marketing/ads/ai-advertising?tab=brain'
/** A helper of Nexus: its group and its own page. `folds`: its rows stand there by themselves (each plan, each goal); the helper itself is a line only when there is none. */
export interface EngineDef { job: AdsRoomJob; kind: AdsRoomKind; href: string | null; canAsk?: true; fixed?: true; folds?: 'schedule' | 'pool' | 'goal' }
const brain = (job: AdsRoomJob): EngineDef => ({ job, kind: 'brain', href: BRAIN, canAsk: true })
export const ENGINE_AT: Readonly<Record<string, EngineDef>> = {
  'rank-defend': { job: 'hours', kind: 'nexus', href: `${RULES}/dayparting` }, dayparting: { job: 'hours', kind: 'plan', href: `${RULES}/dayparting` },
  'budget-enforce': { job: 'budgets', kind: 'nexus', href: '/marketing/ads/budget-manager' },
  'budget-schedules': { job: 'budgets', kind: 'plan', href: `${RULES}/budget?view=schedules`, folds: 'schedule' }, 'budget-pools': { job: 'budgets', kind: 'plan', href: '/marketing/ads/budget-manager?tab=pools', folds: 'pool' },
  'auto-bid': { job: 'bids', kind: 'nexus', href: `${RULES}/bid` }, autopilot: { job: 'goals', kind: 'goal', href: '/marketing/ads/ai-advertising', folds: 'goal' },
  'tos-defense': { job: 'places', kind: 'nexus', href: `${RULES}/placement` }, 'coverage-engine': { job: 'bids', kind: 'nexus', href: `${RULES}/keyword-tracker` },
  'anomaly-guard': { job: 'guards', kind: 'nexus', href: '/settings/advertising', fixed: true }, 'structural-reconcile': { job: 'guards', kind: 'nexus', href: '/marketing/ads/health', fixed: true },
  'write-delivery': { job: 'guards', kind: 'nexus', href: '/marketing/ads/changelog' }, 'fleet-analysts': { job: 'guards', kind: 'nexus', href: null },
  'bid-brain': brain('bids'), 'brain-state': brain('bids'), 'brain-strategy': brain('bids'), 'brain-money': brain('budgets'), 'brain-negatives': brain('blocks'), 'brain-harvest': brain('harvest'), 'brain-structure': brain('harvest'), 'brain-hours': brain('hours'), 'brain-cycle': brain('goals'),
}
/** A helper that Nexus got later and nobody named here still stands in the list, under the guards. */
export const engineAt = (key: string): EngineDef => ENGINE_AT[key] ?? { job: 'guards', kind: key.startsWith('brain') ? 'brain' : 'nexus', href: null }

const JOB_OF: Readonly<Record<AdsTodayKind, AdsRoomJob>> = { bid: 'bids', budget: 'budgets', place: 'places', new: 'harvest', block: 'blocks', ai: 'goals', other: 'guards' }
export const jobOfKind = (kind: AdsTodayKind): AdsRoomJob => JOB_OF[kind]
/** What a rule of eBay does. One that takes an ad out, or in, stands with the bids: that is where the listings are. */
export function ebayJob(action: unknown): { job: AdsRoomJob; onlyTells: boolean } {
  const tells = String((action as { type?: unknown } | null)?.type ?? '') === 'alert'
  return { job: tells ? 'guards' : 'bids', onlyTells: tells }
}

/** The days still missing before a rule may work alone; null: its proof is there. */
export function proofLeft(shown: Shown, need: Need): number | null {
  return shown.days >= need.observationDays && shown.checks >= need.evaluations && shown.finds >= need.matches ? null : Math.max(0, need.observationDays - shown.days)
}
export interface RuleFacts { step: AdsRoomStep; ceiling: AdsRoomStep; ceilingSaid: string; noWords: boolean; shown: Shown; need: Need }
/** The steps of a rule of Amazon that a person may pick now, and why not the others. The server says no in the same cases. */
export function ruleSteps(r: RuleFacts): { steps: AdsRoomStep[]; closed: AdsRoomClosed | null } {
  const under = ADS_ROOM_STEPS.filter((s) => roomRank(s) <= roomRank(r.ceiling))
  if (r.ceiling !== 'AUTO') return { steps: under, closed: { why: r.noWords ? 'no_words' : 'person_decides', said: r.ceilingSaid } }
  if (r.step === 'AUTO') return { steps: [...ADS_ROOM_STEPS], closed: null }
  // One that is off has to run first: the proof counts only for a rule that is on.
  const left = proofLeft(r.shown, r.need)
  if (left == null && r.step !== 'OFF') return { steps: [...ADS_ROOM_STEPS], closed: null }
  return { steps: under.filter((s) => s !== 'AUTO'), closed: { why: 'proof', daysLeft: left } }
}
/** The steps of a helper of Nexus: what it knows, up to what the server allows. */
export function engineSteps(levels: readonly AdsRoomStep[], ceiling: AdsRoomStep | null, topForPeople: AdsRoomStep = 'AUTO'): { steps: AdsRoomStep[]; closed: AdsRoomClosed | null } {
  const own = ADS_ROOM_STEPS.filter((s) => levels.includes(s)), over = (top: AdsRoomStep) => own.some((s) => roomRank(s) > roomRank(top))
  const steps = own.filter((s) => (ceiling == null || roomRank(s) <= roomRank(ceiling)) && roomRank(s) <= roomRank(topForPeople))
  if (ceiling != null && over(ceiling)) return { steps, closed: { why: 'server' } }
  if (over(topForPeople)) return { steps, closed: { why: 'own_yes' } }
  if (!own.includes('AUTO')) return { steps, closed: { why: 'person_decides' } }
  return { steps, closed: own.includes('ASK') ? null : { why: own.length === 2 ? 'only_two' : 'cannot_ask' } }
}

/** The trouble of a helper that looks by itself: nothing, when it is off. */
export function lookTrouble(l: { step: AdsRoomStep; runs7d: number; failures7d: number; lastAt: Date | null; everyMs: number | null }, now: Date): AdsRoomTrouble | null {
  if (l.step === 'OFF') return null
  if (!l.lastAt) return 'never_ran'
  if (l.runs7d > 0 && l.failures7d / l.runs7d > 0.2) return 'failed'
  return l.everyMs && now.getTime() - l.lastAt.getTime() > Math.max(3 * l.everyMs, 30 * 60_000) ? 'late' : null
}
/** "every 15 min", "every 6 h", "daily 07:10", "nightly 04:45 UTC" → how long between two looks; null when the words say none. */
export function everyMs(words: string | null): number | null {
  if (!words) return null
  if (/every minute/i.test(words)) return 60_000
  const m = /every (\d+)\s*(min|h)/i.exec(words)
  return m ? Number(m[1]) * (m[2]!.toLowerCase() === 'h' ? 3_600_000 : 60_000) : /daily|nightly|once a day/i.test(words) ? 86_400_000 : null
}

export interface LogCount { actor: string; day: string; n: number }
/** Whose change a line of the log is: the id of a helper of the list, or null when nobody there wrote it. */
export function ownerOf(actor: string, of: { rules: ReadonlySet<string>; schedules: ReadonlyMap<string, string>; engine: (actor: string) => string | null }): string | null {
  const id = actor.replace(/^(automation:)+/, ''), rule = id.replace(/^rule-/, '')
  if (of.rules.has(rule)) return `rule:${rule}`
  const plan = /^(?:rank-defend|dayparting)-(.+)$/.exec(id)
  if (plan && of.schedules.has(plan[1]!)) return of.schedules.get(plan[1]!)!
  const own = /^(budget-schedule|autopilot)-(.+)$/.exec(id)
  if (own) return `${own[1] === 'autopilot' ? 'goal' : 'schedule'}:${own[2]}`
  const engine = of.engine(actor)
  return engine ? `engine:${engine}` : null
}
/** The changes of each of the last 7 days, the oldest first. `today`: YYYY-MM-DD. */
export function weekOf(counts: readonly LogCount[], today: string): number[] {
  const end = Date.parse(`${today}T00:00:00Z`), by = new Map<string, number>()
  for (const c of counts) by.set(c.day, (by.get(c.day) ?? 0) + c.n)
  return Array.from({ length: 7 }, (_, i) => by.get(new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10)) ?? 0)
}
const KIND_ORDER: Readonly<Record<AdsRoomKind, number>> = { brain: 0, nexus: 1, plan: 2, goal: 3, rule: 4, seen: 5 }
/** In a group: who goes furthest stands first; then Nexus before the rules; then by name. */
export const inOrder = (a: Pick<AdsRoomHelper, 'step' | 'kind' | 'name'>, b: Pick<AdsRoomHelper, 'step' | 'kind' | 'name'>): number => roomRank(b.step) - roomRank(a.step) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name)
