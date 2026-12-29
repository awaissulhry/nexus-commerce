import { describe, expect, it } from 'vitest'
import { asksItself, heldHere, modeOf } from './rules'

const rule = (level: string, control?: string, ceiling = 'AUTO') => ({ level, ceiling, actions: [{ type: 'bid', ...(control ? { control } : {}) }, { type: 'notify' }] })
describe('how a rule runs, in one word', () => {
  it('a rule that asks by its own switch is on "Ask me", also when Auto or Watch is stored; every other rule is what it is', () => {
    expect(['AUTO', 'OBSERVE', 'PROPOSE', 'OFF'].map((l) => modeOf(rule(l, 'manual')))).toEqual(['PROPOSE', 'PROPOSE', 'PROPOSE', 'OFF'])
    expect(['AUTO', 'OBSERVE', 'PROPOSE', 'OFF'].map((l) => modeOf(rule(l, 'automate')))).toEqual(['AUTO', 'OBSERVE', 'PROPOSE', 'OFF'])
    expect([asksItself({}), asksItself({ actions: null }), asksItself({ actions: [] }), modeOf({ level: 'AUTO' })]).toEqual([false, false, false, 'AUTO'])
  })
  it('this panel sets the level only: Auto and Watch are closed for a rule that asks by its own switch, and it says where to change that', () => {
    expect(['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'].map((m) => !!heldHere(rule('PROPOSE', 'manual'), m))).toEqual([false, true, false, true]); expect(heldHere(rule('PROPOSE', 'manual'), 'AUTO')).toMatch(/Open the rule/)
    expect(['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'].map((m) => !!heldHere(rule('PROPOSE', 'automate', 'PROPOSE'), m))).toEqual([false, false, false, true]); expect(heldHere(rule('PROPOSE', 'automate'), 'AUTO')).toBeNull()
  })
})
