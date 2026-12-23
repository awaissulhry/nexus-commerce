import { describe, expect, it } from 'vitest'
import { countedForOrders, uncountedOf } from './counted'

const item = (kind: string, baseUom: string, sourcing = 'BUY') => ({ id: `${kind}-${baseUom}`, kind, baseUom, sourcing })

describe('what is counted for the orders', () => {
  it('leather, fabric, protectors and what we make ourselves always are', () => {
    for (const one of [item('LEATHER', 'FT2'), item('TEXTILE', 'M'), item('LINING', 'M'), item('MEMBRANE', 'M'), item('PADDING', 'M2'), item('PROTECTOR', 'PAIR'), item('COMPONENT', 'M'), item('TRIM', 'M', 'MAKE')]) expect(countedForOrders(one, false), one.id).toBe(true)
  })
  it('the small things of a garment are when they are kept by the piece; sewing thread never is', () => {
    for (const one of [item('TRIM', 'PCS'), item('HARDWARE', 'SET'), item('LABEL', 'PCS'), item('PACKAGING', 'PAIR')]) expect(countedForOrders(one, false), one.id).toBe(true)
    for (const one of [item('TRIM', 'M'), item('HARDWARE', 'KG'), item('PACKAGING', 'ROLL'), item('THREAD', 'M'), item('THREAD', 'CONE'), item('THREAD', 'PCS')]) expect(countedForOrders(one, false), one.id).toBe(false)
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
