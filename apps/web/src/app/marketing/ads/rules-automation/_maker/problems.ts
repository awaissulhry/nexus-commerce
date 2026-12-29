/**
 * What is wrong on the page, in a few words, and what is still missing. "Create" waits until both are empty.
 *
 * WHICH numbers are wrong is decided by the readers the save uses (`numbersOf`, `criteriaProblems`: the server's own
 * bounds). Here they only get shorter words. A number those readers refuse is always red, also when it has no short words.
 */
import { parseDecimalInput } from '@nexus/shared/ads-number'
import { criteriaProblems, type RuleNumberKey, type ThenKind } from '../_shared/ruleBuilderValues'
import { sectionProblems } from '../_shared/builder/stopWasteSectionModel'
import { allGroups, makes, needsValue, numbersOf, type Part, type RuleDraft } from './draft'
import { KINDS, metricOf, plural } from './kinds'
import { CHANGE_NEEDS_MONEY } from '../../_shared/whole'

export type NumberKey = 'low' | 'high' | 'things' | 'writes' | 'spend' | 'bidValue' | 'protect' | 'every'
export type WasteKey = 'windowDays' | 'minClicks' | 'cpaMultiple' | 'spendFloor'
const NOT = 'Write a number, for example 0.50'
const FIELDS: Record<NumberKey, readonly RuleNumberKey[]> = {
  low: ['budgetFloor', 'placeFloor', 'bidFloor'], high: ['budgetCeiling', 'placeCeiling', 'bidCeiling'], things: ['maxExecs'], writes: ['maxWrites'], spend: ['maxAdSpend'], bidValue: ['harvestBid'], protect: ['protectDays'], every: ['everyN'],
}
const num = (s: string): number | null | undefined => { const r = parseDecimalInput(s); return r.ok ? r.value : undefined }

function shortWords(d: RuleDraft, key: NumberKey): string {
  const v = num(d.numbers[key]), moves = KINDS[d.kind].moves
  if (v === undefined) return NOT
  if (v == null) return 'Write a number'
  if ((key === 'things' || key === 'writes' || key === 'every' || key === 'protect') && !Number.isInteger(v)) return 'A whole number, please'
  if (key === 'things' || key === 'writes' || key === 'every') return 'At least 1'
  if (key === 'protect') return v < 1 ? 'At least 1' : 'At most 365'
  if (key === 'spend') return 'Not under €0'
  if (key === 'bidValue') return d.bidMode === 'cpcPlus' ? 'Not under 0%' : 'At least €0.02'
  if (moves === 'place' && v > 900) return 'Amazon’s highest is 900%'
  if (moves === 'place' && v < 0) return 'Amazon’s lowest is 0%'
  if (key === 'low' && moves === 'bid' && v < 0.05) return 'A rule never bids under €0.05'
  if (key === 'low' && moves === 'budget' && v < 1) return 'Amazon’s lowest is €1'
  const low = num(d.numbers.low)
  if (key === 'high' && low != null && low > v) return `This is under the lowest (${moves === 'place' ? `${low}%` : `€${low.toFixed(2)}`}). Raise this one or lower that one.`
  return NOT
}
/** The red sentence of each number box. */
export function numberProblems(d: RuleDraft): Partial<Record<NumberKey, string>> {
  const { errors } = numbersOf(d), out: Partial<Record<NumberKey, string>> = {}
  for (const key of Object.keys(FIELDS) as NumberKey[]) if (FIELDS[key].some((f) => errors[f])) out[key] = shortWords(d, key)
  return out
}

export interface PartProblems { checks: Array<string | null>; act: string | null }
const THEN: Record<string, ThenKind> = { bid: 'bid', budget: 'budget', place: 'placement' }
export function partProblems(d: RuleDraft, p: Part): PartProblems {
  if (d.closed?.level === 'meta') return { checks: p.checks.map(() => null), act: null }
  const k = KINDS[d.kind], needs = needsValue(d, p)
  const read = criteriaProblems(p.checks, needs ? { kind: THEN[k.moves], op: p.op, value: p.value } : null)
  const checks = p.checks.map((c, i) => (read.conditions[i] || c.value.trim() === '' ? `${metricOf(k, c.metric).label}: write a number, for example 10` : null))
  if (!needs) return { checks, act: null }
  const v = num(p.value)
  const act = p.value.trim() === '' || v == null ? (v === undefined ? NOT : 'Write a number') : read.then == null ? null : v < 0 ? 'Not under 0' : p.op === 'decPct' ? 'At most 100%' : k.moves === 'place' && v > 900 ? 'Amazon’s highest is 900%' : NOT
  return { checks, act }
}
const WASTE_WORDS: Record<WasteKey, string> = { windowDays: '14 to 87 days', minClicks: 'A whole number, 1 to 10,000', cpaMultiple: '0.5 to 10 times', spendFloor: 'More than €0' }
export const wasteProblems = (d: RuleDraft): Partial<Record<WasteKey, string>> =>
  (d.kind !== 'negative-targeting' || d.closed ? {} : Object.fromEntries(Object.keys(sectionProblems(d.waste)).map((k) => [k, WASTE_WORDS[k as WasteKey]])))

/** How many numbers are red. */
export const wrongCount = (d: RuleDraft): number =>
  Object.keys(numberProblems(d)).length + Object.keys(wasteProblems(d)).length + d.parts.reduce((n, p) => { const x = partProblems(d, p); return n + x.checks.filter(Boolean).length + (x.act ? 1 : 0) }, 0)

/** What is not there yet, for "Still missing: a name and a campaign". */
export function missing(d: RuleDraft): string[] {
  const groups = allGroups(d)
  return [
    !d.name.trim() && 'a name',
    !d.closed && KINDS[d.kind].groups && !groups.length && !d.onlyCampaignIds.length && 'an ad group',
    !d.closed && !KINDS[d.kind].groups && !d.campaigns.length && 'a campaign',
  ].filter(Boolean) as string[]
}
/** A path that can do nothing, said in the path itself. It does not hold the save (a stored rule may have one). */
export function pathGap(d: RuleDraft, groups: ReturnType<typeof allGroups>): string | null {
  const neg = d.kind === 'negative-targeting'
  if (!groups.length) return 'No ad group yet.'
  if (!groups.some((g) => g.look)) return 'Tick “Look here” for at least one ad group.'
  if (neg && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD') return null
  if (!groups.some(makes)) return neg ? 'Tick how to block: exact, phrase or product.' : 'Tick Exact or Phrase where the new keyword must go.'
  return null
}

export interface HoldInput { out: number; noNumbers: boolean; noSource: string[] }
/** Why "Create" waits, in one line; null when it can go. */
export function holdOf(d: RuleDraft, o: HoldInput): string | null {
  if (d.blind) return CHANGE_NEEDS_MONEY
  if (d.onlyCampaignIds.length) return 'Nexus keeps this rule by a list of campaigns. This page cannot save it without losing that list'
  if (o.noNumbers) return 'There are no search numbers yet, so this rule can do nothing'
  const gone = missing(d)
  if (gone.length) return `Add ${gone.join(' and ')} first`
  if (o.noSource.length && !d.closed) return `${o.noSource.map((m) => `“${metricOf(KINDS[d.kind], m).label}”`).join(' and ')} ${o.noSource.length === 1 ? 'has no numbers. Take this check out first' : 'have no numbers. Take these checks out first'}`
  if (o.out) return `Take out the ${o.out} that this rule can never change`
  const wrong = wrongCount(d)
  return wrong ? `Repair ${plural(wrong, 'number')} first` : null
}
