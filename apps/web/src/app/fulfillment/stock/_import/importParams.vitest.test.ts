import { describe, expect, it } from 'vitest'
import { IMPORT_TABS, importTabHref, parseImportTab, withImportTab } from './importParams'

describe('import page address', () => {
  it('reads every tab and falls back to Import', () => {
    for (const t of IMPORT_TABS) expect(parseImportTab(t)).toBe(t)
    expect(parseImportTab(null)).toBe('import')
    expect(parseImportTab('wizard')).toBe('import')
  })
  it('writes Import as no tab', () => {
    expect(importTabHref('import')).toBe('/fulfillment/stock/import')
    expect(importTabHref('history')).toBe('/fulfillment/stock/import?tab=history')
  })
  it('keeps other keys when the tab changes', () => {
    expect(withImportTab('job=abc', 'history')).toBe('job=abc&tab=history')
    expect(withImportTab('tab=history&job=abc', 'import')).toBe('job=abc')
  })
})
