import { describe, expect, it } from 'vitest'
import { pairedLines, pricedAs, priceIsKnown } from './price-after'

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
  })
  it('the last line and the last thing are each other only when they are as many', () => {
    expect([...pairedLines([line('1', 'Zip black'), line('2', 'Tessuto', '40.00')], [zip, lining])]).toEqual([['zip', '1'], ['lining', '2']])
    expect([...pairedLines([line('1', 'Zip black'), line('2', 'Transport', '1')], [zip, lining])]).toEqual([['zip', '1']])
    expect(pairedLines([line('1', 'Tessuto', null)], [lining]).size).toBe(0)
  })
})
