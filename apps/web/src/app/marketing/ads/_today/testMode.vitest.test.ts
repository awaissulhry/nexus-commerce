import { describe, expect, it } from 'vitest'
import { allInTest, goesTo, isInTest, testModeOf, testWords } from './testMode'

const bar = (amazon: boolean, ebay: boolean) => ({ channels: { amazon: { testMode: amazon }, ebay: { testMode: ebay } } }) as never
describe('test mode is said of the shops on the page', () => {
  it('Amazon in test says nothing about a page of eBay, and never that a yes to eBay stays here', () => {
    const t = testModeOf(bar(true, false))
    expect([testWords(t, { amazon: true, ebay: true }), testWords(t, { amazon: false, ebay: true })]).toEqual(['Amazon', null])
    expect([isInTest(t, 'amazon'), isInTest(t, 'ebay'), isInTest(t, 'google'), allInTest(t, [{ channel: 'amazon' }, { channel: 'ebay' }]), allInTest(t, [])]).toEqual([true, false, false, false, false])
  })
  it('names both, or the one that is chosen; not read is no test mode', () => {
    const t = testModeOf(bar(true, true))
    expect([testWords(t, { amazon: true, ebay: true }), testWords(t, { amazon: false, ebay: true }), testWords(testModeOf(null), { amazon: true, ebay: true })]).toEqual(['Amazon and eBay', 'eBay', null])
  })
  it('where a change goes: the shops that are live, and what stays here', () => {
    const both = { amazon: true, ebay: true }, one = testModeOf(bar(true, false))
    expect(goesTo(one, { amazon: false, ebay: true })).toEqual({ test: false, says: 'Changes go to eBay', note: null })
    expect(goesTo(one, both)).toEqual({ test: false, says: 'Changes go to eBay', note: 'Amazon is in test mode: what you change there stays in Nexus.' })
    expect(goesTo(testModeOf(bar(true, true)), both)).toEqual({ test: true, says: 'Only a test', note: 'Your changes are saved and noted here. Nothing goes to Amazon or eBay.' })
    expect(goesTo(testModeOf(bar(false, false)), both).says).toBe('Changes go to Amazon and eBay')
  })
})
