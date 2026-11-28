import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { columnsFromStore, columnsOfPreferences, preferencesOfColumns } from './columns'
import { OFFICE_COLUMNS } from './map'

/**
 * owb-of-lm11 (LOOK MATCH, prototype sheet.js:165 "Customise — Here you pick the columns you want to see.") — the office sheet's
 * toolbar opens the DS's ONE Customise dialog (PreferencesModal through lib/i18n/ds-parts); the pick is the sheet's columns.
 */
describe('owb-of-lm11 — Customise on the office sheet', () => {
  it('the stored pick, or every column (bad or empty → every column)', () => {
    expect(columnsFromStore(null)).toEqual(OFFICE_COLUMNS)
    expect(columnsFromStore('not json')).toEqual(OFFICE_COLUMNS)
    expect(columnsFromStore('["customer","what","nope"]')).toEqual(['customer', 'what'])
    expect(columnsFromStore('[]')).toEqual(OFFICE_COLUMNS)
  })
  it('the dialog’s value lists the shown columns first; its answer keeps its order and the ticked ones only', () => {
    const value = preferencesOfColumns(['customer', 'what'])
    expect(value.visibleColumns).toEqual(['customer', 'what'])
    expect(value.columnOrder?.slice(0, 2)).toEqual(['customer', 'what'])
    expect(value.columnOrder).toHaveLength(OFFICE_COLUMNS.length)
    expect(columnsOfPreferences({ ...value, visibleColumns: ['what', 'pieces'], columnOrder: ['pieces', 'what', 'customer'] })).toEqual(['pieces', 'what'])
    expect(columnsOfPreferences({ ...value, visibleColumns: [] })).toEqual(OFFICE_COLUMNS)
  })
  it('the toolbar: New row · Customise · Export; the dialog is the DS one (no hand-rolled dialog)', () => {
    const page = readFileSync(new URL('./OfficeSheetPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("import { PreferencesModal } from '../../../../../lib/i18n/ds-parts'")
    expect(page.indexOf("t('office.newRow')")).toBeLessThan(page.indexOf("t('office.customise.open')"))
    expect(page.indexOf("t('office.customise.open')")).toBeLessThan(page.indexOf("t('office.bulk.export')"))
    expect(page).toContain('columns={columns}')
  })
})
