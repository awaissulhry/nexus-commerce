import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { abilitiesOf } from '../../model'
import { OWN_ORDER_PARTS, PRODUCTION_PARTS } from './api'

/**
 * owb-of-lm12 (LOOK MATCH B9/B10; prototype: the designer's order page shows Asks & changes, People, Next dates and the holds) — a
 * designer ON the order without "Allow production" asks the production read for the Overview's parts by name (the server answers
 * them to orders.view.own: production-read.ts OWN_ORDER_PARTS, the same list); the Production tab stays "Allow production" only.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-of-lm12: the designer\'s Overview parts', () => {
  it('the Overview\'s parts: never the work orders or quality; the same list as the server\'s', () => {
    expect([...OWN_ORDER_PARTS]).toEqual(['headline', 'lines', 'dates', 'people', 'changes'])
    for (const part of OWN_ORDER_PARTS) expect(PRODUCTION_PARTS).toContain(part)
    expect(OWN_ORDER_PARTS).not.toContain('work')
    expect(OWN_ORDER_PARTS).not.toContain('quality')
    const server = read('../../../../../../../factory-api/src/modules/sales/orders/production-read.ts')
    expect(server).toContain("export const OWN_ORDER_PARTS: readonly ProductionPart[] = Object.freeze(['headline', 'lines', 'dates', 'people', 'changes'])")
  })
  it('the order page asks them only for a designer without "Allow production"; everyone else reads every part, as before', () => {
    const page = read('../OrderRecord.tsx')
    expect(page).toContain('useOrderProduction(api, order.status === \'ready\' ? order.value.id : null, true, can.viewOwn && !can.viewWorkOrders ? OWN_ORDER_PARTS : null)')
    const designer = abilitiesOf(['orders.view.own', 'files.read'])
    expect(designer.viewOwn && !designer.viewWorkOrders).toBe(true)
    const allowed = abilitiesOf(['orders.view.own', 'workorders.view'])
    expect(allowed.viewOwn && !allowed.viewWorkOrders).toBe(false)
    const sales = abilitiesOf(['orders.view', 'orders.manage'])
    expect(sales.viewOwn).toBeFalsy()
  })
  it('a live re-read of a limited reader asks only its parts; nothing of them touched: no read', () => {
    const hook = read('./use-order-production.ts')
    expect(hook).toContain('const asked = only ? (partial ? parts.filter((part) => only.includes(part)) : [...only]) : partial ? parts : undefined')
    expect(hook).toContain('if (only && asked && asked.length === 0) return')
  })
  it('the designer reads no read-only notice (her scope is the order she is on)', () => {
    expect(read('../view/OrderRecordView.tsx')).toContain("!isFinal(order) && !model.can.viewOwn && <Banner tone=\"info\" title={t('record.readOnly')} />")
  })
})
