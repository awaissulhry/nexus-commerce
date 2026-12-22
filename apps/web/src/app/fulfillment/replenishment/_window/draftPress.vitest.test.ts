import { describe, expect, it } from 'vitest'
import { createDraftPress, newPressKey, pressWhat } from './draftPress'
import { publishSkuList, readSkuList, skuListRow } from './skuList'

const what = pressWhat({ kind: 'po', productId: 'p1', supplierId: 's1', qty: 168 })

describe('one press = one draft (Idempotency-Key)', () => {
  it('a double click sends once: the second press gets no key while the first is on its way', () => {
    let n = 0
    const press = createDraftPress(() => `k${++n}`)
    expect(press.press(what)).toBe('k1')
    expect(press.busy).toBe(true)
    expect(press.press(what)).toBeNull()
    press.settle('done')
    expect(press.busy).toBe(false)
  })

  it('no answer: pressing again resends the SAME key, so the server replays the first request', () => {
    let n = 0
    const press = createDraftPress(() => `k${++n}`)
    expect(press.press(what)).toBe('k1')
    press.settle('unknown')
    expect(press.press(what)).toBe('k1')
  })

  it('a changed quantity or supplier is a new request with a new key', () => {
    let n = 0
    const press = createDraftPress(() => `k${++n}`)
    press.press(what)
    press.settle('unknown')
    expect(press.press(pressWhat({ kind: 'po', productId: 'p1', supplierId: 's1', qty: 180 }))).toBe('k2')
  })

  it('a raise of a draft is another request than a new line of the same quantity', () => {
    const at = { kind: 'po' as const, productId: 'p1', supplierId: 's1', qty: 22 }
    expect(pressWhat({ ...at, raisePoId: 'po1' })).not.toBe(pressWhat(at))
    expect(pressWhat({ ...at, raisePoId: null })).toBe(pressWhat(at))
  })

  it('after a draft is made or refused, the next press is a new request', () => {
    let n = 0
    const press = createDraftPress(() => `k${++n}`)
    press.press(what); press.settle('done')
    expect(press.press(what)).toBe('k2')
    press.settle('refused')
    expect(press.press(what)).toBe('k3')
  })

  it('keys differ', () => {
    expect(newPressKey(1, () => 0.5)).not.toBe(newPressKey(1, () => 0.5))
  })
})

describe('the published list', () => {
  it('finds the row of a SKU without case; none outside the list', () => {
    const list = { name: 'Suggestions', rows: [{ sku: 'GALE-JKT-BLK-M', productId: 'p1' }, { sku: 'B', productId: 'p2' }], offset: 25, total: 47 }
    publishSkuList(list)
    expect(readSkuList()).toBe(list)
    expect(skuListRow(list, 'gale-jkt-blk-m')?.productId).toBe('p1')
    expect(skuListRow(list, 'ELSEWHERE')).toBeNull()
    expect(skuListRow(null, 'B')).toBeNull()
    publishSkuList(null)
  })
})
