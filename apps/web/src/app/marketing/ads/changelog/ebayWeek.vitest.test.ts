/** The week of eBay that Nexus keeps names each campaign with its fees, its sales and its pieces; the card of the week shows them. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ebayWeekLines, type EbayWeekMover } from './ebayWeek'

const kept: EbayWeekMover[] = [
  { campaign: 'Tents, all', currency: 'EUR', feesCents: 4200, salesCents: 61000, sold: 7 },
  { campaign: 'Lamps', currency: 'EUR', feesCents: 150, salesCents: 0, sold: 0 },
  { campaign: 'Tents, London', currency: 'GBP', feesCents: 900, salesCents: 12000, sold: 1 },
]

describe('the campaigns of eBay in a week', () => {
  it('each has its name, its fees, its sales and its pieces', () => {
    const w = ebayWeekLines(kept)
    expect(w.currency).toBe('EUR')
    expect(w.lines.map((l) => [l.label, l.value])).toEqual([['Tents, all', 4200], ['Lamps', 150]])
    expect(w.lines[0]!.sub).toContain('610')
    expect(w.lines[0]!.sub).toContain('7 pieces')
  })
  it('money of two currencies is not in one picture: the others stand beside it', () => {
    expect(ebayWeekLines(kept).others).toEqual([{ id: 'Tents, London', name: 'Tents, London', currency: 'GBP', feesCents: 900 }])
  })
  it('nothing kept gives no line, never an empty one', () => {
    expect(ebayWeekLines(undefined).lines).toEqual([])
    expect(ebayWeekLines([{ campaign: 'Lamps', currency: 'EUR', feesCents: 0, salesCents: 0, sold: 0 }]).lines).toEqual([])
  })
  it('its words are the ones that the weekly count of eBay writes', () => {
    const writer = readFileSync(join(__dirname, '../../../../../../api/src/services/marketing/ebay-ads-digest-money.ts'), 'utf8'), one = /movers: input\.campaigns\s*\.map\(\(c\) => \(\{([^}]*)\}\)\)/.exec(writer)?.[1] ?? ''
    expect([...one.matchAll(/(\w+):/g)].map((m) => m[1])).toEqual(Object.keys(kept[0]!))
  })
})
