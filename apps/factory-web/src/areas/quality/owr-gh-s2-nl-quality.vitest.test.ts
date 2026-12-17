import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { failedRead, reading, type Read } from './_shared/model'
import { quantityWords } from './holds/model'
import type { Reports } from './inspections/depth/api'
import { InspectionReportView, type ReportModel } from './inspections/report/view/InspectionReportView'
import { addressOf, plansCan } from './plans/model'

/**
 * owr-gh-s2-nl-quality (glitch hunt 2026-12-07, lead 43's visual review, the rows with no lane: quality + the sales sheet;
 * visual-review/nl-quality.md). What the shots showed, at 1440 and 390 px:
 *   V08-P15 (the P1 leftover) the bare inspection report address: its error AND "Making the report…" / "Kept versions · Loading…" turning.
 *   V08-P01 Inspections — an incoming row's Status three lines in a two-line row; ids cut ("Bundle SEED-BN-00…" twice); the Plan words
 *           "No plan" / "On a plan" in the code font.          (V02-P21, the sales sheet's "Promised" late pill: the shared orders
 *           sheet in lib/orders-sheet is S1's and the portal's — routed to them, not changed here.)
 *   V08-P02 CAPA Sources "SEED-NCR-0001, SEED-C…".   V08-P05 Complaints — "SEED-JKT-02 · 5(", "Batch SEED-BT-0(", heads cut.
 *   V08-P07 Defects — Applies at "In-line · Final · Custo…"; at 390 the tabs cut with no "›".
 *   V08-P08 Holds "51.8000 FT2" (the NCR list says "51.8 ft²"), the incoming inspection's "52.4 FT2".
 *   V08-P15 the inspection report's "Italiano · English" (the 8D report: "Italian · English").   V08-P19 Plans as Sales: a locked Plans
 *   open, no tab current.   V08-P20 two "Start version 2", one held, one live.   V08-P24 "As for every company" + "as for every company".
 * No DOM here (environment node): widths, classes and guards are pinned in the source, the changed states are drawn, words in en + it.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` between two markers (`column('id', …, { … minWidth: N })` or `{ colId: 'id', … minWidth: N`). */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const start = text.indexOf(from)
  const block = text.slice(start, text.indexOf(to, start) + to.length)
  return Object.fromEntries([...block.matchAll(/(?:colId: |column\()'([a-zA-Z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}

const report = (reports: Read<Reports>): ReportModel => ({
  allowed: true,
  language: 'en',
  reports,
  pdf: null,
  pdfProblem: null,
  keeping: false,
  kept: null,
  keepProblem: null,
  canSend: false,
  shareFirst: false,
  share: { shipmentId: null, version: null, send: false, busy: false, problem: null, lines: [], done: null },
})

describe('owr-gh-s2-nl-quality — the inspection report on an address that names no inspection (the P1 leftover)', () => {
  it('shows only its error: no spinner, no kept versions, no language / Keep / Print, no Try again', () => {
    for (const lang of ['en', 'it'] as const) {
      const html = render(createElement(InspectionReportView, { model: report(failedRead('problem.noInspection')) }), lang)
      const page = textOf(html)
      const depth = words(lang, 'inspections-depth')
      const quality = words(lang, 'quality')
      expect(page, lang).toContain(at(depth, 'report.failed'))
      expect(page, lang).toContain(at(quality, 'problem.noInspection'))
      expect(page, lang).toContain(at(depth, 'report.titlePlain'))
      for (const gone of [at(depth, 'report.reading'), at(quality, 'common.loading'), at(depth, 'versions.heading'), at(depth, 'report.keep'), at(depth, 'report.print'), at(depth, 'report.preview'), at(quality, 'common.retry')]) expect(page, `${lang}: ${gone}`).not.toContain(gone)
      expect(html).not.toContain('role="status"')
    }
  })

  it('another failed read keeps Try again; a read under way still says so', () => {
    const failed = textOf(render(createElement(InspectionReportView, { model: report(failedRead('problem.unavailable')) })))
    expect(failed).toContain(at(words('en', 'quality'), 'common.retry'))
    expect(failed).not.toContain(at(words('en', 'inspections-depth'), 'report.reading'))
    const loading = textOf(render(createElement(InspectionReportView, { model: report(reading()) })))
    expect(loading).toContain(at(words('en', 'inspections-depth'), 'report.reading'))
    expect(loading).toContain(at(words('en', 'inspections-depth'), 'report.keep'))
  })
})

describe('owr-gh-s2-nl-quality — cells that hold their value', () => {
  it('Inspections: Status takes the chip + Amended on one line, the subject id and the lot words whole; only a plan code in the code font', () => {
    const view = source('./inspections/view/InspectionsView.tsx')
    const widths = minWidths(view, "column('inspection'", 'actionsColumn<ListRow>(')
    expect(widths.status).toBe(290)
    expect(widths.workOrder).toBe(230)
    expect(widths.lot).toBe(170)
    expect(view).toContain("<span className={words.key === 'plan.version' ? 'fw-q-code' : words.key === 'plan.onPlan' ? undefined : 'fw-q-hint'}>{say(words)}</span>")
    expect(view).not.toContain("!data.row.planVersion ? 'fw-q-hint' : 'fw-q-code'")
  })

  it('CAPA: two source ids whole; the table is no wider than before (Customer and Owner give the room)', () => {
    // N12 (2026-12-17): the ⋯ column is the design system's actionsColumn (it measures its own width), so the sum is the data
    // columns' alone: 1718 − the old 84 px ⋯.
    const widths = minWidths(source('./capa/list/view/CapaListView.tsx'), "{ colId: 'number'", "cellRenderer: AgeCell }")
    expect(widths.sources).toBe(230)
    expect(widths.customer).toBe(130)
    expect(widths.owner).toBe(130)
    expect(Object.values(widths).reduce((sum, width) => sum + width, 0)).toBe(1634)
  })

  it('Complaints: the style · size and the batch id whole; the long heads say their name on hover', () => {
    const view = source('./complaints/view/ComplaintsView.tsx')
    expect(view).toContain("{ ...column('garment', t('col.garment'), GarmentCell, { flex: 1, minWidth: 180 }), headerTooltip: t('col.garment') },")
    expect(view).toContain("{ ...column('order', t('col.order'), OrderCell, { flex: 0.9, minWidth: 130 }), headerTooltip: t('col.order') },")
    expect(view).toContain("column('category', t('col.category'), CategoryCell, { flex: 1.2, minWidth: 190 }),")
  })

  it('Defects: Applies at wraps to two lines; the tabs scroll with their hint on a phone', () => {
    expect(source('./defects/view/LibraryTable.tsx')).toContain("className={stages.length === 0 ? 'fw-df-sub' : 'fw-df-stages'}")
    expect(source('./defects/defects.css')).toMatch(/\.fw-df-stages \{\n {2}display: -webkit-box;\n {2}-webkit-box-orient: vertical;\n {2}-webkit-line-clamp: 2;\n {2}line-clamp: 2;\n {2}overflow: hidden;\n {2}white-space: normal;/)
    expect(source('./defects/view/DefectsView.tsx')).toContain('<Tabs ariaLabel={t(\'tab.label\')} tabs={tabs} active={address.tab} size="md" overflow="scroll" />')
  })

})

describe('owr-gh-s2-nl-quality — words', () => {
  const t = (key: string, params?: Record<string, string | number>): string => (key === 'quantity.garments' ? `${params?.count} garments` : key)

  it('Holds: an amount in the page\'s number and the unit\'s word, as the NCR list says it', () => {
    for (const lang of ['en', 'it'] as const) {
      const stock = (key: string): string => at(words(lang, 'stock'), key)
      const said = quantityWords('51.8000 FT2 + 3 garments', t, { locale: lang, stock })
      expect(said, lang).toBe(`${lang === 'it' ? '51,8' : '51.8'} ft² + 3 garments`)
      expect(quantityWords('12.0000 HIDE', t, { locale: lang, stock }), lang).toBe(`12 ${at(words(lang, 'stock'), 'uom.HIDE')}`)
      expect(quantityWords('2.5000 ZZZ', t, { locale: lang, stock }), lang).toBe(`${lang === 'it' ? '2,5' : '2.5'} ZZZ`) // a unit the catalogue does not know stays as data
    }
    expect(quantityWords('51.8000 FT2', t)).toBe('51.8000 FT2') // the CSV keeps the API's text
    for (const path of ['./holds/view/HoldsView.tsx', './holds/view/HoldDetailModal.tsx', './holds/tag/view/HoldTagsView.tsx', './holds/place/view/PlaceHoldDialog.tsx']) {
      expect(source(path), path).not.toMatch(/quantityWords\([^)]*, t\)/)
      expect(source(path), path).toContain(', t, { locale, stock })')
    }
  })

  it('the incoming inspection says a hide\'s area in its unit\'s words; the raw "{area} {uom}" is gone', () => {
    expect(source('./inspections/incoming/view/IncomingRecordView.tsx')).toContain('<span>{say(quantityWords(hide.measuredArea, hide.areaUom))}</span>')
    for (const lang of ['en', 'it'] as const) {
      expect(at(words(lang, 'inspections-depth'), 'incoming.area'), lang).toBe('undefined')
      expect(at(words(lang, 'inspections-depth'), 'uom.FT2'), lang).toBe('{count} ft²')
    }
  })

  it('the inspection report names the languages as the 8D report does, in the page\'s language', () => {
    expect([at(words('en', 'inspections-depth'), 'report.it'), at(words('en', 'inspections-depth'), 'report.en')]).toEqual(['Italian', 'English'])
    expect([at(words('it', 'inspections-depth'), 'report.it'), at(words('it', 'inspections-depth'), 'report.en')]).toEqual(['Italiano', 'Inglese'])
    for (const lang of ['en', 'it'] as const) {
      expect(at(words(lang, 'inspections-depth'), 'report.it'), lang).toBe(at(words(lang, 'quality-capa'), 'report.it'))
      expect(at(words(lang, 'inspections-depth'), 'report.en'), lang).toBe(at(words(lang, 'quality-capa'), 'report.en'))
    }
  })

  it('Quality rules: the undo window\'s source tag is left out where it only repeats the ticked box', () => {
    expect(source('./settings/view/RulesView.tsx')).toContain("{!(isCompany && draft.benchUndoSeconds === null && preview.benchUndoSeconds.source === 'TENANT') && <Source source={preview.benchUndoSeconds.source} />}")
    expect(at(words('en', 'quality-rules'), 'results.undo.follow').toLowerCase()).toBe(at(words('en', 'quality-rules'), 'source.TENANT'))
  })
})

describe('owr-gh-s2-nl-quality — what a page opens and offers', () => {
  it('Plans: an address with no tab opens the first tab the person may see; a named tab stays', () => {
    const sales = plansCan(['quality.aql.view'])
    const owner = plansCan(['quality.plans.view', 'quality.aql.view', 'quality.triggers.view'])
    expect(addressOf(new URLSearchParams(''), sales).tab).toBe('aql')
    expect(addressOf(new URLSearchParams('tab=plans'), sales).tab).toBe('plans')
    expect(addressOf(new URLSearchParams('tab=calculator'), sales).tab).toBe('calculator')
    expect(addressOf(new URLSearchParams(''), owner).tab).toBe('plans')
    expect(addressOf(new URLSearchParams(''), plansCan(['quality.triggers.view'])).tab).toBe('triggers')
    expect(addressOf(new URLSearchParams(''), plansCan([])).tab).toBe('plans')
    expect(addressOf(null).tab).toBe('plans')
    expect(source('./plans/PlansPage.tsx')).toContain('const address = useMemo(() => addressOf(params, can), [params, can])')
  })

  it('a plan record: both "Start version N" are held the same way (offline, busy)', () => {
    const view = source('./plans/record/view/PlanRecordView.tsx')
    expect(view.match(/disabled=\{model\.busy === 'newVersion'\} heldReason=\{offline \? t\('held\.offline'\) : null\} onClick=\{\(\) => actions\?\.onNewVersion\?\.\(\)\}/g)).toHaveLength(2)
  })
})
