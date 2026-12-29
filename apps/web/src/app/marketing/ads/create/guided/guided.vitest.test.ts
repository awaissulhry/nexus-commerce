import { describe, expect, it } from 'vitest'
import { guidedBody, guidedNames, guidedNumbers, guidedStart, type GuidedForm } from './guided'

const form = (o: Partial<GuidedForm> = {}): GuidedForm => { const f = { ...guidedStart(), market: 'FR', group: 'Alfa' }; return { ...f, plans: guidedNames('Alfa', guidedNumbers(f, { bid: '0.40', day: '5' }).plans!), ...o } }
describe('Guided', () => {
  it('the words and the blocks go into Research only, each with its own match and bid', () => {
    const b = guidedBody(form({ words: [{ text: 'alfa boots', match: 'EXACT', bid: '0.55' }], blocks: [{ text: 'kids', match: 'PHRASE' }] }))
    expect(b.campaigns.map((c) => [c.name, c.keywords.length, c.negKeywords.length])).toEqual([['Alfa - Auto', 0, 0], ['Alfa - Research', 1, 1], ['Alfa - Performance', 0, 0], ['Alfa - Product Target', 0, 0]])
    expect(b.campaigns[1]!.keywords[0]).toEqual({ text: 'alfa boots', matchType: 'EXACT', bidEur: 0.55 })
  })
  it('without the pages of others there are three, and no rule aims at a product', () => {
    const b = guidedBody(form({ pages: false }))
    expect(b.campaigns).toHaveLength(3); expect(b.rules.harvest!.rows['q-auto']!.tBox).toBe(false); expect(guidedBody(form()).rules.harvest!.rows['q-auto']!.tBox).toBe(true)
  })
  it('a tick the person changed stays when a campaign goes and comes back', () => {
    const f = form(); f.rules = { ...f.rules, harvest: { ...f.rules.harvest, rows: { 'q-research': { st: true, tB: true, tP: false, tE: false, tBox: false, nP: false, nE: false, nBox: false } } } }
    expect(guidedBody(f).rules.harvest!.rows).toMatchObject({ 'q-auto': { tE: true }, 'q-research': { tB: true, tE: false } })
  })
})
