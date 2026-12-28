/**
 * Why a change was made, in the words of a person. The log keeps the note of the one who wrote it: "stop over spend: IT …",
 * "rank release — …", "goal: …; 45¢ → 52¢". The known ones have small words; the others are cleaned like every sentence of the
 * server (`_shared/serverWords.ts`). Pure (`why.vitest.test.ts`).
 */
import { datesIn, plainWords, type Told } from '../../_shared/serverWords'

type Say = (m: RegExpExecArray) => string
const WHY: ReadonlyArray<readonly [RegExp, string | Say]> = [
  // ── by hand ──
  [/^(?:rollback|undo)\b|\brollback of\b|^rolled back|taken back/i, 'Taken back by hand'],
  [/^stopped before it was sent/i, 'Stopped before it was sent'], [/^not sent: Nexus was restarted/i, 'Nexus was restarted while you sent it: nothing went'],
  // An address of the API writes only the new value: that stands beside it already.
  [/^control plane: stop over spend/i, 'By hand: bids very low, to stop the spend'], [/^control plane: restore prior/i, 'The old bids were given back by hand'], [/^control plane:/i, 'By hand'],
  [/^Ad Manager$/i, 'By hand, in the Ad Manager'], [/^Page of the (campaign|ad group|portfolio)$/i, (m) => `By hand, on the page of the ${m[1]!.toLowerCase()}`],
  [/sent past .* by /, 'By hand, past your own limit'], [/^(?:operator|manual) (?:edit|change|update)/i, 'By hand'],
  [/a person gave back the bids|give back.*by (?:a person|hand)/i, 'The old bids were given back by hand'],
  [/^set on the page (\w+)/i, (m) => `By hand, on the page ${m[1]}`], [/^Bid page\b/i, 'By hand, on the page Bids'], [/^bulksheet import/i, 'By hand, with an Excel file'],
  [/^a person's own number in the yes to/i, 'Your yes, with a number of your own'],
  // ── a plan by hours ──
  [/^rank release/i, 'No plan holds it any more: the old bids are back'],
  [/^target = Min bid|Min-bid hour/i, 'Hourly plan: the lowest bid in this hour'],
  [/^set to (\d+)% Placement|^holding (\d+)% Placement/, (m) => `Hourly plan: ${m[1] ?? m[2]}% more for this place`],
  [/^plan hour/, 'Hourly plan: another hour, another bid'],
  [/^schedule window: \+?(-?[\d.]+)%/i, (m) => `Budget schedule: ${m[1]!.startsWith('-') ? m[1]!.slice(1) + '% less' : m[1] + '% more'} in these hours`],
  [/^(?:restore to baseline|budget schedule: window closed)/i, 'Budget schedule: the hours are over, the old budget is back'], [/^budget schedule: window/i, 'Budget schedule: another budget in these hours'],
  [/^budget schedule removed or disabled/i, 'The budget plan is off: the old budget is back'],
  // ── money and stock ──
  [/^stop over spend: .*(?:no .*cap|not? .*reached)/i, 'The money limit is over: the old bid is back'], [/^stop over spend/i, 'The money limit is reached: bids very low'],
  [/^budget pacing: .*(€[\d.,]+)\/day/, (m) => `Spread over the month: ${m[1]} a day`], [/budget pacing/i, 'Spread over the month'],
  [/^Out of budget at/i, 'It sells well and runs out of money'], [/ROAS .* below break-even/i, 'It loses money'],
  [/^Retail-readiness guard.*(?:back|restor|sellable again)/i, 'The product can be sold again: the old bids are back'], [/^Retail-readiness guard/i, 'The product cannot be sold now: bids very low'],
  // ── the Brain and the rules ──
  [/^exp\.ACOS (\d+)%.*target (\d+)%/, (m) => `ACoS will be ${m[1]}%, you want ${m[2]}%`],
  [/^limit:/, 'Brain: inside your limits'], [/^in band/, 'Brain: near your goal, nothing to do'], [/^(?:goal|goal bid)\b/, 'Brain: closer to your goal'], [/^stop by|^a stop /i, 'A stop holds the bids low'], [/share of voice|^share\b|impression share/i, 'To be seen more on page one'],
  [/^Coverage engine/i, 'To be seen more on page one'],
  [/^budget_apply via rule/i, 'A rule set another budget'], [/^rule placement_apply/i, 'A rule set another % for this place'],
  // ── eBay ──
  [/^drift repair/i, 'Set back: it was changed at eBay'], [/^clone of ended/i, 'Copy of an ended campaign'],
]

/** '' when nobody said why. */
export function whyWords(reason: string | null | undefined, o: Told = {}): string {
  const text = (reason ?? '').trim()
  if (!text) return ''
  for (const [r, say] of WHY) { const m = r.exec(text); if (m) return typeof say === 'string' ? say : say(m) }
  return plainWords(text, o)
}

const VALUE: Record<string, string> = {
  ENABLED: 'On', RUNNING: 'On', ACTIVE: 'On', PAUSED: 'Paused', ARCHIVED: 'Archived', ENDED: 'Ended', true: 'Yes', false: 'No', LEGACY_FOR_SALES: 'Down only', AUTO_FOR_SALES: 'Up and down', MANUAL: 'Fixed', RULE_BASED: 'By a rule', TARGET_ACOS: 'Target ACoS', MAX_IMPRESSIONS: 'Most views', MAX_ORDERS: 'Most orders', INHERIT: 'Like all of eBay', SUGGEST: 'Ask me', AUTO: 'Auto', OFF: 'Off', FIXED: 'My own rates', 'removed from campaign': 'Out of the ads', DYNAMIC: 'eBay’s rate',
}
/** A value of the log as a person writes it: "On", "Down only", "15 Jan 2027". A name stays a name. */
export const valueWords = (v: string): string => VALUE[v] ?? datesIn(v)
/** From what to what. The server gives neither to a person who may not see money: then only that it changed. */
export const moveOf = (before: string | null | undefined, after: string | null | undefined, show: (v: string | null) => string): string => (before == null && after == null ? 'Changed' : `${show(before ?? null)} → ${show(after ?? null)}`)
