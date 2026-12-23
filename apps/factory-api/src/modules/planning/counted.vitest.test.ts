import { describe, expect, it } from 'vitest'
import { countedForOrders } from '@nexus/factory-domain/planning/mrp/counted'
import { ITEM_KINDS } from '@nexus/factory-domain/product/materials/rules'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { MAY_BE_UNCOUNTED } from './counted'

/** The question to the database and the rule say the same of every kind, unit and sourcing: neither may move without the other. */
describe('what may be uncounted, asked of the database', () => {
  it('is what the rule does not count, for every kind, unit, sourcing, certified or not', () => {
    const asked = (item: { kind: string; baseUom: string; sourcing: string; isPpeComponent: boolean }): boolean =>
      (MAY_BE_UNCOUNTED.kind.in as readonly string[]).includes(item.kind) &&
      item.sourcing === MAY_BE_UNCOUNTED.sourcing &&
      item.isPpeComponent === MAY_BE_UNCOUNTED.isPpeComponent &&
      (item.kind === MAY_BE_UNCOUNTED.OR[0]!.kind || !(MAY_BE_UNCOUNTED.OR[1]!.baseUom!.notIn as readonly string[]).includes(item.baseUom))
    let uncounted = 0
    for (const kind of ITEM_KINDS)
      for (const baseUom of UOMS)
        for (const sourcing of ['BUY', 'MAKE', 'MAKE_OR_BUY'])
          for (const isPpeComponent of [false, true]) {
            const item = { kind, baseUom, sourcing, isPpeComponent }
            expect(asked(item), JSON.stringify(item)).toBe(!countedForOrders(item, false))
            uncounted += Number(asked(item))
          }
    expect(uncounted).toBeGreaterThan(UOMS.length)
  })
})
