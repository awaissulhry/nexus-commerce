import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { CabinetTabView, NO_CABINET } from './chemicals/cabinet/view/CabinetTabView'
import { NO_SHEET, SdsTabView } from './chemicals/sds/view/SdsTabView'
import { JudgementCopyView, NO_COPY } from './health/copy/view/JudgementCopyView'
import { designScreen as visitPrintScreen } from './health/print/fixtures'
import { VisitListPrintView } from './health/print/view/VisitListPrintView'

/**
 * owr-gh-s2-nl-plant (glitch hunt 2026-12-07, lane OWR-S2, the visual-review rows with no lane: Plant). What the shots showed:
 *   V06-P06/P07 the bare cabinet / SDS address (no ?site=&code=, no ?chemical=&sheet=) — "The server did not answer as expected",
 *               and the SDS page "Reading the sheet…" over its error (a read and a failure at once).
 *   V06-P09 the bare judgement-copy address — "It is no longer there, or not in your reach".
 *   V06-P05 the SDS library — "SDS ver…", a lone ⋮ over the Replace column, the PDF name cut mid-letter.
 *   V06-P08 the due list — "Overdue by 3 da…", "Who loo…".   V06-P10 the doctor's visit list — "SEED- / A1-1", the risks ragged.
 *   V06-P13 the incidents print — "CUT- / 01" beside a wide "Actions open".   V07-P03/P04 the QR tags and the status wall — codes
 *   broken mid-code in ~140–250 px tiles.   V07-P09 the check register — two days with no From / To.   V07-P10 the language
 *   switch — "Italiano" on the report, "Italian" on the PPE receipt.   V07-P13 the improvement plan — a measure clipped mid-letter,
 *   "Columns" floating in the middle.   V07-P18 plant settings — "Locks the mac…", "Asks for wo…", the escalation's second step cut.
 * No DOM here (environment node): widths, classes and guards are pinned in the source; the "nothing chosen" states are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` between two markers. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const block = text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-zA-Z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const LANGS = ['en', 'it'] as const

describe('owr-gh-s2-nl-plant — an address that names nothing says so (no read, no server failure)', () => {
  it('the bare cabinet sheet: "No cabinet was chosen." in an info banner; the server is not asked', () => {
    expect(source('./chemicals/cabinet/CabinetTab.tsx')).toContain("const chosen = siteId !== '' && code !== ''")
    expect(source('./chemicals/cabinet/CabinetTab.tsx')).toContain('if (!can.view || !chosen) return')
    expect(source('./chemicals/cabinet/CabinetTab.tsx')).toContain('cabinet: chosen ? cabinet : { value: null, problem: NO_CABINET }')
    for (const lang of LANGS) {
      const page = textOf(render(createElement(CabinetTabView, { model: { canView: true, person: 'Anna Esempio', at: '2026-12-07T09:00:00Z', origin: '', cabinet: { value: null, problem: NO_CABINET } } }), lang))
      expect(page, lang).toContain(at(words(lang, 'plant-chemicals'), 'cabinetTab.none'))
      expect(page, lang).not.toContain(at(words(lang, 'plant-chemicals'), 'cabinetTab.failed'))
      expect(page, lang).not.toContain(at(words(lang, 'plant-chemicals'), 'common.reading'))
      // A real failure keeps its red banner and words.
      const failed = textOf(render(createElement(CabinetTabView, { model: { canView: true, person: 'Anna Esempio', at: '2026-12-07T09:00:00Z', origin: '', cabinet: { value: null, problem: 'problem.read' } } }), lang))
      expect(failed, lang).toContain(at(words(lang, 'plant-chemicals'), 'cabinetTab.failed'))
      expect(failed, lang).toContain(at(words(lang, 'plant-chemicals'), 'problem.read'))
    }
    expect(at(words('en', 'plant-chemicals'), 'cabinetTab.none')).toBe('No cabinet was chosen.')
    expect(at(words('it', 'plant-chemicals'), 'cabinetTab.none')).toBe('Nessun armadio scelto.')
  })

  it('the bare SDS tab: "No sheet was chosen." under the page\'s name, never "Reading the sheet…"', () => {
    expect(source('./chemicals/sds/SdsTab.tsx')).toContain("const chosen = chemicalId !== '' && sheetId !== ''")
    expect(source('./chemicals/sds/SdsTab.tsx')).toContain('if (!can.view || !chosen) return')
    for (const lang of LANGS) {
      const said = (key: string) => at(words(lang, 'plant-chemicals'), key)
      const bare = textOf(render(createElement(SdsTabView, { model: { canView: true, chemical: null, sheet: null, pdf: null, problem: NO_SHEET } }), lang))
      expect(bare, lang).toContain(said('add.sheetTitle'))
      expect(bare, lang).toContain(said('sdsTab.none'))
      expect(bare, lang).not.toContain(said('sdsTab.reading'))
      expect(bare, lang).not.toContain(said('sdsTab.failed'))
      // A failed read: the failure under the page's name, no "Reading the sheet…" (V06-P07, P2).
      const failed = textOf(render(createElement(SdsTabView, { model: { canView: true, chemical: null, sheet: null, pdf: null, problem: 'problem.read' } }), lang))
      expect(failed, lang).toContain(said('sdsTab.failed'))
      expect(failed, lang).toContain(said('add.sheetTitle'))
      expect(failed, lang).not.toContain(said('sdsTab.reading'))
      // While it reads it still says so.
      expect(textOf(render(createElement(SdsTabView, { model: { canView: true, chemical: null, sheet: null, pdf: null, problem: null } }), lang)), lang).toContain(said('sdsTab.reading'))
    }
    expect(at(words('en', 'plant-chemicals'), 'sdsTab.none')).toBe('No sheet was chosen.')
    expect(at(words('it', 'plant-chemicals'), 'sdsTab.none')).toBe('Nessuna scheda scelta.')
  })

  it('the bare judgement copy: "No copy was chosen.", not "no longer there"; a malformed id stays not found', () => {
    const tab = source('./health/copy/JudgementCopy.tsx')
    expect(tab).toContain("const chosen = judgementId !== '' && fileId !== ''")
    expect(tab).toContain('if (!can.view || !chosen) return')
    expect(tab).toContain("setModel({ canView: true, kind: null, bytes: null, problem: 'problem.notFound', at: null })")
    for (const lang of LANGS) {
      const page = textOf(render(createElement(JudgementCopyView, { model: { canView: true, kind: null, bytes: null, problem: NO_COPY, at: null } }), lang))
      expect(page, lang).toContain(at(words(lang, 'plant-health'), 'copyTab.none'))
      expect(page, lang).not.toContain(at(words(lang, 'plant-health'), 'copyTab.failed'))
    }
    expect(at(words('en', 'plant-health'), 'copyTab.none')).toBe('No copy was chosen.')
    expect(at(words('it', 'plant-health'), 'copyTab.none')).toBe('Nessuna copia scelta.')
  })
})

describe('owr-gh-s2-nl-plant — tables: a column holds its value, the table still fits its card at 1440', () => {
  it('SDS library: "SDS version" whole, the Replace column its buttons\' width with no lone ⋮, the PDF name ends in "…"', () => {
    const view = source('./chemicals/view/LibrarySection.tsx')
    const widths = minWidths(view, "{ colId: 'chemical'", 'actionsColumn<LibraryRow>(')
    expect(widths.version).toBe(140)
    // N12 (Owner 2026-12-17): Replace is the design system's actionsColumn — pinned right, as wide as its own button, a blank
    // header and no ⋯ (it has no items): no width written by hand.
    expect(widths.replace).toBeUndefined()
    expect(view).toMatch(/actionsColumn<LibraryRow>\(\{\n {8}primary: \{\n {10}id: 'replace',/)
    expect(view).not.toContain('items:')
    expect(view).toMatch(/colId: 'superseded',\n {8}headerName: t\('library\.col\.superseded'\),\n {8}minWidth: 190,/)
    // With Superseded (190), the site column (All sites, 120) and the 180 px the Replace button held, the least widths stay within
    // the 1,312 px card (no box column).
    expect(Object.values(widths).reduce((sum, width) => sum + width, 0) + 190 + 120 + 180).toBeLessThanOrEqual(1312 - 2)
    expect(view).toContain('<span className="fw-ch-ellipsis">')
    expect(source('./chemicals/chemicals.css')).toMatch(/\.fw-ch-ellipsis \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;/)
  })

  it('health due list: Due holds "Overdue by 12 days", "Who looked" has no menu to cut it; the sum is unchanged', () => {
    const view = source('./health/view/DueSection.tsx')
    const widths = minWidths(view, "{ colId: 'person'", "colId: 'status'")
    expect(widths).toMatchObject({ person: 185, role: 150, type: 170, due: 200 })
    expect(view).toContain("{ colId: 'status', headerName: t('col.status'), minWidth: 110,")
    // 185 + 150 + 170 + 200 + 170 (booked) + 110 = 985: the same 985 as before (190 + 160 + 170 + 175 + 170 + 120).
    expect(widths.person! + widths.role! + widths.type! + widths.due! + 170 + 110).toBe(985)
    expect(view).toMatch(/maxWidth: 110,\n {8}sortable: false,\n[^\n]*\n {8}suppressHeaderMenuButton: true,/)
  })

  it('plant settings: the symptoms\' switch headers whole, the table still fits; the escalation\'s two steps on two lines', () => {
    const view = source('./settings/view/PlantSettingsView.tsx')
    expect(view).toContain("switchColumn('unsafe', t('col.unsafe'), 180),")
    expect(view).toContain("switchColumn('needsDetail', t('col.needsDetail'), 150),")
    expect(view).toContain("switchColumn('active', t('col.active'), 130),")
    expect(minWidths(view, "{ colId: 'code', headerName: t('col.code')", "colId: 'icon'")).toMatchObject({ code: 140 })
    expect(view).toMatch(/colId: 'icon',\n {8}headerName: t\('col\.icon'\),\n {8}minWidth: 130,/)
    // code 140 + icon 130 + Italian 140 + English 140 + For 110 + the switches 180 + 150 + 130 + Used 100, inside the card's 1,231 px.
    expect(140 + 130 + 140 + 140 + 110 + 180 + 150 + 130 + 100).toBeLessThanOrEqual(1231)
    expect(view).toContain("{ colId: 'for', headerName: t('col.for'), minWidth: 110,")
    const routing = source('./settings/view/RoutingCard.tsx')
    expect(routing).toContain('<span className="fw-pls-twoline">\n            <span className="fw-pls-words">{first}</span>\n            {again && <span className="fw-pls-words">{again}</span>}')
    expect(routing).not.toContain('`${first} · ${again}`')
  })

  it('improvement plan: a measure ends in "…"; the view filter sits beside the count, Columns right after it', () => {
    expect(source('./risk/view/MeasureParts.tsx')).toContain('<Link href={open.current.hrefOf(data)} className="fw-rk-strong fw-rk-ellipsis">')
    const sections = source('./risk/view/Sections.tsx')
    expect(sections).toMatch(/count=\{rows \? t\('measures\.count', \{ count: rows\.length \}\) : '—'\}\n[^\n]*\n {8}tools=\{\n {10}<Select size="sm" value=\{address\.view\}/)
  })
})

describe('owr-gh-s2-nl-plant — print sheets and tiles', () => {
  it('the visit list for the doctor: the code on its own line, every column from the left, the risks the room left', () => {
    const view = source('./health/print/view/VisitListPrintView.tsx')
    expect(view).toContain("widths={['18%', ...(model.allSites ? ['11%'] : []), '11%', '14%', '9%', '14%', undefined]}")
    expect(view).toContain("align={columns.map(() => 'left' as const)}")
    const list = visitPrintScreen.cases.find((entry) => entry.id === 'list')!.model.model
    for (const lang of LANGS) {
      const html = render(createElement(VisitListPrintView, { model: list }), lang)
      const first = list.list.rows![0]!
      expect(html, lang).toContain(`${first.employee.name}<span class="nds-summary-sub">${first.employee.employeeCode}</span>`)
      expect(html, lang).not.toContain(`${first.employee.name} · ${first.employee.employeeCode}`)
      expect(html.match(/data-align="right"/g), lang).toBeNull()
      expect(html.match(/<col style="width:18%"\/>/g)?.length, lang).toBe(1)
    }
  })

  it('the incidents print: the area gets 17 %, the one-digit "Actions open" 8 %', () => {
    expect(source('./incidents/print/view/IncidentsPrintView.tsx')).toContain("widths={[undefined, undefined, undefined, ...(model.allSites ? [undefined] : []), '17%', undefined, undefined, undefined, undefined, '8%']}")
  })

  it('QR tags and the status wall: a tag and a tile hold their codes on one line, also on paper: two tags beside each other, the number once', () => {
    const plant = source('./_shared/plant.css')
    expect(plant).toMatch(/\.fw-pl-tags \{\n {2}display: grid;\n {2}grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 340px\), 1fr\)\);/)
    expect(plant).toMatch(/@media print \{[\s\S]*?\.fw-pl-tags \{\n {4}grid-template-columns: repeat\(auto-fill, minmax\(300px, 1fr\)\);/)
    expect(plant).toMatch(/\.fw-pl-tag \.nds-qr-text,\n {2}\.fw-pl-sheet \.nds-qr-text \{\n {4}display: none;/)
    const depth = source('./machines/depth/depth.css')
    expect(depth).toMatch(/\.fw-md-wall \{\n {2}display: grid;\n {2}grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 360px\), 1fr\)\);/)
    expect(depth).toMatch(/\.fw-md-tiles \{\n {2}display: grid;\n {2}grid-template-columns: repeat\(auto-fill, minmax\(156px, 1fr\)\);/)
  })

  it('the check register: From and To written over their days (the words that already were their names)', () => {
    const view = source('./preventive/print/view/RegisterPrintView.tsx')
    expect(view).toContain("<Field label={t('print.from')}>\n              <DateField value={period.from}")
    expect(view).toContain("<Field label={t('print.to')}>\n              <DateField value={period.to}")
    expect(at(words('en', 'plant-preventive'), 'print.from')).toBe('From')
    expect(at(words('en', 'plant-preventive'), 'print.to')).toBe('To')
  })

  it('one naming of the document-language switch: "Italiano / English" on the check report and the PPE receipt, in both languages', () => {
    for (const lang of LANGS) {
      expect(at(words(lang, 'plant-ppe'), 'receipt.it'), lang).toBe(at(words(lang, 'plant-preventive'), 'report.it'))
      expect(at(words(lang, 'plant-ppe'), 'receipt.en'), lang).toBe(at(words(lang, 'plant-preventive'), 'report.en'))
      expect(at(words(lang, 'plant-ppe'), 'receipt.it'), lang).toBe('Italiano')
      expect(at(words(lang, 'plant-ppe'), 'receipt.en'), lang).toBe('English')
    }
  })
})
