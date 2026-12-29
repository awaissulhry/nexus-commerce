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

const READS = 'only reads', NOBODY = 'no page opens it any more', LOOK = 'up only after the look and its tick', JUDGE = 'the judge, no rule: a page can take it up to "Ask me" only', OFF = 'makes a new one, and it is born off'
const DOORS = /autonomy\/rules|automation-rules|rules\/mode|\$\{RULES\}\/mode|automation\/rules|automation\/(?:state|autonomy|resume)|engine-switch|automation\/brain|coverage-(?:sets|terms)|autopilot-plans|\/graduate\b/
const TOUCHES: Readonly<Record<string, string>> = {
  '_frame/FrameFacts.tsx': READS, '_frame/stopAll.ts': 'Stop all, and Start: `StopWindow.tsx` has the tick', '_overview/_windows/GapWindow.tsx': 'puts campaigns into an eBay rule, after its look; the step stays', '_shared/AutomationDock.tsx': NOBODY, '_shared/RuleAssignModal.tsx': OFF,
  '_shared/writesFit/knownNames.ts': 'only for a test, no page loads it: it names a route',
  'ai-advertising/brain/Alone.tsx': READS, 'ai-advertising/brain/Brain.tsx': READS, 'ai-advertising/brain/BrainWindow.tsx': READS, 'ai-advertising/brain/Learned.tsx': READS, 'ai-advertising/brain/brainApi.ts': 'behind the looks of the Brain: see who uses it',
  'ai-advertising/goals/goalWords.ts': 'the rule of a goal that is gone: Off or Ask me, its type knows no other step', 'settings/Automation.tsx': JUDGE, 'settings/Limits.tsx': READS,
  'autopilot/AutopilotControlRoom.tsx': NOBODY, 'budget-manager/_camps/Drafts.tsx': OFF,
  'campaigns/_one/PageOne.tsx': 'the page one guard: ' + LOOK, 'rules-automation/bid/ebay.ts': 'a link', 'rules-automation/bid/bids/KeywordWindow.tsx': READS, 'rules-automation/bid/bids/bidsApi.ts': 'a goal of the Brain, behind the look of `useBidTasks.tsx`', 'rules-automation/bid/rules/BrainWindow.tsx': READS,
  'campaigns/_manager/AdManager.tsx': 'a link', 'campaigns/_manager/rules.ts': 'reads, and writes only the place of a rule', 'campaigns/_one/Automation.tsx': 'a link; ' + LOOK, 'create/single/SingleMaker.tsx': READS, 'create/super-wizard/SuperWizard.tsx': 'a new goal with new campaigns: its step is picked in the wizard',
  'ebay/automation/EbayAutomationHub.tsx': LOOK, 'ebay/automation/PostureBand.tsx': LOOK + '; the stop goes at once', 'ebay/automation/_lib/press.ts': 'one press: only down', 'ebay/automation/rules/RuleEditor.tsx': 'the maker of an eBay rule: the step is a field of its form', 'ebay/automation/tabs/RulesTab.tsx': LOOK,
  'rules-automation/_maker/RuleMaker.tsx': READS, 'rules-automation/_maker/RuleMakerPage.tsx': READS, 'rules-automation/_maker/save.ts': 'the maker: the step is a field of the rule that is being made', 'rules-automation/_money/DeleteRules.tsx': 'deletes',
  'rules-automation/_review/ReviewAutomationBuilder.tsx': 'the letters that ask for a review: no ads', 'rules-automation/_rules/RuleFrame.tsx': READS, 'rules-automation/_rules/ruleApi.ts': 'behind the look: see who uses it',
  'rules-automation/_shared/RulesGrid.tsx': NOBODY + ', and it asks', 'rules-automation/_shared/TabRules.tsx': READS, 'rules-automation/automations/AutomationsClient.tsx': 'many at once after a question with its tick; one: ' + LOOK, 'rules-automation/automations/RuleDetail.tsx': 'a test that changes nothing',
  'rules-automation/budget/_parts/EbayBudgets.tsx': READS, 'rules-automation/control-room/_room/HelperWindow.tsx': READS, 'rules-automation/control-room/_room/Windows.tsx': 'a link',
  'rules-automation/control-room/_room/helperLines.ts': 'the limits of a rule, in the look of the Control room', 'rules-automation/control-room/_room/saves.ts': 'behind the looks of the Control room: see who uses it',
  'rules-automation/dayparting/HourlyPlan.tsx': READS, 'rules-automation/keyword-harvest/rules/harvestRulesApi.ts': 'behind the look of the list of rules', 'rules-automation/keyword-harvest/sources/sourcesApi.ts': READS, 'rules-automation/negative-targeting/rules/rulesApi.ts': 'behind the look of the list of rules',
  'rules-automation/tabs/RuleListTab.tsx': 'its list: ' + NOBODY + '; its history only reads', 'suggestions/LimitsWindow.tsx': READS, 'suggestions/Suggestions.tsx': JUDGE,
}
const NAMES = /\b(?:saveMode|saveModes|saveEbayMode|saveHarvestMode|saveNegMode|restoreMode|sendMode|saveStep|stepWays|shelfWays|saveDial|putDial|haltShop|setRuleStep|upWays|useStep|ebayWrite|startEbay|pressRule|pressSwitch|saveBrainSteps|startParts|startEvery|askEnrollment|askBrainKill|decideBrainRequest|saveGoalSetting)\b/
const LIST = 'called by the list of rules, `useRuleTasks.tsx`', FUNCTIONS = 'the functions', BRAIN = 'to Auto, and a start of what works alone: a window of the Brain with its tick'
const USES: Readonly<Record<string, string>> = {
  '_today/back.ts': '"Ask me too": only down', 'ai-advertising/brain/Alone.tsx': BRAIN, 'ai-advertising/brain/Brain.tsx': BRAIN, 'ai-advertising/brain/BrainWindow.tsx': BRAIN, 'ai-advertising/brain/brainApi.ts': FUNCTIONS, 'campaigns/_manager/RuleDock.tsx': LOOK, 'campaigns/_one/Automation.tsx': LOOK, 'changelog/ChangeLog.tsx': LOOK,
  'ebay/automation/EbayAutomationHub.tsx': LOOK, 'ebay/automation/PostureBand.tsx': LOOK, 'ebay/automation/_lib/press.ts': FUNCTIONS, 'ebay/automation/tabs/RulesTab.tsx': LOOK,
  'rules-automation/_maker/RuleMaker.tsx': 'the maker: the step is a field of the rule that is being made', 'rules-automation/_maker/save.ts': FUNCTIONS, 'rules-automation/_money/moneyPage.ts': LIST,
  'rules-automation/_rules/StepUp.tsx': LOOK, 'rules-automation/_rules/modeRows.ts': FUNCTIONS, 'rules-automation/_rules/ruleApi.ts': FUNCTIONS, 'rules-automation/_rules/step.ts': FUNCTIONS, 'rules-automation/_rules/useRuleTasks.tsx': LOOK,
  'rules-automation/_shared/RulesGrid.tsx': LOOK, 'rules-automation/automations/AutomationsClient.tsx': LOOK, 'rules-automation/bid/rules/bidPage.ts': LIST, 'rules-automation/bid/bids/bidsApi.ts': FUNCTIONS, 'rules-automation/bid/bids/useBidTasks.tsx': LOOK, 'rules-automation/bid/rules/useBidRuleTasks.tsx': 'the Brain: its looks are shown by the list of rules, `useRuleTasks.tsx`',
  'rules-automation/control-room/_room/ControlRoom.tsx': LOOK, 'rules-automation/control-room/_room/Dials.tsx': 'the switch of a shop: a window with its tick', 'rules-automation/control-room/_room/helperLines.ts': 'lines of the look of the Control room', 'rules-automation/control-room/_room/saves.ts': FUNCTIONS,
  'rules-automation/keyword-harvest/rules/harvestPage.ts': LIST, 'rules-automation/keyword-harvest/rules/harvestRulesApi.ts': FUNCTIONS, 'rules-automation/negative-targeting/rules/negativePage.ts': LIST, 'rules-automation/negative-targeting/rules/rulesApi.ts': FUNCTIONS,
  'suggestions/AloneWindow.tsx': 'to Auto: a window with its proof and its tick', 'suggestions/LimitsWindow.tsx': 'to Auto it goes on to that window; to Watch or Ask me nothing works alone', 'suggestions/step.ts': FUNCTIONS,
  'what-works/_works/WhatWorks.tsx': JUDGE, 'what-works/_works/windows.tsx': LOOK,
}
describe('the step of a rule', () => {
  it('every file that touches one of the doors stands here with its reason', () => expect(having(DOORS)).toEqual(Object.keys(TOUCHES).sort()))
  it('every file that uses what is behind them stands here too, under whatever name it takes it', () => expect(having(NAMES)).toEqual(Object.keys(USES).sort()))
  it('nobody takes them as a bundle, where the names do not show', () => expect(having(/import \* as \w+ from '[^']*\/(?:ruleApi|step|press|saves|bidsApi|harvestRulesApi|rulesApi)'/)).toEqual([]))
  it('the page one guard goes up in the look only', () => expect(/\(v \? setAsk\(true\) :/.test(code.get('campaigns/_one/PageOne.tsx')!) && /<StepUp\b/.test(code.get('campaigns/_one/PageOne.tsx')!)).toBe(true))
  it('each page that says so really has the look', () => { for (const f of Object.keys(USES).filter((f) => USES[f] === LOOK)) expect([f, /<(?:StepUp|Review|ReviewChangesModal|LookAndSave)\b|\{step\.window\}/.test(code.get(f)!)]).toEqual([f, true]) })
  it('the windows with a tick of their own have it', () => { for (const [f, tick] of [['ai-advertising/brain/LookSteps.tsx', /auto\.length && !sure \? 'Tick the box first'/], ['ai-advertising/brain/LookSteps.tsx', /sure \? null : 'Tick the box first'/], ['ai-advertising/brain/BrainWindow.tsx', /ask\.to === 'AUTO' && !sure \? 'Tick the box first'/], ['ai-advertising/brain/BrainWindow.tsx', /worksAloneAgain\(rows\) \? setAgain/], ['ai-advertising/brain/Alone.tsx', /worksAloneAgain\(\[r\]\) \? setAgain/], ['suggestions/AloneWindow.tsx', /I understand:/], ['suggestions/LimitsWindow.tsx', /if \(next === 'AUTO'\) \{ onAuto\(/], ['rules-automation/control-room/_room/Dials.tsx', /up && !sure \? 'Tick the box first'/], ['rules-automation/control-room/_room/Dials.tsx', /starts \? null : 'Tick the box first'/]] as const) expect([f, tick.test(code.get(f)!)]).toEqual([f, true]) })
  it('a window for many rules at once has the tick, with how many go to Auto', () => { for (const f of ['rules-automation/_shared/RulesGrid.tsx', 'rules-automation/automations/AutomationsClient.tsx']) expect([f, /&& !sure \? 'Tick the box first'/.test(code.get(f)!), /label=\{manyAlone\(/.test(code.get(f)!)]).toEqual([f, true, true]) })
  it('what no page opens stays so', () => { expect(having(/from '[^']*\/(?:AutomationDock|AutopilotControlRoom|RulesGrid)'/)).toEqual([]); expect(having(/import \{[^}]*\bRuleListTab\b[^}]*\}/)).toEqual([]) })
})
