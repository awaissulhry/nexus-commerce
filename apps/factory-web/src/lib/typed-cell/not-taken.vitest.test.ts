import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { notTaken } from './not-taken'

const text = (path: string) => readFileSync(new URL(`../../areas/${path}`, import.meta.url), 'utf8')

describe('a value that the server did not take', () => {
  it('changes the key of its field, so the stored value stands there again; saving and saved do not', () => {
    for (const mark of ['failed', { state: 'refused' }, { state: 'unknown' }]) expect(notTaken(mark)).toMatch(/^\|/)
    for (const mark of [null, undefined, '', 'saving', 'saved', { state: 'saving' }, { state: 'saved' }]) expect(notTaken(mark)).toBe('')
  })
  it('each field of a list that keeps a value of its own has it in its key', () => {
    for (const [path, count] of Object.entries({ 'quality/defects/view/DispositionsTable.tsx': 1, 'quality/defects/view/VocabularyTabs.tsx': 1 })) expect(text(path).match(/key=\{[^\n]*notTaken\(/g), path).toHaveLength(count)
  })
  it('the others are the typed field: what was refused stays with its mark, and going through it asks nobody again (field.vitest.test.ts)', () => {
    const lists = {
      'quality/ncr/record/view/ContainmentTab.tsx': 2,
      'quality/ncr/record/view/DispositionTab.tsx': 2,
      'quality/inspections/view/InspectionsView.tsx': 1,
      'quality/holds/view/HoldsView.tsx': 1,
      'quality/capa/record/view/ActionsTab.tsx': 2,
      'plant/jobs/view/JobsView.tsx': 1,
      'plant/risk/view/MeasureParts.tsx': 1,
      'plant/machines/dies/view/DiesView.tsx': 1,
      'sales/pricelists/minimums/view/MinimumColumns.tsx': 1,
      'sales/pricelists/record/view/BreaksTab.tsx': 1,
      'sales/pricelists/record/view/PricesTab.tsx': 1,
      'sales/quotes/record/price-depth/view/PricingByLine.tsx': 1,
      'purchasing/suppliers/sources/view/ApprovedSourcesView.tsx': 1,
    }
    // How it hears that something was not taken, the type of the field asks (use-typed-field.tsx, `Writes`).
    for (const [path, count] of Object.entries(lists)) expect(text(path).match(/<Typed(?:Input|Textarea)\b/g)?.length ?? 0, path).toBeGreaterThanOrEqual(count)
  })
  it('a field that may not be empty is never sent empty', () => {
    expect(text('quality/ncr/record/view/DispositionTab.tsx')).toContain('if (!next) return false')
    expect(text('sales/quotes/record/price-depth/view/PricingByLine.tsx')).toContain("if (text.trim() === '') return false")
  })
})
