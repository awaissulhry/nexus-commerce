import { describe, expect, it } from 'vitest'
import type { AdsTodayKindLine, AdsTodayRule } from '@nexus/shared/ads-today'
import { kindsFor } from './shopKinds'

const rule = (id: string, channel: 'amazon' | 'ebay', step: AdsTodayRule['step'], alone7d: number | null): AdsTodayRule => ({ id, name: id, step, channel, from: 'rule', closed: null, alone7d, yes: 0, no: 0, limits: null })
// 365 alone: 300 of a rule, 61 of the engines, 4 of a rule of eBay.
const bid: AdsTodayKindLine = { kind: 'bid', step: 'AUTO', steps: { OFF: 0, WATCH: 0, ASK: 1, AUTO: 2 }, alone7d: 365, rules: [rule('a', 'amazon', 'AUTO', 300), rule('b', 'ebay', 'ASK', 4), rule('c', 'amazon', 'AUTO', null)] }
const of = (amazon: boolean, ebay: boolean) => { const k = kindsFor([bid], { amazon, ebay })![0]!; return [k.step, k.alone7d, k.rules.map((r) => r.id), k.steps] }
describe('how far Nexus goes alone, at the chosen shops', () => {
  it('eBay alone: its rules, their step and what they did', () => expect(of(false, true)).toEqual(['ASK', 4, ['b'], { OFF: 0, WATCH: 0, ASK: 1, AUTO: 0 }]))
  it('Amazon alone: the rest, with what the engines did', () => expect(of(true, false)).toEqual(['AUTO', 361, ['a', 'c'], { OFF: 0, WATCH: 0, ASK: 0, AUTO: 2 }]))
  it('both, or none known yet: as it was read', () => { expect(of(true, true)).toEqual(['AUTO', 365, ['a', 'b', 'c'], bid.steps]); expect(kindsFor(null, { amazon: false, ebay: true })).toBeNull() })
  it('a kind without a rule there is off', () => expect(kindsFor([{ ...bid, rules: [rule('a', 'amazon', 'AUTO', 9)], alone7d: 9 }], { amazon: false, ebay: true })![0]).toMatchObject({ step: 'OFF', alone7d: 0, rules: [] }))
})
