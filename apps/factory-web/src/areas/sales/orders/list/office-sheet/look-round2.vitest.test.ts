import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, catalogueFor, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { BulkBand } from '../../../../../lib/orders-sheet/view/BulkBand'
import { CONFIRMED_ROW, DRAFT_ROW, PRODUCTION_ROW, SENT_ROW, TEXT_ROW, readRow } from './fixtures'
import { confirmPlanOf, designerPlanOf, orderKeyOf, restrictPlanOf, sheetOrderOf } from './map'
import { WhereCell, type ListContext, type ListRow } from './OfficeListView'

/**
 * owr-s2-15 (look round 2, Batch A — office Sales › Orders: S2-4, C-O6; prototype sheet.js sheetBulk, sheet.js:162-171, office.js
 * officeOrders) — the bulk band counts what each act takes and holds the rest, ONE band in the Sheet and the List; the foot's "last
 * change"; the List's Where it is says the department now. Written, not run (the Owner's rule: the lead runs them at the end).
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'order-life', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'office' }, element)))

const SHIPPED_ROW = readRow({ id: 'order-9', number: 'SO-2026-0109', life: 'SHIPPED', restricted: true, may: { confirm: false, deleteDraft: false, editLines: null } })
const ROWS = [DRAFT_ROW, SENT_ROW, TEXT_ROW, CONFIRMED_ROW, PRODUCTION_ROW, SHIPPED_ROW]
const keyOf = (row: (typeof ROWS)[number]) => orderKeyOf(row)

describe('owr-s2-15 C-O6 — each bulk act counts the selected orders it takes (prototype sheet.js:149 `b(act, label, icon, count)`)', () => {
  it('the counts follow the plans the runs follow: Confirm the Sent orders that may go, the designer the confirmed ones, Restrict the free ones', () => {
    const all = ROWS.map(keyOf)
    expect(confirmPlanOf(ROWS, all).go.map(keyOf)).toEqual([keyOf(SENT_ROW)]) // a text order and a draft are not counted
    // owr-s2-26 (pin moved; look round 3, C-O6; prototype sheet.js:150): the designer takes an order before production only
    // owr-s2-fl2 (pin moved; full list row 7, the Owner's yes 2026-12-02): and the Draft and Sent REQUEST rows (the route takes requestIds)
    expect(designerPlanOf(ROWS, all).go.map(keyOf)).toEqual([keyOf(DRAFT_ROW), keyOf(SENT_ROW), keyOf(TEXT_ROW), keyOf(CONFIRMED_ROW)])
    // owr-s2-fl4 (pin moved; full list row 10, the Owner's yes 2026-12-02): and the Draft and Sent REQUEST rows (any stage, as the design)
    expect(restrictPlanOf(ROWS, all).go.map(keyOf)).toEqual([keyOf(DRAFT_ROW), keyOf(SENT_ROW), keyOf(TEXT_ROW), keyOf(CONFIRMED_ROW), keyOf(PRODUCTION_ROW)]) // restricted already: not counted
    // a shipped order ticked alone: nothing to confirm, nothing to give the designer (owr-s2-26), nothing to restrict
    expect(confirmPlanOf(ROWS, [keyOf(SHIPPED_ROW)]).go).toHaveLength(0)
    expect(designerPlanOf(ROWS, [keyOf(SHIPPED_ROW)]).go).toHaveLength(0)
    expect(restrictPlanOf(ROWS, [keyOf(SHIPPED_ROW)]).go).toHaveLength(0)
  })

  it('the hook gives Confirm, Give the graphics to the designer and Restrict on the floor their counts; Export counts nothing', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain("countOf: (keys: readonly string[]) => confirmPlanOf(rowsRef.current ?? [], keys).go.length")
    expect(hook).toContain("countOf: (keys: readonly string[]) => designerPlanOf(rowsRef.current ?? [], keys).go.length")
    expect(hook).toContain("countOf: (keys: readonly string[]) => restrictPlanOf(rowsRef.current ?? [], keys).go.length")
    expect(hook).toMatch(/\{ id: 'export', words: t\('office\.bulk\.export'\), icon: 'download', run: runExport \}/)
  })

  it('the band says "Restrict on the floor · 1" and holds an act that takes none (greyed, with why) — "1 selected" first, Clear last', () => {
    const noop = () => undefined
    const html = draw(
      createElement(BulkBand, {
        selected: ['ORDER:order-9'],
        bulk: [
          { id: 'confirm', words: t('office.bulk.confirm'), icon: 'check', primary: true, run: noop, countOf: () => 0 },
          { id: 'restrict', words: t('office.bulk.restrict'), icon: 'lock', run: noop, countOf: () => 1 },
          { id: 'export', words: t('office.bulk.export'), icon: 'download', run: noop },
        ],
        onClear: noop,
      }),
    )
    expect(html).toContain('1 selected')
    expect(html).toContain('Restrict on the floor · 1')
    expect(html).toContain(t('part.bulkNone'))
    expect(html.indexOf('1 selected')).toBeLessThan(html.indexOf('Restrict on the floor'))
    expect(html.indexOf('Export')).toBeLessThan(html.lastIndexOf(t('part.clear')))
    expect(draw(createElement(BulkBand, { selected: [], bulk: [], onClear: noop }))).toBe('')
  })

  it('ONE band in the Sheet and in the List (the shared BulkBand); the List keeps no band of its own', () => {
    const list = read('./OfficeListView.tsx')
    expect(list).toContain('const bulkBar = <BulkBand selected={selected} bulk={props.bulk} onClear={clear} />')
    expect(list).not.toContain('GridSelectionActions')
    expect(read('../../../../../lib/orders-sheet/view/OrdersSheet.tsx')).toContain('<BulkBand selected={selected} bulk={props.bulk}')
  })
})

describe('owr-s2-15 S2-4 — the foot, the List\'s Where it is, the Withdrawn chip', () => {
  it('the foot\'s "last change": the newest of the rows\' own changes (or a live one seen since), passed to the sheet', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain('const newest = useMemo(() => lastChangeOf([lastChange, ...(rows ?? []).map((row) => row.lastChange?.at)]), [lastChange, rows])')
    expect(hook).toContain('lastChange: newest,')
    expect(read('./OfficeSheetPage.tsx')).toContain('live={{ lastChange: model.lastChange, flashKeys: model.flashKeys }}')
  })

  it('the List\'s Where it is: the department its work is in now ("4 Stitching"), else the life word (prototype office.js lifeChip)', () => {
    const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
    const context: ListContext = { t, locale: 'en', department: (no) => depts.get(no) ?? null, onOpen: () => undefined }
    const row = readRow({ ...PRODUCTION_ROW, departments: [{ no: 2, state: 'DONE' }, { no: 4, state: 'NOW' }, { no: 5, state: 'TO_COME' }] })
    const item: ListRow = { key: orderKeyOf(row), order: sheetOrderOf(row, '/w/demo', t), row }
    const html = draw(createElement(WhereCell as never, { data: item, context } as never))
    expect(html).toContain('data-dept="4"')
    const confirmed: ListRow = { key: orderKeyOf(CONFIRMED_ROW), order: sheetOrderOf(CONFIRMED_ROW, '/w/demo', t), row: CONFIRMED_ROW }
    expect(draw(createElement(WhereCell as never, { data: confirmed, context } as never))).toContain('data-life="CONFIRMED"')
  })

  // kept, why: the prototype draws the Withdrawn chip whenever an order is withdrawn (sheet.js:165 `ordersFor(door).some(o => o.life ===
  // 'gone')`); its fresh state has none, the look copy has 12 — not a difference of the design.
  it('the Withdrawn chip stays as the design draws it: only while an order is withdrawn, after Prices ›', () => {
    const page = read('./OfficeSheetPage.tsx')
    expect(page).toContain('model.counts && model.counts.withdrawn > 0 ?')
    expect(page.indexOf("t('office.prices')")).toBeLessThan(page.indexOf("t('office.withdrawn')"))
  })
})
