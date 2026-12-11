/**
 * Outbound › Warehouse routing — server markup of the parts the page draws (Node, no DOM): a rule's tags, the warehouse
 * cell, and the Test routing answer (boards O32WarehouseRouting, O32cRoutingTest).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MatchesTags, ShipsFrom, TestResult } from './RoutingParts'
import { TEST_WORDS, matchChips, testView, type Warehouse } from './routingModel'

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

const MAIN: Warehouse = { id: 'wh_main', code: 'IT-MAIN', name: 'Riccione main warehouse', isDefault: true }
const NORD: Warehouse = { id: 'wh_nord', code: 'IT-NORD', name: 'North warehouse', isDefault: false }

describe('rule cells', () => {
  it('tags as drawn: the channel blue, the rest neutral', () => {
    const out = renderToStaticMarkup(createElement(MatchesTags, { chips: matchChips({ channel: 'AMAZON', marketplace: 'IT', shippingCountry: 'DE' }) }))
    expect(text(out)).toBe('Amazon Market IT → DE')
    expect(out).toContain('nds-tag info')
    expect(out.match(/nds-tag neutral/g)).toHaveLength(2)
  })

  it('a rule with no condition matches every order', () => {
    expect(text(renderToStaticMarkup(createElement(MatchesTags, { chips: matchChips({ channel: null, marketplace: null, shippingCountry: null }) })))).toBe('Every order')
  })

  it('ships from: the code over the warehouse name', () => {
    const out = renderToStaticMarkup(createElement(ShipsFrom, { code: 'IT-MAIN', name: 'Riccione main warehouse' }))
    expect(text(out)).toBe('IT-MAIN Riccione main warehouse')
    expect(out).toContain('nds-cell-sub')
  })
})

describe('Test routing answer', () => {
  it('a rule match: success, Rule match tag and the rule; no score table', () => {
    const view = testView({ warehouseId: MAIN.id, ruleId: 'rr_1', ruleName: 'Italy orders → IT-MAIN', source: 'RULE_MATCH' }, [MAIN, NORD])
    const out = renderToStaticMarkup(createElement(TestResult, { view }))
    expect(out).toContain('nds-banner')
    expect(text(out)).toBe('Ships from Riccione main warehouse (IT-MAIN) Rule match Italy orders → IT-MAIN')
    expect(out).not.toContain('<table')
  })

  it('scored: the scores per warehouse in a table, and why the best total wins', () => {
    const view = testView({
      warehouseId: MAIN.id, ruleId: null, ruleName: null, source: 'SCORED',
      scoreSummary: { [MAIN.id]: { proximityScore: 0, stockScore: 1, total: 1 }, [NORD.id]: { proximityScore: 0, stockScore: 0, total: 0 } },
    }, [MAIN, NORD])
    const out = renderToStaticMarkup(createElement(TestResult, { view }))
    expect(out).toContain('aria-label="Scores per warehouse"')
    const t = text(out)
    expect(t).toContain('Scored No rule matched')
    expect(t).toContain('Warehouse Same country Default warehouse Total')
    expect(t).toContain('IT-MAIN · Riccione main warehouse Ships from here 0 1 1')
    expect(t).toContain('IT-NORD · North warehouse 0 0 0')
    expect(t).toContain(TEST_WORDS.scoreNote)
  })

  it('no warehouse: a danger banner', () => {
    const out = renderToStaticMarkup(createElement(TestResult, { view: testView({ warehouseId: null, ruleId: null, ruleName: null, source: 'NONE' }, []) }))
    expect(out).toContain('danger')
    expect(text(out)).toContain('No warehouse can ship it No warehouse')
  })
})
