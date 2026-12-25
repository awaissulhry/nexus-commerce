import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../lib/design/design-screen'
import type { Locale } from '../../lib/i18n/locales'
import { render, renderView, textOf } from '../../lib/record-thread/parts/testing'
import { designScreen as rollScreen } from './attendance/rollcall/fixtures'
import { idleWordsKey } from './efficiency/view/FiguresPanels'
import { designScreen as sheetScreen } from './piecerates/sheet/fixtures'
import { printHeldKey } from './piecerates/sheet/view/RateSheetView'
import { ListTitle } from './reports/view/ReportsView'
import { designScreen as shiftsScreen } from './shifts/fixtures'
import { designScreen as rosterScreen } from './shifts/print/fixtures'

/**
 * owr-gh-s2-nl-people (glitch hunt 2026-12-07, lane OWR-S2, the visual-review rows of People with no lane — V05): the look faults
 * of the People pages fixed in their own files. Verdicts per row: design/glitch-hunt-2026-12-07/visual-review/nl-people.md.
 * There is no DOM here (environment node): widths, classes and guards are pinned in the source, changed states are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree)
const caseOf = <M,>(screen: DesignScreen<M>, id: string): M => screen.cases.find((item) => item.id === id)!.model
const draw = <M,>(screen: DesignScreen<M>, model: M, locale: Locale = 'en'): string => renderView(screen.view as ComponentType<{ model: M }>, model, locale)

describe('V05-P06 Efficiency — a list that only waits says no "Loading…", and an idle section says the real reason', () => {
  it('the three list counts say "Loading…" only while their read runs', () => {
    const line = "read.status === 'loading' ? t('common.loading') : null /* owr-gh-s2-nl-people V05-P06"
    expect(source('./efficiency/view/FiguresPanels.tsx')).toContain(`count={rows ? t('lines.count', { count: rows.length }) : ${line}`)
    expect(source('./efficiency/view/OperationsPanel.tsx')).toContain(`count={rows ? t('operations.count', { count: rows.length }) : ${line}`)
    expect(source('./efficiency/view/ReviewPanel.tsx')).toContain(`count={rows ? t('review.count', { count: rows.length }) : ${line}`)
  })

  it('with All sites an idle section asks for a site; otherwise it still says it waits for the privacy read', () => {
    expect(idleWordsKey({ status: 'allSites' })).toBe('privacy.pickSite')
    expect(idleWordsKey({ status: 'loading' })).toBe('common.waitsForPrivacy')
    expect(idleWordsKey({ status: 'failed' })).toBe('common.waitsForPrivacy')
    const figures = source('./efficiency/view/FiguresPanels.tsx')
    expect(figures).not.toContain("t('common.waitsForPrivacy')")
    expect(figures.match(/t\(idleWordsKey\(model\.sight\)\)/g)).toHaveLength(3)
    for (const file of ['./efficiency/view/OperationsPanel.tsx', './efficiency/view/ReviewPanel.tsx']) {
      expect(source(file), file).toContain('<EmptyState title={t(idleWordsKey(model.sight))} />')
      expect(source(file), file).not.toContain("t('common.waitsForPrivacy')")
    }
    expect(at(words('en', 'people-efficiency'), 'privacy.pickSite')).toBe('Choose a site in the top bar')
    expect(at(words('it', 'people-efficiency'), 'privacy.pickSite')).toBe('Scegli una sede nella barra in alto')
  })
})

describe('V05-P14 Piece rates — the site links and the drafts column', () => {
  const view = source('./piecerates/view/PieceRatesView.tsx')
  it('a site is the DS link button, never a bare <button> (a grey browser box in dark)', () => {
    expect(view).toContain('<Button size="sm" variant="link" inline onClick={() => actions?.onSelectSite(params.data!.site.id)}>')
    expect(view).not.toContain('<button type="button" className="fw-pp-link"')
  })
  it('"Draft versions" has the room of "Missing to start"', () => {
    expect(view).toContain("{ colId: 'drafts', headerName: t('sites.drafts'), width: 170 ")
    expect(view).toContain("{ colId: 'missing', headerName: t('sites.missing'), width: 170,")
  })
  it('the scheme says "Whole company", not a cut-looking "The company’s"', () => {
    expect(at(words('en', 'piecerates'), 'scheme.company')).toBe('Whole company')
    expect(at(words('it', 'piecerates'), 'scheme.company')).toBe('Tutta la società')
  })
})

describe('V05-P04 Roll call — no site chosen, no dangling "·"', () => {
  it('draws "Roll call" alone in both languages; with a site the heading names it', () => {
    const pick = caseOf(rollScreen, 'pick-site')
    expect(draw(rollScreen, pick)).toContain('<h1 class="fw-at-title">Roll call</h1>')
    expect(draw(rollScreen, pick, 'it')).toContain('<h1 class="fw-at-title">Appello</h1>')
    expect(draw(rollScreen, caseOf(rollScreen, 'list'))).toMatch(/<h1 class="fw-at-title">Roll call · [^<]+<\/h1>/)
  })
})

describe('V05-P15 Rate sheet — its head, its title with no site, a held Print, the refusal in words', () => {
  it('no site: "Rate sheet" (no colon); the area\'s own head class (people.css is not on this page)', () => {
    const html = draw(sheetScreen, { ...caseOf(sheetScreen, 'empty'), site: '' })
    expect(html).toContain('<h1 class="fw-pr8-h2">Rate sheet</h1>')
    expect(draw(sheetScreen, { ...caseOf(sheetScreen, 'empty'), site: '' }, 'it')).toContain('<h1 class="fw-pr8-h2">Foglio tariffe</h1>')
    expect(html).toContain('class="fw-pr8-section-head"')
    expect(html).not.toContain('fw-pp-head')
  })
  it('Print is held while reading, on a failed read and with no rate; live with a sheet', () => {
    expect(printHeldKey({ status: 'loading' })).toBe('common.reading')
    expect(printHeldKey({ status: 'failed', problem: { key: 'problem.unavailable' } })).toBe('common.failed')
    expect(printHeldKey({ status: 'ready', value: [] })).toBe('sheet.empty')
    const full = caseOf(sheetScreen, 'sheet')
    expect(full.sheet.status === 'ready' && full.sheet.value.length > 0).toBe(true)
    expect(printHeldKey(full.sheet)).toBeNull()
    expect(draw(sheetScreen, caseOf(sheetScreen, 'empty'))).toContain('aria-description="No rates to print"')
    expect(draw(sheetScreen, full)).not.toContain('aria-disabled')
  })
  it('the refusal names no internal word', () => {
    const none = caseOf(sheetScreen, 'no-permission')
    expect(textOf(draw(sheetScreen, none))).toContain('Your role cannot print the rate sheet')
    expect(textOf(draw(sheetScreen, none, 'it'))).toContain('Il tuo ruolo non può stampare il foglio tariffe')
    for (const lang of ['en', 'it'] as const) expect(String(at(words(lang, 'piecerates'), 'sheet.noRight')), lang).not.toMatch(/grain|grana|permesso di vedere/)
  })
})

describe('V05-P05 People by customer — a long customer name ends in "…"', () => {
  it('the head is no wider than its cell', () => {
    expect(source('./by-customer/people-by-customer.css')).toContain('.fw-pbc-head {\n  display: flex;\n  align-items: center;\n  gap: var(--nds-space-6);\n  min-width: 0;\n  max-width: 100%;\n  overflow: hidden;\n}')
  })
})

describe('V05-P08 / P11 Employees — codes and company whole, a site never blank, a printed code on one line', () => {
  const view = source('./employees/view/EmployeesView.tsx')
  it('Employee code 150 and Company 120', () => {
    expect(view).toContain("{ colId: 'code', headerName: t('col.code'), minWidth: 150 ")
    expect(view).toContain("{ colId: 'company', headerName: t('col.company'), minWidth: 120 ")
  })
  it('a person of a site outside the scope\'s sites shows their own site\'s name', () => {
    expect(view).toContain("if (site) list.splice(4, 0, { ...site, valueGetter: (params) => (params.data ? (siteNameOf(scope, params.data.site.id) ?? params.data.site.name) : '') })")
  })
  it('the staff list prints a code on one line', () => {
    // owr-gh-c-visual-p4 (V05-P11): the cell also names its column for the phone's stacked rows
    expect(source('./employees/print/view/StaffPrintView.tsx')).toContain("<td className=\"fw-pp-num\" data-label={label('code')}>{row.employeeCode ?? '—'}</td>")
  })
})

describe('V05-P16 People reports — the report\'s name first', () => {
  it('the name heads the list, then its count', () => {
    expect(render(createElement(ListTitle, { title: 'Attendance report', count: null }))).toBe('<b class="fw-ef-list-title">Attendance report</b>')
    expect(textOf(render(createElement(ListTitle, { title: 'Earnings report', count: '0 rows' })))).toBe('Earnings report · 0 rows')
    const view = source('./reports/view/ReportsView.tsx')
    expect(view).toContain("count={<ListTitle title={t('section.attendance')} ")
    expect(view).toContain("count={<ListTitle title={t('section.earnings')} ")
    expect(view.match(/<b className="fw-ef-list-title">/g)).toHaveLength(1)
  })
})

describe('V05-P18 / P19 People settings — steppers as wide as their content, the audit log at the page inset', () => {
  const css = source('./settings/settings.css')
  it('a stepper under its label does not stretch', () => {
    expect(css).toContain('.fw-pset-fields .nds-field-w > .nds-nstep {\n  align-self: flex-start;\n}')
  })
  it('the audit log adds no inset of its own', () => {
    expect(css).toContain('.fw-pset-window {\n  padding: 0;\n}')
  })
})

describe('V05-P20 / P21 Shifts — the phone card line, the refusal alone, the printed columns', () => {
  it('a phone card joins its parts once: no leading "·"', () => {
    expect(source('./shifts/view/ShiftsView.tsx')).toContain("{[[row.row.line?.code, row.row.team?.code].filter(Boolean).join(' › '), row.row.canEdit ? said(t, valueWords(cell.value)) : ''].filter(Boolean).join(' · ')}")
  })
  it('a role with no roster and no overtime right sees the refusal alone — no range, filters or ⋯', () => {
    const none = caseOf(shiftsScreen, 'no-permission')
    expect(none.model.can.view || none.model.can.overtime).toBe(false)
    for (const locale of ['en', 'it'] as const) {
      const html = draw(shiftsScreen, none, locale)
      expect(html, locale).toContain('fw-rs')
      expect(html, locale).not.toContain('fw-rs-scope')
      expect(html, locale).not.toContain('fw-rs-status')
    }
    expect(textOf(draw(shiftsScreen, none))).toContain('You do not have access to this. Shifts needs the right to see the roster.')
    expect(draw(shiftsScreen, caseOf(shiftsScreen, 'week'))).toContain('fw-rs-scope')
  })
  it('every line\'s table has one column plan and scrolls in its box below the days\' room', () => {
    const html = draw(rosterScreen, caseOf(rosterScreen, 'week'))
    expect(html).toContain('<table class="fw-rs-print-table" style="--fw-rs-days:7">')
    const css = source('./shifts/shifts.css')
    expect(css).toContain('.fw-rs-print .fw-rs-print-table {\n  table-layout: fixed;\n  min-width: calc(14rem + var(--fw-rs-days, 7) * 6rem);\n}')
    expect(css).toContain('.fw-rs-print .fw-rs-print-table thead th:first-child {\n  width: 14rem;\n}')
    expect(css).toContain('  .fw-rs-print .fw-rs-print-table {\n    min-width: 0;\n  }')
  })
})

describe('V05-P22 / P24 Skills — switches wrap on a phone, a cut head says its whole name', () => {
  it('the lens bar and the due views wrap (the DS SegmentedControl `wrap`)', () => {
    expect(source('./skills/view/SkillsView.tsx')).toContain("options={training.lenses.map((entry) => ({ value: entry, label: tr(`lens.${entry}`) }))} size=\"sm\" wrap />")
    expect(source('./skills/training/due/view/DueListView.tsx')).toContain("<SegmentedControl size=\"sm\" wrap ariaLabel={t('due.rows')}")
  })
  it('each matrix head\'s tooltip starts with its own name', () => {
    const view = source('./skills/view/SkillsView.tsx')
    expect(view).toContain("headerTooltip: `${title} · ${training('column.course')} · ${column.course.code}`")
    expect(view).toContain('headerTooltip: `${title} · ${t(`kind.${column.skill.kind}`)} · ${column.skill.code}`')
    expect(view).toContain("headerTooltip: `${title} · ${t('column.machine')}`")
  })
})
