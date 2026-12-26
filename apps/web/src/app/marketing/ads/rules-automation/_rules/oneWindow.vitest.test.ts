/**
 * No page lets a rule do more with one press. The step of a rule, of a goal, of a helper of Nexus or of a whole shop is written behind few
 * doors. This test names EVERY file that touches one of these doors at all, each with its reason, and every file that uses one of the
 * functions behind them. A new file turns it red: show the look with its tick (`useStep` or `StepUp` in `StepUp.tsx`, or the list of
 * rules, `useRuleTasks.tsx`), and then write it down here. It cannot see a second button in a file that stands here already.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ADS = join(__dirname, '../..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [] })
/** Code without its comments. */
const code = new Map(files(ADS).map((p) => [relative(ADS, p), readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/ .*$/gm, '')]))
const having = (r: RegExp) => [...code].filter(([, s]) => r.test(s)).map(([f]) => f).sort()

const READS = 'only reads', NOBODY = 'no page opens it any more', LOOK = 'up only after the look and its tick', ASKS = 'asks in a window of its own before every move', OFF = 'makes a new one, and it is born off'
const DOORS = /autonomy\/rules|automation-rules|rules\/mode|\$\{RULES\}\/mode|automation\/rules|automation\/(?:state|autonomy|resume)|engine-switch|autopilot-plans|\/graduate\b/
const TOUCHES: Readonly<Record<string, string>> = {
  '_frame/FrameFacts.tsx': READS, '_frame/stopAll.ts': 'Stop all, and Start: `StopWindow.tsx` has the tick', '_shared/AdsBidSettingsModal.tsx': READS, '_shared/AutomationDock.tsx': NOBODY, '_shared/RuleAssignModal.tsx': OFF,
  'ai-advertising/GoalDrawer.tsx': 'a goal: Off, or it only proposes', 'autopilot/AutopilotControlRoom.tsx': NOBODY, 'budget-manager/ControlPlane.tsx': OFF,
  'campaign-builder/single/SingleCampaignBuilder.tsx': READS, 'campaign-builder/sp-super-wizard/SpSuperWizard.tsx': 'a new goal with new campaigns: its step is picked in the wizard',
  'campaigns/_manager/rules.ts': 'reads, and writes only the place of a rule', 'campaigns/_one/Automation.tsx': 'a link; ' + LOOK,
  'ebay/automation/EbayAutomationHub.tsx': LOOK, 'ebay/automation/PostureBand.tsx': LOOK + '; the stop goes at once', 'ebay/automation/_lib/press.ts': 'one press: only down', 'ebay/automation/rules/RuleEditor.tsx': 'the maker of an eBay rule: the step is a field of its form',
  'ebay/automation/tabs/AppliedTab.tsx': 'a link', 'ebay/automation/tabs/RulesTab.tsx': LOOK, 'ebay/automation/tabs/SuggestionsTab.tsx': 'a link',
  'rules-automation/_maker/RuleMaker.tsx': READS, 'rules-automation/_maker/RuleMakerPage.tsx': READS, 'rules-automation/_maker/save.ts': 'the maker: the step is a field of the rule that is being made', 'rules-automation/_money/RuleTasks.tsx': 'deletes', 'rules-automation/_money/saveMode.ts': 'behind the look of `RuleTasks.tsx`',
  'rules-automation/_review/ReviewAutomationBuilder.tsx': 'the letters that ask for a review: no ads', 'rules-automation/_rules/RuleFrame.tsx': READS, 'rules-automation/_rules/ruleApi.ts': 'behind the look: see who uses it',
  'rules-automation/_shared/RulesGrid.tsx': LOOK + '; many at once after a question with its tick', 'rules-automation/_shared/TabRules.tsx': READS, 'rules-automation/automations/AutomationsClient.tsx': 'many at once after a question with its tick; one: ' + LOOK, 'rules-automation/automations/RuleDetail.tsx': 'a test that changes nothing',
  'rules-automation/budget/_parts/EbayBudgets.tsx': READS, 'rules-automation/control-room/ControlRoomClient.tsx': ASKS, 'rules-automation/control-room/EngineDrawer.tsx': ASKS, 'rules-automation/control-room/RuleDrawer.tsx': ASKS, 'rules-automation/control-room/ServerSettings.tsx': READS,
  'rules-automation/dayparting/HourlyPlan.tsx': READS, 'rules-automation/keyword-harvest/rules/harvestRulesApi.ts': 'behind the look of the list of rules', 'rules-automation/keyword-harvest/sources/sourcesApi.ts': READS, 'rules-automation/negative-targeting/rules/wasteRulesApi.ts': 'behind the look of `WasteRulesView.tsx`',
  'rules-automation/tabs/RuleListTab.tsx': 'its list: ' + NOBODY + '; its history only reads',
}
const NAMES = /\b(?:saveMode|saveMany|saveModes|saveEbayMode|saveHarvestMode|restoreMode|sendMode|setRuleStep|upWays|useStep|ebayWrite|pressRule|pressSwitch)\b/
const USES: Readonly<Record<string, string>> = {
  'campaigns/_manager/RuleDock.tsx': LOOK, 'campaigns/_one/Automation.tsx': LOOK, 'ebay/automation/EbayAutomationHub.tsx': LOOK, 'ebay/automation/PostureBand.tsx': LOOK, 'ebay/automation/_lib/press.ts': 'the functions', 'ebay/automation/tabs/RulesTab.tsx': LOOK,
  'rules-automation/_maker/RuleMaker.tsx': 'the maker: the step is a field of the rule that is being made', 'rules-automation/_maker/save.ts': 'the functions', 'rules-automation/_money/RuleTasks.tsx': LOOK, 'rules-automation/_money/saveMode.ts': 'the functions',
  'rules-automation/_rules/StepUp.tsx': LOOK, 'rules-automation/_rules/modeRows.ts': 'the functions', 'rules-automation/_rules/ruleApi.ts': 'the functions', 'rules-automation/_rules/step.ts': 'the functions', 'rules-automation/_rules/useRuleTasks.tsx': LOOK,
  'rules-automation/_shared/RulesGrid.tsx': LOOK, 'rules-automation/automations/AutomationsClient.tsx': LOOK, 'rules-automation/bid/rules/bidPage.ts': 'called by the list of rules, `useRuleTasks.tsx`', 'rules-automation/keyword-harvest/rules/harvestPage.ts': 'called by the list of rules, `useRuleTasks.tsx`',
  'rules-automation/keyword-harvest/rules/harvestRulesApi.ts': 'the functions', 'rules-automation/negative-targeting/rules/WasteRulesView.tsx': LOOK, 'rules-automation/negative-targeting/rules/wasteRulesApi.ts': 'the functions',
}
describe('the step of a rule', () => {
  it('every file that touches one of the doors stands here with its reason', () => expect(having(DOORS)).toEqual(Object.keys(TOUCHES).sort()))
  it('every file that uses what is behind them stands here too, under whatever name it takes it', () => expect(having(NAMES)).toEqual(Object.keys(USES).sort()))
  it('each page that says so really has the look', () => { for (const f of Object.keys(USES).filter((f) => USES[f] === LOOK)) expect([f, /<(?:StepUp|Review|ReviewChangesModal)\b|\{step\.window\}/.test(code.get(f)!)]).toEqual([f, true]) })
  it('a window for many rules at once has the tick, with how many go to Auto', () => { for (const f of ['rules-automation/_shared/RulesGrid.tsx', 'rules-automation/automations/AutomationsClient.tsx']) expect([f, /&& !sure \? 'Tick the box first'/.test(code.get(f)!), /label=\{manyAlone\(/.test(code.get(f)!)]).toEqual([f, true, true]) })
  it('what no page opens stays so', () => { expect(having(/from '[^']*\/(?:AutomationDock|AutopilotControlRoom)'/)).toEqual([]); expect(having(/import \{[^}]*\bRuleListTab\b[^}]*\}/)).toEqual([]) })
})
