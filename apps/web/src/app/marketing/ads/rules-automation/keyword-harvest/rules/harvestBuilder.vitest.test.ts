/**
 * A harvest rule in the rule maker (`_maker/`): (a) its words never send the person to the Suggestions page, (b) "block it
 * where it was found" starts ON for a new rule and a stored rule keeps its own, (c) its mode goes through the harvest's own
 * route, as the Rules view reads it, a refusal inside a 200 answer is a refusal, and an edit keeps the mark of Auto.
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bodyOf, draftOf, newDraft, type RuleDraft } from '../../_maker/draft'
import { makerHref } from '../../_maker/kinds'
import { saveRule } from '../../_maker/save'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const action = (d: RuleDraft) => (bodyOf(d).actions as Array<Record<string, unknown>>)[0]
const stored = (a: object) => draftOf('keyword-harvesting', { rule: { id: 'h', name: 'H', enabled: true, autonomyLevel: 'AUTO', conditions: [], actions: [{ type: 'keyword-harvesting', control: 'automate', mappings: [], ...a }] } })

describe('a harvest rule is made and changed in the one rule maker', () => {
  it('no harvest wrapper: the view goes to the maker, the old editors are gone', () => {
    expect(read('./RuleWindow.tsx')).toContain("href={makerHref('keyword-harvesting', { ruleId: r.id })}")
    expect(read('../Harvest.tsx')).toContain("newHref={makerHref('keyword-harvesting', { market })}")
    expect(makerHref('keyword-harvesting', { ruleId: 'h' })).toBe('/marketing/ads/rules-automation/keyword-harvest/new-keyword-harvesting?ruleId=h')
    for (const f of ['HarvestRuleEditor.tsx', 'HarvestScopePicker.tsx', 'harvestRuleDraft.ts', 'RuleBuilder.tsx']) expect(existsSync(new URL(`../../_shared/${f}`, import.meta.url))).toBe(false)
  })
  it('(a) its words never name the Suggestions page', () => {
    for (const f of ['RuleMaker.tsx', 'Then.tsx', 'ModeCards.tsx', 'Live.tsx', 'mode.ts', 'kinds.ts']) expect([f, /Suggestions/.test(read(`../../_maker/${f}`))]).toEqual([f, false])
  })
  it('(b) block where found starts ON for a new rule; a stored rule keeps its own', () => {
    expect(action(newDraft('keyword-harvesting')).negateInSource).toBe(true)
    expect(action(newDraft('negative-targeting')).negateInSource).toBe(false)
    expect([action(stored({ negateInSource: true })).negateInSource, action(stored({ negateInSource: false })).negateInSource, action(stored({})).negateInSource]).toEqual([true, false, false])
  })
  it('(c) the mode goes through the harvest route, and a refusal inside a 200 is one', async () => {
    const sent: unknown[] = []
    const out = await saveRule(async (method, path, body) => { sent.push([method, path, body]); return { ok: true, status: 200, body: { results: [{ ok: false, error: 'It must watch 14 days first.' }] } } }, { kind: 'keyword-harvesting', id: 'h', body: {}, mode: 'AUTO', was: 'ASK' })
    expect(sent[1]).toEqual(['POST', 'harvest/rules/mode', { ids: ['h'], mode: 'AUTO' }])
    expect(out.notice).toMatchObject({ kind: 'mode', text: 'It must watch 14 days first.' })
  })
  it('(c) an edit keeps the mark of Auto; without it the engine would ask again', () => {
    const mark = { confirmedAt: '2026-03-01T08:00:00.000Z' }
    expect(action(stored({ harvestAuto: mark })).harvestAuto).toEqual(mark)
    expect(action(stored({}))).not.toHaveProperty('harvestAuto')
    // With a lower mode it stays behind: else a later Auto would work alone without a person's pick.
    for (const mode of ['ASK', 'WATCH', 'OFF'] as const) expect(action({ ...stored({ harvestAuto: mark }), mode })).not.toHaveProperty('harvestAuto')
  })
})
