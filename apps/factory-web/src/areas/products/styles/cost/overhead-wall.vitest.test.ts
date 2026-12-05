import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen as settingsScreen } from '../../settings/fixtures'
import { demoBom, demoCost, demoRouting, demoStyle, recordModel, REV, REVISIONS, withoutCost } from '../demo/fixtures'
import { costingSettings, type CostingSettings } from './rates/api'
import { draftOf, keeperBlindOf, keeperHeldOf, keeperWrites, overheadHiddenOf, writesOf } from './rates/model'
import { CostTab } from './view/CostTab'

/**
 * owr-b-81 (the lead, 12-05; a money-wall tightening): the overhead percent is cost information — the server leaves it out for a reader
 * without the cost grain. Every web reader takes it ABSENT honestly: never "0 %", never "no overhead", never "NaN"; the rates window
 * writes no overhead over blind, and the switch "One person may keep a cost" (which sends the company's own overhead back) holds with
 * why. Every id and figure is made up.
 */

const HERE = dirname(fileURLToPath(import.meta.url))

/** The costing settings as a reader without the cost grain receives them: no percent on either row. */
const HIDDEN: CostingSettings = costingSettings.parse({
  settings: { tenant: { id: 'set-t', companyId: null, version: 2 }, company: { id: 'set-c', companyId: 'company-1', oneKeeperAllowed: false, version: 4 }, inForce: 'set-c' },
})
/** The company's row follows the whole factory's overhead (it sends 0 back, never its percent). */
const FOLLOWS: CostingSettings = costingSettings.parse({
  settings: { tenant: { id: 'set-t', companyId: null, version: 2 }, company: { id: 'set-c', companyId: 'company-1', overheadFromTenant: true, oneKeeperAllowed: false, version: 5 }, inForce: 'set-t' },
})
const SEEN: CostingSettings = costingSettings.parse({
  settings: { tenant: { id: 'set-t', companyId: null, overheadPct: '10', version: 2 }, company: { id: 'set-c', companyId: 'company-1', overheadPct: '12.0000', oneKeeperAllowed: false, version: 4 }, inForce: 'set-c' },
})

describe('owr-b-81: the rates window and the switch without the overhead percent', () => {
  it('the window opens with no overhead (never "NaN" or 0) and writes none over blind', () => {
    expect(overheadHiddenOf(HIDDEN)).toBe(true)
    expect(overheadHiddenOf(SEEN)).toBe(false)
    expect(draftOf(HIDDEN).overhead).toBe('')
    expect(draftOf(SEEN).overhead).toBe('12')
    expect(writesOf([], { cpm: {}, eff: '', overhead: '15', oneKeeper: false, reason: '' }, HIDDEN, 'company-1', '2026-12-05')).toEqual([])
  })

  it('the switch holds with why when the company\'s own percent is not in the reader\'s role; a row that follows the factory still saves (0)', () => {
    expect(keeperBlindOf(HIDDEN)).toBe(true)
    expect(keeperWrites(HIDDEN, 'company-1', true, 'The owner keeps the costs alone')).toEqual([])
    expect(keeperHeldOf(HIDDEN, true, 'The owner keeps the costs alone', false)).toBe('costing.keeper.held.hidden')
    expect(keeperHeldOf(HIDDEN, false, '', false)).toBe('costing.keeper.held.same')
    expect(keeperBlindOf(FOLLOWS)).toBe(false)
    expect(keeperHeldOf(FOLLOWS, true, 'why', false)).toBeNull()
    expect(keeperWrites(FOLLOWS, 'company-1', true, 'why')).toEqual([{ kind: 'settings', body: { companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, version: 5, oneKeeperAllowed: true, reason: 'why' } }])
    // The catalogue's keys are flat paths.
    for (const locale of LOCALES) expect((CATALOGUE[locale]['products-settings'] ?? {})['costing.keeper.held.hidden'], locale).toBeTruthy()
  })

  it('the window shows no overhead field or line while the percent is hidden (the WindowShell draws only in a browser: read through its source)', () => {
    expect(readFileSync(join(HERE, 'rates/view/RatesWindow.tsx'), 'utf8')).toContain('{model.overheadHidden ? null : model.change ? (')
    expect(readFileSync(join(HERE, 'rates/RatesDoor.tsx'), 'utf8')).toContain('overheadHidden: settings ? overheadHiddenOf(settings) : false,')
  })
})

describe('owr-b-81: Products › Settings › Costing defaults', () => {
  const html = (id: string, locale: 'en' | 'it' = 'en') => {
    const View = settingsScreen.view as ComponentType<{ model: unknown }>
    return textOf(render(createElement(View, { model: settingsScreen.cases.find((item) => item.id === id)!.model }), locale))
  }
  it('the cost grain reads the overhead percent; Sales reads "Not in your role", never a percent', () => {
    expect(html('company')).toContain('12 % on material and labour')
    expect(html('sales')).not.toContain('% on material and labour')
    expect(html('sales')).toMatch(/Overhead Not in your role/)
    expect(html('sales')).toContain('The cost per minute and the overhead are shown only to roles that see costs.')
    expect(html('sales', 'it')).not.toContain('% su materiale e manodopera')
    expect(html('sales', 'it')).toContain('Il costo al minuto e le spese generali si mostrano solo ai ruoli che vedono i costi.')
  })
})

describe('owr-b-81: the Cost tab\'s sheet without the overhead percent', () => {
  const released = demoCost({ revision: REVISIONS[1] })
  const view = { tab: 'cost' as const, style: { status: 'ready' as const, value: demoStyle() }, revisionId: REV.r2, bom: { status: 'ready' as const, value: demoBom({ revision: REVISIONS[1] }) }, routing: { status: 'ready' as const, value: demoRouting({ revision: REVISIONS[1] }) } }
  const sheetHtml = (grain: boolean) => {
    // The sheet in depth alone (the tab's page waits for costing.view AND the cost grain): the product office with the grain, sales without.
    const base = grain ? recordModel('product', { ...view, cost: { status: 'ready', value: released } }) : recordModel('sales', { ...view, cost: { status: 'ready', value: withoutCost(released) } })
    const model = { ...base, can: { ...base.can, costView: false } }
    return textOf(render(createElement(CostTab, { style: demoStyle(), model }), 'en'))
  }

  it('the cost grain reads "Overhead · 12 %" and the percent on the rates card', () => {
    const text = sheetHtml(true)
    expect(text).toContain('Overhead · 12 %')
    expect(text).toContain('12 % on materials and labour')
  })

  it('without it: "Overhead" alone, "Not in your role" on the rates card — never a percent, never "0 %"', () => {
    const stripped = withoutCost(released)
    expect(stripped.inputs.overhead).not.toHaveProperty('overheadPct')
    expect(stripped.cells.every((cell) => cell.overhead === null || !('overheadPct' in cell.overhead))).toBe(true)
    const text = sheetHtml(false)
    // (the cost-by-size row "Overhead · · ·" keeps its dots for the hidden amounts; no percent follows "Overhead ·")
    expect(text).not.toMatch(/Overhead · \d/)
    expect(text).not.toContain('% on materials and labour')
    expect(text).toMatch(/Overhead Not in your role/)
  })
})
