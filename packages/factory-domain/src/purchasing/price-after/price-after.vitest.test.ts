import { describe, expect, it } from 'vitest'
import { allReplaced, pairedLines, paysReplacedGoods, pricedAs, priceIsKnown, priceIsSaid, replaces, worthPerBaseOf } from './price-after'

const metres = { baseUom: 'M', purchaseUom: 'ROLL', purchaseFactor: '50', consumptionUom: 'M', consumptionFactor: '1' } as const

describe('a price that comes after the goods', () => {
  it('0 is no price: it is how "as agreed" is kept', () => {
    expect([null, undefined, '0', '0.000000', '0.01'].map(priceIsKnown)).toEqual([false, false, false, false, true])
  })

  it('is asked in the unit the goods were written down in when that says exactly what came, else in the base unit', () => {
    expect(pricedAs({ quantity: '2', uom: 'ROLL', baseQuantity: '100.0000' }, metres)).toEqual({ quantity: '2', uom: 'ROLL' })
    // Two rolls, measured on arrival: the order must ask what is here, not what two rolls usually are.
    expect(pricedAs({ quantity: '2', uom: 'ROLL', baseQuantity: '98.5000' }, metres)).toEqual({ quantity: '98.5000', uom: 'M' })
    expect(pricedAs({ quantity: '3', uom: 'KG', baseQuantity: '40.0000' }, metres)).toEqual({ quantity: '40.0000', uom: 'M' })
  })
})

describe('the lines of an invoice that came first', () => {
  const zip = { id: 'zip', names: ['SEED-ZIP-1', 'Zip black', 'ZB-60'], quantity: '200' }
  const lining = { id: 'lining', names: ['SEED-LIN', 'Lining', null], quantity: '40' }
  const line = (id: string, description: string, quantity: string | null = '1', itemCode: string | null = null) => ({ id, description, quantity, itemCode })
  it('find their thing by its name, its code or the supplier’s number', () => {
    expect([...pairedLines([line('1', 'ZIP  BLACK 60 cm'), line('2', 'Fodera', '40', 'seed-lin')], [zip, lining])]).toEqual([['zip', '1'], ['lining', '2']])
    expect([...pairedLines([line('1', 'art. ZB-60')], [zip, lining])]).toEqual([['zip', '1']])
  })
  it('are left to a person when two could be meant', () => {
    expect(pairedLines([line('1', 'Zip black 60'), line('2', 'Zip black 70')], [zip]).size).toBe(0)
    expect(pairedLines([line('1', 'Zip black and lining')], [zip, lining]).size).toBe(0)
    // Two colours of one thing: by the colour the line names; a line that names none, or both, is left to a person.
    const [black, brown] = [{ ...lining, id: 'black', colour: 'Nero' }, { ...lining, id: 'brown', colour: 'Bruno' }]
    const text = (colour: string) => `${lining.names.find((name) => name)} ${colour}`
    expect([...pairedLines([line('1', text('bruno')), line('2', text('NERO'))], [black, brown])]).toEqual([['black', '2'], ['brown', '1']])
    expect(pairedLines([line('1', text('')), line('2', text('nero e bruno'))], [black, brown]).size).toBe(0)
  })
  it('the last line and the last thing are each other only when they are as many', () => {
    expect([...pairedLines([line('1', 'Zip black'), line('2', 'Tessuto', '40.00')], [zip, lining])]).toEqual([['zip', '1'], ['lining', '2']])
    expect([...pairedLines([line('1', 'Zip black'), line('2', 'Transport', '1')], [zip, lining])]).toEqual([['zip', '1']])
    expect(pairedLines([line('1', 'Tessuto', null)], [lining]).size).toBe(0)
  })
})

describe('goods no invoice comes for', () => {
  const line = { unitPrice: '0', quantity: '10', baseQuantity: '10', noInvoice: null, worthPerBase: null } as const
  it('a present is worth 0 and waits for nothing; "as agreed" waits; a price is the worth, in the currency of the material alone', () => {
    expect([priceIsSaid(line), priceIsSaid({ ...line, noInvoice: 'GIFT' }), priceIsSaid({ ...line, unitPrice: '2' })]).toEqual([false, true, true])
    expect(worthPerBaseOf({ ...line, noInvoice: 'GIFT', worthPerBase: '0' }, 'EUR', 'EUR')).toBe('0')
    expect(worthPerBaseOf(line, 'EUR', 'EUR')).toBeNull()
    expect(Number(worthPerBaseOf({ ...line, unitPrice: '3', quantity: '5' }, 'EUR', 'EUR'))).toBe(1.5)
    expect(worthPerBaseOf({ ...line, unitPrice: '3' }, 'USD', 'EUR')).toBeNull()
    expect(worthPerBaseOf({ ...line, noInvoice: 'REPLACEMENT', worthPerBase: '4.2' }, 'USD', 'EUR')).toBe('4.2')
  })
})

describe('new goods for bad ones', () => {
  const claimed = { quantity: '100', hides: 0, replaced: '0', replacedHides: 0, worthPerBase: '4.2' }
  it('are worth what the bad ones were: all, a part, and the rest later', () => {
    expect(replaces(claimed, { quantity: '100', hides: 0 })).toEqual({ fits: true, owed: '100.0000', worthPerBase: '4.200000' })
    expect(replaces(claimed, { quantity: '60', hides: 0 })).toEqual({ fits: true, owed: '100.0000', worthPerBase: '4.200000' })
    expect(replaces({ ...claimed, replaced: '60' }, { quantity: '40', hides: 0 })).toEqual({ fits: true, owed: '40.0000', worthPerBase: '4.200000' })
  })
  it('a little more came: the same money lies in more goods, never more money; much more is something else', () => {
    const little = replaces(claimed, { quantity: '105', hides: 0 })
    expect(little).toEqual({ fits: true, owed: '100.0000', worthPerBase: '4.000000' })
    expect(replaces(claimed, { quantity: '120', hides: 0 })).toEqual({ fits: false, owed: '100.0000', why: 'MORE' })
    expect(replaces({ ...claimed, worthPerBase: null }, { quantity: '10', hides: 0 })).toEqual({ fits: false, owed: '100.0000', why: 'NO_WORTH' })
  })
  it('hides are counted: as many as were bad, of whatever area', () => {
    const hides = { ...claimed, hides: 2 }
    expect(replaces(hides, { quantity: '125', hides: 2 })).toMatchObject({ fits: true, worthPerBase: '3.360000' })
    expect(replaces(hides, { quantity: '125', hides: 3 })).toMatchObject({ fits: false, why: 'MORE' })
    expect(allReplaced({ ...hides, replaced: '90', replacedHides: 2 })).toBe(true)
  })
  it('a claim that got all of it waits for none any more', () => {
    expect(allReplaced({ ...claimed, replaced: '98' })).toBe(true)
    expect(allReplaced({ ...claimed, replaced: '97' })).toBe(false)
    expect(replaces({ ...claimed, replaced: '99' }, { quantity: '1', hides: 0 })).toBeNull()
  })
  it('a credit note pays back the rest, or the bad goods too: then the new ones are paid after all', () => {
    expect(paysReplacedGoods(16_800, 16_800)).toBe(false)
    expect(paysReplacedGoods(42_000, 16_800)).toBe(true)
    expect(paysReplacedGoods(42_000, 0)).toBe(true)
  })
})
