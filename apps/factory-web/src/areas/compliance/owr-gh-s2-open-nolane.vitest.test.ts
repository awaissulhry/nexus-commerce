import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { floorName } from '../people/employees/print/view/StaffPrintView'
import { designScreen as recordScreen } from './certificates/record/fixtures'
import { keepCodeWhole } from './reports/view/Panels'

/**
 * owr-gh-s2-open-nolane (glitch hunt 2026-12-07, lane OWR-S2, the open no-lane rows of the closure audit). What the shots showed:
 *   V04-P03 certificate › Parts it covers — the row's borderless "Article code" / "End coverage…" read as header words in a
 *           column with no name.
 *   V04-P17 compliance reports at 390 — "Certificate coverage (ANA-" / "025)".
 *   V05-P11 the staff list on paper — "Seed Agency A1-" / "3".
 *   V06-P05 chemicals — the headers "GHS pictog…" (register) and "Superseded versions …" (SDS library).
 *   V07-P01 machines — "CUT-01 · Cutting ..." (the station's name hidden); the owner's select cut mid-letter, no "…".
 * No DOM here (environment node): classes and column options are pinned in the source; the parts table and the kept codes are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` between two markers. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const block = text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-zA-Z]+)'[\s\S]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const LANGS = ['en', 'it'] as const

describe('owr-gh-s2-open-nolane — V04-P03: the parts a certificate covers show their row buttons as buttons', () => {
  it('"Article code" / "Name supplier" and "End coverage…" are bordered (the DS base look), never borderless quiet buttons', () => {
    const parts = recordScreen.cases.find((item) => item.id === 'w2b-parts')
    expect(parts).toBeDefined()
    const View = recordScreen.view as ComponentType<{ model: unknown }>
    for (const lang of LANGS) {
      const html = render(createElement(View, { model: parts!.model }), lang)
      const depth = words(lang, 'compliance-certificates-depth')
      const end = at(words(lang, 'certificates'), 'coverage.end')
      // the shoulder protector names its supplier (its article code may change); the elbow protector does not yet
      for (const label of [at(depth, 'parts.code'), at(depth, 'parts.name'), end]) {
        expect(html, `${lang}: ${label}`).toContain(`class="nds-btn sm">${label}</button>`)
        expect(html, `${lang}: ${label}`).not.toContain(`class="nds-btn quiet sm">${label}</button>`)
      }
      expect(textOf(html), lang).toContain(at(words(lang, 'certificates'), 'coverage.items'))
    }
  })

  it('the source: both row buttons of the depth table, and End coverage… of the table drawn before the depth is read', () => {
    const depth = source('./certificates/depth/view/DepthSections.tsx')
    const rowButtons = depth.slice(depth.indexOf('<span key="b" className="fw-cd-row">'), depth.indexOf('</span>,', depth.indexOf('<span key="b" className="fw-cd-row">')))
    expect(rowButtons.match(/variant="secondary"/g)).toHaveLength(2)
    expect(rowButtons).not.toContain('variant="quiet"')
    expect(source('./certificates/record/view/CertificateRecordView.tsx')).toContain(
      `<Button key="e" size="sm" variant="secondary" heldReason={can.manage ? null : t('held.manage')} onClick={() => actions?.onDialog?.({ kind: 'endCoverage', coverageId: coverage.id })}>`,
    )
  })
})

describe('owr-gh-s2-open-nolane — a code stays whole', () => {
  it('V04-P17: the coverage tile keeps "(ANA-025)" on one line, in both languages; a title with no code is left as it is', () => {
    for (const lang of LANGS) {
      const label = at(words(lang, 'compliance-reports'), 'kpi.coverage')
      expect(label, lang).toContain('(ANA-025)')
      const html = render(keepCodeWhole(label), lang)
      expect(html, lang).toContain('<span class="fw-crep-keep">(ANA-025)</span>')
      expect(textOf(html), lang).toBe(label)
      // one span: the label stays one item of the tile's flex label row (the dot and the arrow beside it)
      expect(html.startsWith('<span>'), lang).toBe(true)
      expect(keepCodeWhole(at(words(lang, 'compliance-reports'), 'kpi.gaps'))).toBe(at(words(lang, 'compliance-reports'), 'kpi.gaps'))
    }
    expect(source('./reports/view/Panels.tsx')).toContain('label: keepCodeWhole(t(`kpi.${kpi}`)),')
    expect(source('./reports/reports.css')).toMatch(/\.fw-crep-keep \{\n {2}white-space: nowrap;\n\}/)
  })

  it('V05-P11: the staff list keeps the code word of a floor name whole; the name still wraps at its spaces', () => {
    expect(render(floorName('Seed Agency A1-3'))).toBe('Seed Agency <span class="fw-pp-keep">A1-3</span>')
    expect(render(floorName('Seed Office A-4'))).toBe('Seed Office <span class="fw-pp-keep">A-4</span>')
    // a name with a hyphen is not a code: it breaks as before
    expect(render(floorName('Gina General-manager'))).toBe('Gina General-manager')
    expect(render(floorName('Chen Checker'))).toBe('Chen Checker')
    const print = source('../people/employees/print/view/StaffPrintView.tsx')
    // owr-gh-c-visual-p4 (V05-P11): each cell also names its column for the phone's stacked rows
    expect(print).toContain("<td data-label={label('floorName')}>{floorName(row.displayName)}</td>")
    // the code column keeps its own rule (owr-gh-s2-nl-people)
    expect(print).toContain("<td className=\"fw-pp-num\" data-label={label('code')}>{row.employeeCode ?? '—'}</td>")
    expect(source('../people/_shared/people.css')).toMatch(/\.fw-pp-keep \{\n {2}white-space: nowrap;\n\}/)
  })
})

describe('owr-gh-s2-open-nolane — V06-P05: the chemicals headers stand whole on two lines, no column wider', () => {
  it('SDS library: "Superseded versions kept" wraps; the widths are those of owr-gh-s2-nl-plant', () => {
    const view = source('../plant/chemicals/view/LibrarySection.tsx')
    expect(view).toMatch(/colId: 'superseded',\n {8}headerName: t\('library\.col\.superseded'\),\n {8}minWidth: 190,\n {8}flex: 1,\n(?: {8}\/\/[^\n]*\n)+ {8}wrapHeaderText: true,\n {8}autoHeaderHeight: true,/)
    // N12 (Owner 2026-12-17): Replace is the design system's actionsColumn now, as wide as its own button (no width by hand).
    expect(minWidths(view, "{ colId: 'chemical'", 'actionsColumn<LibraryRow>(')).toEqual({ chemical: 220, version: 140, revisedOn: 130, language: 120, superseded: 190, file: 200 })
    expect(at(words('en', 'plant-chemicals'), 'library.col.superseded')).toBe('Superseded versions kept')
    expect(at(words('it', 'plant-chemicals'), 'library.col.superseded')).toBe('Versioni sostituite conservate')
  })

  it('register: "GHS pictograms" wraps in its 130 px column', () => {
    const view = source('../plant/chemicals/view/RegisterSection.tsx')
    expect(view).toContain("{ colId: 'pictograms', headerName: t('register.col.pictograms'), minWidth: 130, flex: 0.9, wrapHeaderText: true, autoHeaderHeight: true, sortable: false,")
    expect(at(words('en', 'plant-chemicals'), 'register.col.pictograms')).toBe('GHS pictograms')
    expect(at(words('it', 'plant-chemicals'), 'register.col.pictograms')).toBe('Pittogrammi GHS')
  })
})

describe('owr-gh-s2-open-nolane — V07-P01: the machine\'s station is said whole', () => {
  it('a reader sees the code over the station\'s name; the owner\'s select ends in "…" and says the station whole on hover; no width changed', () => {
    const view = source('../plant/machines/view/MachinesView.tsx')
    const cell = view.slice(view.indexOf('const StationCell = '), view.indexOf('const CentreCell = '))
    expect(cell).toContain('<span className="fw-pl-cell" title={`${data.station.code} · ${data.station.name}`}>')
    expect(cell).toContain('<span className="fw-pl-ellipsis">{data.station.code}</span>')
    expect(cell).toContain('<span className="fw-pl-sub">{data.station.name}</span>')
    expect(cell).not.toContain('`${data.station.code} · ${data.station.name}` : t(\'machine.noStation\')}</span>')
    expect(cell).toContain('<Select size="sm" className="fw-pl-ellipsis" title={data.station ? `${data.station.code} · ${data.station.name}` : undefined}')
    expect(view).toContain("{ colId: 'station', headerName: t('col.station'), minWidth: canEdit ? 200 : 150, flex: 1, cellRenderer: StationCell },")
    // .fw-pl-ellipsis is the plant's own one-line rule; on the <select> it draws the "…" where the browser cuts
    expect(source('../plant/_shared/plant.css')).toMatch(/\.fw-pl-ellipsis \{\n {2}overflow: hidden;\n {2}text-overflow: ellipsis;\n {2}white-space: nowrap;/)
  })
})
