/**
 * No page lets a rule do more with one press. The step of a rule is written in few places, and each page that calls them shows the look
 * with its tick before a step up. A new place turns this red: use `useStep` (`StepUp.tsx`), or the list of rules (`useRuleTasks.tsx`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ADS = join(__dirname, '../..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [] })
/** Code without its comments. */
const code = new Map(files(ADS).map((p) => [relative(ADS, p), readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/ .*$/gm, '')]))
const having = (r: RegExp) => [...code].filter(([, s]) => r.test(s)).map(([f]) => f).sort()

/** A request that sets the step of a rule: the level of Amazon's rules, the two routes for many, a rule of eBay. */
const WRITES = /autonomy\/rules\/\$\{[^`]*`[^;]{0,240}\blevel\b|(?:harvest|waste)\/rules\/mode|\$\{RULES\}\/mode|automation\/rules\/\$\{[^`/]*`[^;]{0,160}(?:mode|enabled|ebayModeBody|wireBody)/
/** What a page calls for it. */
const CALLS = /\b(?:saveMode|saveModes|saveEbayMode|saveHarvestMode|saveNegMode|restoreMode|sendMode|saveStep|stepWays|shelfWays|setRuleStep|upWays|waysAround|useStep)\(/
describe('the step of a rule', () => {
  it('is written only here', () => expect(having(WRITES)).toEqual([
    '_shared/AutomationDock.tsx', // nobody opens it any more: see below
    'ai-advertising/goals/goalWords.ts', // the rule of a goal that is gone: "Off" or "Ask me", its type knows no other step
    'ebay/automation/rules/RuleEditor.tsx', // the maker of an eBay rule: the step is a field of its form, with a Save of its own
    'ebay/automation/tabs/RulesTab.tsx', // down, and the step of a rule that is off
    'rules-automation/_maker/save.ts',
    'rules-automation/_rules/ruleApi.ts',
    'rules-automation/_shared/RulesGrid.tsx', // for one rule after the look; for many after a question that counts them
    'rules-automation/automations/AutomationsClient.tsx', // only for many rules, after a question that counts them
    'rules-automation/keyword-harvest/rules/harvestRulesApi.ts',
    'rules-automation/negative-targeting/rules/rulesApi.ts',
  ]))
  it('is set only by a page with the look', () => expect(having(CALLS).filter((f) => !/(?:ruleApi|_maker\/save|harvestRulesApi|rulesApi|modeRows)\.ts$/.test(f))).toEqual([
    '_today/back.ts', // "Ask me too": only down
    'campaigns/_manager/RuleDock.tsx',
    'campaigns/_one/Automation.tsx',
    'changelog/ChangeLog.tsx',
    'ebay/automation/tabs/RulesTab.tsx',
    'rules-automation/_maker/RuleMaker.tsx', // the maker: the step is a field of the rule that is being made
    'rules-automation/_money/moneyPage.ts', // these four are called by the list of rules (`useRuleTasks.tsx`): here
    'rules-automation/_rules/StepUp.tsx',
    'rules-automation/_rules/step.ts',
    'rules-automation/_rules/useRuleTasks.tsx',
    'rules-automation/_shared/RulesGrid.tsx',
    'rules-automation/automations/AutomationsClient.tsx',
    'rules-automation/bid/rules/bidPage.ts', // here
    'rules-automation/control-room/_room/ControlRoom.tsx', // the look of the Control room (`LookAndSave.tsx`)
    'rules-automation/control-room/_room/helperLines.ts', // lines of that look
    'rules-automation/control-room/_room/saves.ts',
    'rules-automation/keyword-harvest/rules/harvestPage.ts', // here
    'rules-automation/negative-targeting/rules/negativePage.ts', // and here
    'suggestions/AloneWindow.tsx', // "Let it do it alone": the window with its proof and its tick
    'suggestions/LimitsWindow.tsx', // Auto goes on to that window
    'suggestions/step.ts',
    'what-works/_works/WhatWorks.tsx', // the judge, no rule: a page can take it up to "Ask me" only
    'what-works/_works/windows.tsx', // only down, in the look
  ]))
  it('each of them shows the look', () => {
    for (const f of ['campaigns/_manager/RuleDock.tsx', 'campaigns/_one/Automation.tsx', 'changelog/ChangeLog.tsx', 'rules-automation/automations/AutomationsClient.tsx']) expect([f, /\buseStep\(/.test(code.get(f)!) && /\{step\.window\}/.test(code.get(f)!)]).toEqual([f, true])
    for (const [f, look] of [['ebay/automation/tabs/RulesTab.tsx', /<StepUp\b/], ['rules-automation/_shared/RulesGrid.tsx', /<StepUp\b/], ['rules-automation/_rules/StepUp.tsx', /<Review\b/], ['rules-automation/_rules/useRuleTasks.tsx', /<ReviewChangesModal\b/], ['rules-automation/control-room/_room/ControlRoom.tsx', /<LookAndSave\b/], ['what-works/_works/windows.tsx', /<LookAndSave\b/], ['suggestions/AloneWindow.tsx', /I understand:/], ['suggestions/LimitsWindow.tsx', /if \(next === 'AUTO'\) \{ onAuto\(/]] as const) expect([f, look.test(code.get(f)!)]).toEqual([f, true])
  })
  it('the old panel of the campaigns is opened by nobody', () => expect(having(/from '[^']*\/AutomationDock'/)).toEqual([]))
})
