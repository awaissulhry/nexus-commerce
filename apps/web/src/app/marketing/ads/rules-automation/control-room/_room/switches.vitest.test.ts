/**
 * Everything a person could switch, stop or limit in the Control room of before, each with the page that does it now. The test walks
 * the files that page loads, and looks for the call: a switch that nobody can reach any more is red here. When one moves to another
 * page, its line moves with it.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = path.resolve(__dirname, '../../../../../..'), ADS = path.join(APP, 'app/marketing/ads')
const seen = new Map<string, readonly string[]>()
const fileOf = (at: string): string | null => [at, `${at}.ts`, `${at}.tsx`, path.join(at, 'index.ts'), path.join(at, 'index.tsx')].find((f) => existsSync(f) && statSync(f).isFile()) ?? null
/** What a file loads from the web app, also what it loads later (`import('…')`). A type is no code. */
function loads(file: string): readonly string[] {
  const was = seen.get(file); if (was) return was
  const text = readFileSync(file, 'utf8').replace(/import type [^;]*?from '[^']+'/g, ''), out: string[] = []
  for (const m of text.matchAll(/(?:from|import)\s*\(?\s*'((?:\.|@\/)[^']+)'/g)) { const at = m[1]!.startsWith('@/design-system') ? null : m[1]!.startsWith('@/') ? path.join(APP, m[1]!.slice(2)) : path.resolve(path.dirname(file), m[1]!), f = at && fileOf(at); if (f && /\.tsx?$/.test(f)) out.push(f) }
  seen.set(file, out); return out
}
const texts = new Map<string, string>()
/** All that a page can call, as one text. */
function reach(page: string): string {
  const was = texts.get(page); if (was !== undefined) return was
  const start = path.join(ADS, page, 'page.tsx'), all = new Set([start]), left = [start]
  while (left.length) for (const f of loads(left.pop()!)) if (!all.has(f)) { all.add(f); left.push(f) }
  const text = [...all].map((f) => readFileSync(f, 'utf8')).join('\n'); texts.set(page, text); return text
}

const ROOM = 'rules-automation/control-room', SETTINGS = 'settings', LISTS = 'rules-automation/automations', EBAY = 'ebay/automation'
/** What it is · where it is done now · the calls it needs. */
const SWITCHES: ReadonlyArray<readonly [number, string, string, readonly RegExp[]]> = [
  [1, 'How far Amazon may go', ROOM, [/advertising\/automation\/autonomy'/]],
  [2, 'Stop and start Amazon', ROOM, [/advertising\/automation\/halt'/, /advertising\/automation\/resume'/]],
  [3, 'The step of a helper of Nexus', ROOM, [/automation\/engine-switch\/\$\{/]],
  [4, 'Run a helper now', ROOM, [/sync-logs\/cron\/\$\{/]],
  [5, 'The step of a rule, one or many', ROOM, [/\/autonomy\/rules\/\$\{[^}]+\}`, 'PATCH'/]],
  [6, 'Where a rule may act', ROOM, [/\/autonomy\/rules\/\$\{[^}]+\}\/scope`/]],
  [7, 'The order of the rules', ROOM, [/'PATCH', \{ priority \}/]],
  [8, 'Put a rule away', ROOM, [/'archive'/, /bid-rules/, /waste\/rules/]],
  [9, 'Try a rule', 'rules-automation/bid', [/'bid-rules\/preview'/]],
  [10, 'The step of each kind of Claude', ROOM, [/`trust\/\$\{/]],
  [11, 'Pause Claude, and go on', ROOM, [/api\/claude\/pause`/, /api\/claude\/resume`/]],
  [12, 'How much Claude may do alone in a day', ROOM, [/dailyAutoCap/]],
  [13, 'Nexus may change this campaign', ROOM, [/campaigns\/live-writes\/bulk`/]],
  [14, 'Lowest and highest bid', ROOM, [/'guardrails'/, /'minBidCents', 'maxBidCents'/]],
  [15, 'Lowest and highest budget', ROOM, [/'minBudgetCents', 'maxBudgetCents'/]],
  [16, 'The limit for your own bids', ROOM, [/'cpc-ceiling'/]],
  [17, 'Lock places, bids or budget', ROOM, [/'pins'/, /pinBids/, /pinPlacement/, /pinBudget/]],
  [18, 'Target ACoS of campaigns', ROOM, [/targetAcos: asked\.acos/]],
  [19, 'Start, pause, archive', ROOM, [/status: 'ENABLED'/, /status: 'PAUSED'/, /status: 'ARCHIVED'/]],
  [21, 'Budget of many campaigns', ROOM, [/dailyBudget: next\.value/, /what=\{act\.what\}/]],
  [22, 'Which budget rules hold for which campaigns', ROOM, [/campaign-rule-assignments\/bulk`/]],
  [24, 'Brakes: changes and euros an hour', SETTINGS, [/advertising\/automation\/thresholds'/]],
  [25, 'The strategy of a market, a kind, a product, with its stage', SETTINGS, [/automation\/strategy/, /ariaLabel="Stage"/, /ariaLabel=\{`Claude: /]],
  [26, 'What the ads may cost a day', LISTS, [/spend-ceilings`/]],
  [27, 'What only the server sets', SETTINGS, [/control-room\/guardrails/, /technical/]],
  [28, 'Take a change back, send the week', 'changelog', [/\/undo/, /digest\/weekly\/send/]],
  [29, 'How far eBay may go', ROOM, [/ebay-ads\/automation\/state', \{ globalMode/]],
  [30, 'Stop and start eBay', ROOM, [/ebay-ads\/automation\/state', \{ halted/]],
  [31, 'What eBay may cost in a month', EBAY, [/automation\/ceilings/]],
  [32, 'The step of a rule of eBay', ROOM, [/\/automation\/rules\/\$\{[^}]+\}`, ebayModeBody/]],
  [33, 'Make and change a rule of eBay', `${EBAY}/rules/new`, [/automation\/rules/]],
  [34, 'Let a rule of eBay look now', ROOM, [/ebay-ads\/automation\/evaluate'/]],
  [35, 'A value of eBay: ours back, or keep theirs', 'changelog', [/reconciliation\/repair/]],
  [36, 'Goals and the Brain', 'ai-advertising', [/advertising\/(?:ai-goals|autopilot)/]],
]

describe('nothing a person could switch is lost', () => {
  it.each(SWITCHES.map(([n, what, page, calls]) => [`${n}. ${what}`, page, calls] as const))('%s: on %s', (_what, page, calls) => { const text = reach(page); for (const c of calls) expect(c.test(text), String(c)).toBe(true) })
  it('the three ways of bidding are only shown, and nobody reads the bid method: the two that have no line here', () => expect(Array.from({ length: 36 }, (_, i) => i + 1).filter((n) => !SWITCHES.some((s) => s[0] === n))).toEqual([20, 23]))
  it('the walk finds what a page loads, and not what it does not', () => { expect(reach(ROOM)).toContain('export function HelperWindow'); expect(reach('letter')).not.toContain('export function HelperWindow') })
})
