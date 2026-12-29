import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { costMoney } from './pricelists/model'
import { minimumOf } from './quotes/record/lines-depth/model'
import { countAxis } from './reports/model'
import { sums } from '../../lib/testing/sums'

/**
 * gh-s1-visual (glitch hunt 12-07, visual review rows V03-P21 … V03-P31, lane S1's own): what each fix promises. The shared parts
 * (VS1–VS18) are BASE's and not pinned here.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('V03-P26 price list: standard cost as money, the facts as one grid', () => {
  it('a standard cost has two decimals, never the three or four of a unit price', () => {
    expect(costMoney('290.439', 'EUR', 'en')).toBe(sums('€ 290.44'))
    expect(costMoney('290.4', 'EUR', 'en')).toBe(sums('€ 290.40'))
    expect(costMoney(null, 'EUR', 'en')).toBe('—')
    expect(costMoney('', 'EUR', 'en')).toBe('—')
    expect(costMoney('x', 'EUR', 'en')).toBe('—')
  })

  it('the Prices tab draws the cost with costMoney and the facts in ONE three-column grid under the version picker', () => {
    const tab = read('./pricelists/record/view/PricesTab.tsx')
    expect(tab).toContain('valueGetter: (params) => costMoney(params.data?.standardCost, list.currency, locale)')
    expect(tab.match(/<KeyValue\b/g)).toHaveLength(1)
    expect(tab).toContain('columns={3}')
    expect(tab.indexOf("<Field label={t('prices.version')}>")).toBeLessThan(tab.indexOf('<KeyValue'))
  })
})

describe('V03-P28 quote warnings: two minimums read as two', () => {
  it("a minimum's own figures: what the line asks and the rule's minimum, per order, colourway or line", () => {
    expect(minimumOf({ code: 'BELOW_MINIMUM', details: { per: 'COLOURWAY', minQuantity: 10, quantity: 4 } })).toEqual({ per: 'COLOURWAY', min: 10, quantity: 4 })
    expect(minimumOf({ code: 'BELOW_MINIMUM', details: { per: 'ORDER', minQuantity: 25, quantity: 4 } })).toEqual({ per: 'ORDER', min: 25, quantity: 4 })
    expect(minimumOf({ code: 'BELOW_MINIMUM', details: { per: 'SOMETHING', minQuantity: 25, quantity: 4 } })).toBeNull()
    expect(minimumOf({ code: 'BELOW_MINIMUM', details: null })).toBeNull()
    expect(minimumOf({ code: 'PRIVATE_LABEL', details: { per: 'ORDER', minQuantity: 25, quantity: 4 } })).toBeNull()
  })

  it('the warning row says them, in both languages', () => {
    expect(read('./quotes/record/lines-depth/view/WarningsSection.tsx')).toContain('t(`warn.minimum.${found.per}`, { quantity: found.quantity, min: found.min })')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(read(`../../../messages/${locale}/sales-quotes-depth.json`)) as { warn: { minimum: Record<string, string> } }
      for (const per of ['ORDER', 'COLOURWAY', 'LINE']) expect(words.warn.minimum[per], `${locale} ${per}`).toMatch(/\{quantity\}.*\{min\}/)
    }
  })
})

describe('V03-P30 reports: a count axis in whole steps', () => {
  it('never a fraction of an order; at most five steps; 0 → 1 when all are 0', () => {
    expect(countAxis([0])).toEqual({ domain: [0, 1], ticks: [0, 1] })
    expect(countAxis([])).toEqual({ domain: [0, 1], ticks: [0, 1] })
    expect(countAxis([1, 0])).toEqual({ domain: [0, 1], ticks: [0, 1] })
    expect(countAxis([3])).toEqual({ domain: [0, 3], ticks: [0, 1, 2, 3] })
    expect(countAxis([6])).toEqual({ domain: [0, 6], ticks: [0, 2, 4, 6] })
    expect(countAxis([11, 2])).toEqual({ domain: [0, 15], ticks: [0, 5, 10, 15] })
    expect(countAxis([1234])).toEqual({ domain: [0, 1500], ticks: [0, 500, 1000, 1500] })
    for (const high of [1, 2, 3, 7, 9, 13, 48, 99, 101, 777]) {
      const { domain, ticks } = countAxis([high])
      expect(ticks.every(Number.isInteger), `${high}`).toBe(true)
      expect(domain[1]).toBeGreaterThanOrEqual(high)
      expect(ticks.length - 1).toBeLessThanOrEqual(5)
    }
  })

  it("the orders and pieces axes use it; a money axis keeps the chart's own", () => {
    const intake = read('./reports/view/IntakePanel.tsx')
    expect(intake).toContain("...(measure === 'pieces' ? countAxis(rows.map((row) => Number(row.total) || 0)) : {})")
    expect(intake).toContain('...countAxis(answer.buckets.map((bucket) => bucket.figures.orders))')
    const backlog = read('./reports/view/BacklogPanel.tsx')
    expect(backlog).toContain('...countAxis(answer.weeks.map((week) => week.figures.pieces))')
    expect(backlog).toContain('...countAxis(answer.weeks.map((week) => week.figures.orders))')
  })
})

describe('V03-P31 reports print: the counts all sit right', () => {
  it('every print table aligns its columns after the first to the right', () => {
    const print = read('./reports/print/view/ReportsPrintView.tsx')
    const tables = print.match(/<SummaryTable\n/g) ?? []
    expect(tables.length).toBeGreaterThan(0)
    expect(print.match(/align=\{FIGURES_RIGHT\}/g)).toHaveLength(tables.length)
    expect(print).toContain("Array.from({ length: 64 }, (_, index) => (index === 0 ? undefined : 'right'))")
  })
})

describe('V03-P21 / V03-P22 order lists', () => {
  it("a made-to-measure order's PO and mark share ONE line under the number; the made-to-measure page draws no mark there", () => {
    const view = read('./orders/list/view/OrdersListView.tsx')
    expect(view).toContain('{data.madeToMeasure && !latest.current.model.kind ? (')
    expect(view).toContain('<span className="fw-sheet-sub fw-sheet-mtmline">')
    const css = read('./orders/list/sheet/sheet.css')
    expect(css).toMatch(/\.fw-sheet-sub\.fw-sheet-mtmline \{[^}]*display: flex;/)
    expect(css).toMatch(/\.fw-sheet-mtmline-po \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/)
  })

  it("the sheet's Promised cell: the day, under it a SHORT late pill (its full words in the title); the tabs scroll in the shared strip", () => {
    const cells = read('../../lib/orders-sheet/view/SheetCells.tsx')
    const promised = cells.slice(cells.indexOf("case 'promised':"), cells.indexOf("case 'where':"))
    expect(promised).toContain('<span className="fw-osh-promised">')
    expect(promised).toContain('<Pill tone="danger" title={t(lateKeyOf(\'part\', late), { count: late.days })}>')
    expect(promised).toContain('<span aria-hidden="true">{t(late.why === \'DAY_OVER\' ? \'part.lateShort\' : \'part.floorShort\', { count: late.days })}</span>')
    expect(promised).toContain('<span className="nds-vh">{t(lateKeyOf(\'part\', late), { count: late.days })}</span>')
    expect(read('../../lib/orders-sheet/orders-sheet.css')).toMatch(/\.fw-osh-promised \{[^}]*flex-direction: column;/)
    for (const [locale, short] of [['en', '+{count} d'], ['it', '+{count} g']] as const) {
      const words = JSON.parse(read(`../../../messages/${locale}/orders-sheet.json`)) as { part: { lateShort: string } }
      expect(words.part.lateShort, locale).toBe(short)
    }
    expect(cells).toContain('title={order.customer.name')
    expect(read('../../lib/orders-sheet/view/OrdersSheet.tsx')).toContain('overflow="scroll"')
  })
})
