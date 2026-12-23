import { describe, expect, it } from 'vitest'
import { countedForOrders, uncountedOf } from './counted'

const item = (kind: string, baseUom: string, sourcing = 'BUY', isPpeComponent = false) => ({ id: `${kind}-${baseUom}`, kind, baseUom, sourcing, isPpeComponent })

describe('what is counted for the orders', () => {
  it('leather, fabric, protectors and what we make ourselves always are', () => {
    for (const one of [item('LEATHER', 'FT2'), item('TEXTILE', 'M'), item('LINING', 'M'), item('MEMBRANE', 'M'), item('PADDING', 'M2'), item('PROTECTOR', 'PAIR'), item('COMPONENT', 'M'), item('TRIM', 'M', 'MAKE'), item('TRIM', 'M', 'MAKE_OR_BUY')]) expect(countedForOrders(one, false), one.id).toBe(true)
  })
  it('the small things of a garment are when they are kept by the piece; sewing thread never is', () => {
    for (const one of [item('TRIM', 'PCS'), item('HARDWARE', 'SET'), item('TRIM', 'BOX'), item('PACKAGING', 'PAIR')]) expect(countedForOrders(one, false), one.id).toBe(true)
    for (const one of [item('TRIM', 'M'), item('HARDWARE', 'KG'), item('PACKAGING', 'ROLL'), item('THREAD', 'M'), item('THREAD', 'CONE'), item('THREAD', 'PCS')]) expect(countedForOrders(one, false), one.id).toBe(false)
  })
  it('a certified part and a label are counted however they are kept: a reflective tape by the metre, a care label by the roll, a certified thread', () => {
    for (const one of [item('TRIM', 'M', 'BUY', true), item('THREAD', 'CONE', 'BUY', true), item('LABEL', 'ROLL'), item('LABEL', 'M')]) expect(countedForOrders(one, false), one.id).toBe(true)
  })
  it('a number somebody wrote on it counts it; a rule about its supplier only does not', () => {
    const [thread, tape, wool] = [item('THREAD', 'M'), item('TRIM', 'M'), item('THREAD', 'CONE')]
    const rules = [
      { itemId: thread.id, method: 'MIN_MAX', safetyStock: null },
      { itemId: tape.id, method: 'ORDERS', safetyStock: '5.0000' },
      { itemId: wool.id, method: 'ORDERS', safetyStock: null },
    ]
    expect([...uncountedOf([thread, tape, wool], rules)]).toEqual([wool.id])
    expect(uncountedOf([thread, tape, wool], []).size).toBe(3)
  })
})
