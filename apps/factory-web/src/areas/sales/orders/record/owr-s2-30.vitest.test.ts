import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { printAgainShownOf, PRINT_AGAIN_STATUSES } from './print/model'

/**
 * owr-s2-30 — look rounds 4 + 5 on the office ORDER page and the orders SHEET (LF2/look/S2.md "Real-side round 5", its "Next PR — S2's"
 * items 1, 2, 3, 12, 13, 14, 16, and round 4's M-118). Written by the builder; run through heavy.sh before READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: M-118 "Print again" (the look copy: GET …/print-sheet 404 "Nothing was printed yet" on SEED-SO-W39-02) ---------------
describe('owr-s2-30 step 1: Print again only after the first print; a never-printed order says so in the design\'s words', () => {
  it('the door: who prints, an order in production or later, and only with work orders (the first print makes them)', () => {
    expect([...PRINT_AGAIN_STATUSES]).toEqual(['IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', workOrders: 2 }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'READY', workOrders: 1 }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'PARTLY_SHIPPED', workOrders: 1 }, true)).toBe(true)
    // The look copy's SEED-SO-W39-02: in production, no work order, no first print → no door (it opened "The basket cards could not be read").
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', workOrders: 0 }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'CONFIRMED', workOrders: 1 }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'SHIPPED', workOrders: 1 }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', workOrders: 2 }, false)).toBe(false)
    expect(read('./view/production/WorkOrdersSection.tsx')).toContain('printAgainShownOf({ status: order.status, workOrders: order.chain.workOrders.length }')
  })

  it('the window: the preview\'s printedAt null → the state notPrinted (no cards error, no act); its words in en and it', () => {
    const container = read('./print/PrintAgainWindow.tsx')
    expect(container).toContain('if (preview.printedAt === null) setNotPrinted(true)')
    expect(container).toContain("notPrinted ? 'notPrinted'")
    expect(container).toContain('cardsMissing: cardsMissing && !notPrinted')
    const view = read('./print/view/PrintAgainView.tsx')
    expect(view).toContain("model.state === 'notPrinted' ? <Banner tone=\"info\">{t('again.notPrinted')}</Banner>")
    // The act is drawn only when ready: a never-printed order's window has Close alone.
    expect(view).toContain("model.state === 'ready'\n      ? {")
    expect(CATALOGUE.en['print-start']?.['again.notPrinted']).toBe('You print again after the work started. Before that, print and start the work.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['print-start']?.['again.notPrinted'], locale).toBeTruthy()
  })
})

// ---- step 2: S2-4 / F department marks in the tone's SOLID step (prototype v2.css:136 `.deptbar i.done, i.now {var(--t-solid)}`) --------
describe('owr-s2-30 step 2: the sheet\'s, the List\'s and the cards\' department marks — done / now in the solid step, light and dark', () => {
  const css = read('../../../../lib/orders-sheet/orders-sheet.css')
  it('done and now draw --fw-dept-solid (the department chip dot\'s fill), never the tone\'s text step; to come stays the sunken surface', () => {
    expect(css).toMatch(/\.fw-osh-dots > i\[data-state='done'\],\n\.fw-osh-dots > i\[data-state='now'\] \{\n {2}background: var\(--fw-dept-solid, var\(--fw-dept-fg\)\);\n\}/)
    expect(css).toMatch(/\.fw-osh-dots > i \{[^}]*background: var\(--nds-surface-sunken\);/)
    expect(css).toMatch(/\.fw-osh-dots > i\[data-state='now'\] \{\n {2}box-shadow: 0 0 0 2px var\(--fw-dept-bg\);/)
  })
  it('the ONE part (DeptDots: Sheet, List, phone cards, both doors) loads the solid table, whose dark block keeps the solid', () => {
    expect(read('../../../../lib/orders-sheet/view/DeptDots.tsx')).toContain("import '../../dept-solid/dept-solid.css'")
    for (const file of ['../../../../lib/orders-sheet/view/SheetCells.tsx', '../../../../lib/orders-sheet/view/SheetCards.tsx', '../list/office-sheet/OfficeListView.tsx']) expect(read(file), file).toContain('<DeptDots ')
  })
})
