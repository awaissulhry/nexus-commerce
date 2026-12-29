/**
 * How a stored rule runs, and the server's own words for a refused save. What the rule maker does with them (a new rule
 * never asks for Auto, the mode a rule really has, the notices): `_maker/maker.vitest.test.ts` and `_maker/draft.vitest.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { refusalFrom, ruleLevel, saveFailed, scopeForSave, storedBelt } from './ruleBuilderSave'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 4b's and 4c's refusal body, as `invalidValuesBody` in ads-rule-values.ts writes it. */
const invalid = (problems: string[]) => ({ error: problems.join(' '), problems })

describe('the premises', () => {
  it('JSON drops a key set to undefined — "All markets" sent as undefined never reached the server', () => {
    expect(JSON.stringify({ scopeMarketplace: undefined })).toBe('{}')
    expect(JSON.stringify({ scopeMarketplace: scopeForSave('all') })).toBe('{"scopeMarketplace":null}')
  })
  it('the API refusal shapes this file reads are the ones the API writes', () => {
    expect(read('../../../../../../../api/src/services/advertising/ads-rule-values.ts'))
      .toContain("export const invalidValuesBody = (problems: string[]) => ({ error: problems.join(' '), problems })")
    const crud = read('../../../../../../../api/src/services/advertising/ads-rule-crud.service.ts')
    expect(crud).toMatch(/error: 'gate_not_open'[\s\S]{0,200}message: `/)
  })
})

describe('ruleLevel — the level a stored rule is at', () => {
  it('a switched-off rule is Off whatever its level says', () => {
    expect(ruleLevel({ enabled: false, autonomyLevel: 'AUTO', dryRun: false })).toBe('OFF')
  })
  it('reads autonomyLevel, not dryRun', () => {
    expect(ruleLevel({ enabled: true, autonomyLevel: 'PROPOSE', dryRun: false })).toBe('PROPOSE')
    expect(ruleLevel({ enabled: true, autonomyLevel: 'OBSERVE', dryRun: true })).toBe('OBSERVE')
    expect(ruleLevel({ enabled: true, autonomyLevel: 'AUTO', dryRun: false })).toBe('AUTO')
    expect(ruleLevel({ enabled: true, autonomyLevel: 'OFF', dryRun: true })).toBe('OFF')
  })
  it('only a row without a known level falls back to dryRun', () => {
    expect(ruleLevel({ enabled: true, autonomyLevel: null, dryRun: false })).toBe('AUTO')
    expect(ruleLevel({ enabled: true, dryRun: true })).toBe('PROPOSE')
  })
})

describe('refusalFrom — the server says why', () => {
  it('🔴 4c: one problem is shown as its sentence', () => {
    const sentence = 'This rule is scoped to DE, but 3 of its picked campaigns are in ES, FR and IT. Remove those picks, or scope the rule to All markets.'
    expect(refusalFrom(400, invalid([sentence]))).toEqual({ sentence, problems: [] })
  })
  it('4b: more than one problem is a list, not one run-on line', () => {
    const problems = ['Max bid: "12,5,0" is not a number.', 'Decrease by: 120 is more than 100%.']
    expect(refusalFrom(400, invalid(problems))).toEqual({ sentence: 'The server named 2 things to fix:', problems })
  })
  it('an error that is its own summary is kept above the list', () => {
    expect(refusalFrom(400, { error: 'Two values cannot be saved.', problems: ['a b', 'c d'] }).sentence).toBe('Two values cannot be saved.')
  })
  it('🔴 a 409 from the level route shows its message, not its code', () => {
    const message = 'AUTO only after the graduation gate: 3 evaluations — need at least 10 to prove the rule has run.'
    expect(refusalFrom(409, { ok: false, error: 'gate_not_open', maxLevel: 'PROPOSE', failures: ['HAS_EVALUATIONS'], message })).toEqual({ sentence: message, problems: [] })
    expect(refusalFrom(400, { error: 'untranslatable_conditions', metrics: ['X'], message: 'No engine signal exists for: X.' }).sentence).toBe('No engine signal exists for: X.')
  })
  it('a bare code or no body still gets a sentence', () => {
    expect(refusalFrom(404, { error: 'not_found' }).sentence).toBe('This rule no longer exists. It may have been deleted.')
    expect(refusalFrom(502, {}).sentence).toMatch(/^The server failed while saving \(HTTP 502\)/)
    expect(refusalFrom(500, { statusCode: 500, error: 'Internal Server Error', message: 'boom at line 3' }).sentence).toBe('boom at line 3')
    expect(refusalFrom(422, { error: 'weird_code' }).sentence).toBe('The server refused the save (HTTP 422): weird_code.')
    expect(refusalFrom(400, { error: 'name + trigger required' }).sentence).toBe('name + trigger required')
  })
})

describe('saveFailed', () => {
  it('a 2xx with an error is a failure; a 2xx with the rule is not', () => {
    expect(saveFailed(true, { error: 'x' })).toBe(true)
    expect(saveFailed(true, { rule: { id: 'r1' } })).toBe(false)
    expect(saveFailed(false, {})).toBe(true)
    expect(saveFailed(true, null)).toBe(false)
  })
})

describe('storedBelt', () => {
  it('only the two words the engine knows', () => {
    expect([storedBelt({ actions: [{ control: 'manual' }] }), storedBelt({ actions: [{ control: 'x' }] }), storedBelt({ actions: null }), storedBelt({})]).toEqual(['manual', null, null, null])
  })
})
