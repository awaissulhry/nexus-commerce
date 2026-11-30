import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { designScreen as sheetScreen } from './attendance/timesheet/fixtures'
import type { TimesheetModel } from './attendance/timesheet/view/TimesheetView'
import { TimesheetView } from './attendance/timesheet/view/TimesheetView'
import { designScreen as employeeScreen } from './employees/record/fixtures'
import { EmployeeRecordView } from './employees/record/view/EmployeeRecordView'
import type { EmployeeRecordModel } from './employees/view-model'
import { designScreen as exportScreen } from './payroll/record/fixtures'
import { PastExportView, type PastExportModel } from './payroll/record/view/PastExportView'

/**
 * owr-b-6c (BASE; plan § 3 D12 "ONE band rule for every record"; brief owr-b-6 § 5 rows 31, 32, 41; pattern M) — the People record pages
 * on the shared record frame's design band (prototype js/ui.js:164-168 bandHTML): the employee, a past payroll export and the timesheet.
 * Per page: the design band (never the old DetailHeader), its parts in order (back · title · ref · ONE pill · chips · ONE main · ONE ⋯
 * after it; owr-b-21: at most ONE — a ⋯ only with the page's own lines), the ⋯ lines in order with each moved button (no Print, no
 * Keyboard line); no Live word; the band object
 * (`design: true`, no `chatInBand`, no picture, no People; no `record`: none of these pages has a thread); every chip the design's flag
 * (band-chip.ts chipClassOf); with the office chat panel no Chat; every state before the read draws the same design band.
 * The harness is owr-b-5a's (finance/invoices/record/band.vitest.test.ts): a RecordFrame spy, the DS Menu drawn in place, the shell's slot.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      seen.records.push(props.record)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}), ...(item.tone === 'danger' ? { 'data-danger': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

function page(node: ReactNode, options: { print?: boolean; panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  let view = node
  if (options.print !== false) view = createElement(BandSlotContext.Provider, { value: PRINT }, view)
  if (options.panel) view = createElement(ChatPanelContext.Provider, { value: PANEL }, view)
  const html = render(view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
/** The design band's rule on a drawn page: the band, never the old header; ONE pill; at most ONE main; ONE ⋯ after it; no Live part. */
function expectBandRule(html: string, label: string): void {
  const band = bandOf(html)
  expect(band, label).toContain('class="fw-rcf-dband')
  expect(html, label).not.toContain('nds-detailhdr')
  expect((chipsOf(band).match(/class="nds-pill /g) ?? []).length, label).toBe(1)
  expect((band.match(/class="fw-rcf-primary"/g) ?? []).length, label).toBeLessThanOrEqual(1)
  // owr-b-21 (pin moved): a ⋯ only with the page's own lines (no Print, no Keyboard line) — at most ONE, after the main.
  expect((band.match(/aria-haspopup="menu"/g) ?? []).length, label).toBeLessThanOrEqual(1)
  const main = band.indexOf('class="fw-rcf-primary"')
  if (main >= 0 && band.includes('aria-haspopup="menu"')) expect(band.indexOf('aria-haspopup="menu"'), label).toBeGreaterThan(main)
  expect(band, label).not.toContain('data-line="keys"')
  expect(band, label).not.toContain('fw-rcf-live')
  expect(unflaggedOf(chipsOf(band)), label).toEqual([])
}
function expectBandObject(band: RecordBand, label: string): void {
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
  expect(band.noMore, label).toBeUndefined()
  expect(band.doorsOnPage, label).toBeUndefined()
}

const employeeOf = (id: string): EmployeeRecordModel => (employeeScreen.cases.find((item) => item.id === id)!.model as unknown as { record: EmployeeRecordModel }).record
const exportOf = (id: string): PastExportModel => (exportScreen.cases.find((item) => item.id === id)!.model as unknown as { page: PastExportModel }).page
const sheetOf = (id: string): TimesheetModel => sheetScreen.cases.find((item) => item.id === id)!.model as unknown as TimesheetModel
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** owr-b-28: the band's ONE main control — the first button or link from the main's place on; '' with no main. */
const mainControlOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  return at < 0 ? '' : (band.slice(at).match(/<(?:button|a)\b[^>]*>/)?.[0] ?? '')
}

describe('owr-b-6c — the employee on the design band (row 31)', () => {
  const PAOLO = employeeOf('profile')
  const name = PAOLO.loaded.status === 'ready' ? PAOLO.loaded.value.employee.name : ''

  it('‹ Employees · the name · ONE pill (the lifecycle) · No code only while it is missing (owr-b-22b) · Loan to another line · ONE ⋯', () => {
    const { html, band, record } = page(createElement(EmployeeRecordView, { model: PAOLO }))
    expectBandRule(html, 'employee')
    expectBandObject(band, 'employee')
    expect(record).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Employees', name, 'Active', 'Loan to another line'])).toBe(true)
    expect(mainOf(bandOf(html))).toMatch(/^Loan to another line/)
    // The lifecycle is the ONE pill (today the first chip), drawn as the design's flag.
    expect(chipsOf(bandOf(html))).toMatch(/class="nds-pill [^"]*fw-band-chip is-emerald/)
  })

  it('the ⋯: Print badge · Start leaver steps (danger) first, then Change team · the neighbours (owr-b-21: no Print, no Keyboard line)', () => {
    const lines = linesOf(bandOf(page(createElement(EmployeeRecordView, { model: PAOLO })).html))
    expect(inOrder(lines.join(' '), ['badge', 'leaver', 'team', 'prev', 'next'])).toBe(true)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    expect(bandOf(page(createElement(EmployeeRecordView, { model: PAOLO })).html)).toMatch(/data-line="leaver"[^>]*data-danger="true"/)
  })

  it('a person who left: Print badge and Loan held with the reason (a held ⋯ line, the main\'s own tooltip), never words in the band', () => {
    const band = bandOf(page(createElement(EmployeeRecordView, { model: employeeOf('left') })).html)
    expect(band).toMatch(/data-line="badge"[^>]*data-held="true"/)
    expect(band).not.toContain('fw-wob-heldtxt')
  })

  it('no Live line in the band (W12), the model carries no as-of / live any more; the privacy note leads the body', () => {
    const { html } = page(createElement(EmployeeRecordView, { model: PAOLO }))
    expect(textOf(bandOf(html))).not.toMatch(/\bLive\b|Updated \d/)
    expect(source('./employees/view-model.ts')).not.toMatch(/export interface EmployeeRecordModel \{[^}]*\basOf:/)
    // R11: the note under the old band is the body's first part now, with the same words.
    const body = html.slice(html.search(/class="fw-rcf[ "]/))
    expect(bandOf(html)).not.toContain('class="nds-privacy"')
    expect(body).toContain('class="nds-privacy"')
    expect(body.indexOf('class="nds-privacy"')).toBeLessThan(body.indexOf('role="tablist"') < 0 ? Number.MAX_SAFE_INTEGER : body.indexOf('role="tablist"'))
  })

  it('every state before the read draws the same design band (loading, failed, not found, no right)', () => {
    for (const id of ['loading', 'error', 'not-found', 'forbidden']) {
      const { html, band } = page(createElement(EmployeeRecordView, { model: employeeOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })

  it('with the office chat panel: no Chat in the band, no dock (the employee has no conversation)', () => {
    const { html } = page(createElement(EmployeeRecordView, { model: PAOLO }), { panel: true })
    expect(bandOf(html)).not.toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('class="fw-rcf-dock"')
  })
})

describe('owr-b-6c — the past payroll export on the design band (row 32)', () => {
  it('‹ Payroll export · the month · "v<version>" · ONE pill (its state) · Replaced only while true (owr-b-22b) · Make correction (latest only) · no ⋯ (owr-b-21)', () => {
    const model = exportOf('file')
    const { html, band } = page(createElement(PastExportView, { model }))
    expectBandRule(html, 'export')
    expectBandObject(band, 'export')
    const value = model.loaded.status === 'ready' ? model.loaded.value : null
    expect(band.ref).toBe(`v${value!.revision}`)
    expect(textOf(bandOf(html))).toContain('Payroll export')
    expect(textOf(bandOf(html))).not.toMatch(/ · v\d/) // the version left the title for the ref
    expect(bandOf(html)).not.toContain('aria-haspopup="menu"') // owr-b-21 (pin moved): its ⋯ held only Print · Keyboard
  })

  it('a draft: Cancel (danger, held without the right) is the ⋯\'s ONE line (owr-b-21: no Print, no Keyboard line)', () => {
    const model = exportOf('file')
    const value = model.loaded.status === 'ready' ? model.loaded.value : null
    const draft: PastExportModel = { ...model, loaded: { status: 'ready', value: { ...value!, status: 'DRAFT' } } }
    const lines = linesOf(bandOf(page(createElement(PastExportView, { model: draft })).html))
    expect(lines).toEqual(['cancel']) // owr-b-21 (pin moved)
  })

  it('no Live line (W12): the model left as-of and live; the payroll note leads the body', () => {
    expect(source('./payroll/record/view/PastExportView.tsx')).not.toMatch(/^\s+live: LiveState/m)
    expect(source('./payroll/record/view/PastExportView.tsx')).not.toContain('LiveLine')
    const { html } = page(createElement(PastExportView, { model: exportOf('file') }))
    expect(textOf(bandOf(html))).not.toMatch(/\bLive\b/)
  })

  it('the states before the read and the no-right page draw the same design band', () => {
    const model = exportOf('file')
    for (const loaded of [{ status: 'loading' }, { status: 'notFound' }, { status: 'error', problem: 'problem.unavailable' }] as PastExportModel['loaded'][]) {
      const { html, band } = page(createElement(PastExportView, { model: { ...model, loaded } }))
      expect(band.design, loaded.status).toBe(true)
      expect(html, loaded.status).not.toContain('nds-detailhdr')
    }
    const { band } = page(createElement(PastExportView, { model: { ...model, can: { ...model.can, view: false } } }))
    expect(band.design).toBe(true)
  })
})

describe('owr-b-6c — the timesheet on the design band (row 41, BASE lead answer 3)', () => {
  it('‹ Timesheets (the way back it lacked) · the name · the period in plain words · ONE pill (its stage) · the approval · ONE ⋯', () => {
    const model = sheetOf('hr')
    const { html, band } = page(createElement(TimesheetView, { model }))
    expectBandRule(html, 'timesheet')
    expectBandObject(band, 'timesheet')
    expect(bandOf(html)).toContain('/people/attendance#fw-at-timesheets')
    expect(textOf(bandOf(html))).toContain('Timesheets')
    expect(mainOf(bandOf(html))).toMatch(/^Approve as/)
    // 6c.8 (BASE lead): the ref is short, as the design's `.ref` — "<month> · code <code>"; the paper's "printed … by …" stamp left the
    // screen (the shell's print frame prints who printed it and when).
    expect(String(band.ref)).toMatch(/^\S.* · code \S+$/)
    expect(String(band.ref)).not.toMatch(/printed/)
    expect(source('./attendance/timesheet/view/TimesheetView.tsx')).not.toMatch(/^\s+(?:at|person): string$/m)
  })

  it('its own Print button left; owr-b-21 (pin moved): no Print at all in the band, no Keyboard line; Send back is a ⋯ line', () => {
    const { html } = page(createElement(TimesheetView, { model: sheetOf('hr') }))
    const band = bandOf(html)
    expect(band.match(/>Print</g) ?? []).toHaveLength(0)
    const lines = linesOf(band)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([])
    expect(source('./attendance/timesheet/view/TimesheetView.tsx')).not.toContain('window.print()')
  })

  it('the states before the read (gate shut, loading, failed, out of reach) draw the same design band', () => {
    for (const id of ['gate-off', 'loading', 'error', 'not-found']) {
      const { html, band } = page(createElement(TimesheetView, { model: sheetOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
    }
  })
})

describe('owr-b-6c — pattern M: the People pages on the shared frame, the area\'s own frame gone', () => {
  it('each moved view imports the shared RecordFrame; people/_shared/parts.tsx exports no RecordFrame of its own', () => {
    for (const path of ['./employees/record/view/EmployeeRecordView.tsx', './payroll/record/view/PastExportView.tsx', './attendance/timesheet/view/TimesheetView.tsx']) expect(source(path), path).toContain("_shared/record-frame/RecordFrame'")
    const parts = source('./_shared/parts.tsx')
    expect(parts).not.toMatch(/export function RecordFrame\b/)
    expect(parts).not.toMatch(/export interface RecordFrameProps\b/)
    expect(parts).not.toContain('DetailHeader')
    expect(source('./_shared/people.css')).not.toContain('.fw-pp-meta')
    // owr-b-19 (19.1): the pre-read is the ONE pattern-M part (_shared/record-frame/pattern-m.tsx); People keeps its look, no copy.
    expect(parts).not.toMatch(/export function PeopleWaiting\b/)
    expect(parts).toContain("export const PEOPLE_WAITING: WaitingLook = { ns: 'people', keys: 'loaded', wrap: 'fw-pp', hint: 'fw-pp-hint', stack: 'fw-pp-stack tight' }")
    for (const path of ['./employees/record/view/EmployeeRecordView.tsx', './payroll/record/view/PastExportView.tsx']) expect(source(path), path).toContain('<RecordWaiting look={PEOPLE_WAITING} recordType=')
  })

  it('the chips take the ONE flag class (band-chip.ts chipClassOf); no second chip part', () => {
    for (const path of ['./_shared/parts.tsx', './employees/record/view/EmployeeRecordView.tsx', './payroll/record/view/PastExportView.tsx', './attendance/timesheet/view/TimesheetView.tsx']) {
      expect(source(path), path).toContain("_shared/record-frame/band-chip'")
      expect(source(path), path).not.toContain('band-flags')
    }
  })

  it('words: the export\'s old title key is gone in en and it', () => {
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/people-payroll.json`, import.meta.url), 'utf8')) as { record: Record<string, unknown> }
      expect(words.record.title, locale).toBeUndefined()
    }
  })
})

/** The DS pills and tags among the band's chips: the ONE status + its flags (owr-b-22b B2: at most 3 in all). */
const flagsOf = (html: string): number => chipClassesOf(chipsOf(bandOf(html))).length
/** The record's body (from the frame's body on): where the facts that left the band now stand. */
const bodyOf = (html: string): string => textOf(html.slice(html.indexOf('class="fw-rcf-body"')))

describe('owr-b-22b — the band diet (brief owr-b-22 B1–B6): ONE pill + at most 2 STATE flags; every other part in the body', () => {
  it('employee: the lifecycle + No code (only while the code is missing); the type, the site and the code left for the Profile\'s Identity facts', () => {
    const PAOLO = employeeOf('profile')
    const value = PAOLO.loaded.status === 'ready' ? PAOLO.loaded.value : null
    const { html } = page(createElement(EmployeeRecordView, { model: PAOLO }))
    const chips = textOf(chipsOf(bandOf(html)))
    expect(flagsOf(html)).toBeLessThanOrEqual(2)
    expect(chips).not.toMatch(/\bEmployee\b|Agency worker|\bExternal\b/)
    expect(chips).not.toContain(value!.employee.site.code)
    if (value!.employee.employeeCode) expect(chips).not.toContain(value!.employee.employeeCode)
    const body = bodyOf(html)
    expect(body).toContain('Employee code')
    expect(body).toContain('Type')
    expect(body).toContain(value!.employee.site.code)
    // No code: the one flag beside the lifecycle (a warning), the Profile says the same.
    const noCode: EmployeeRecordModel = { ...PAOLO, loaded: { status: 'ready', value: { ...value!, employee: { ...value!.employee, employeeCode: null } } } }
    const missing = page(createElement(EmployeeRecordView, { model: noCode })).html
    expect(flagsOf(missing)).toBe(2)
    expect(textOf(chipsOf(bandOf(missing)))).toContain('No employee code')
    expect(chipsOf(bandOf(missing))).toContain('fw-band-chip is-yellow')
    expect(source('./_shared/parts.tsx')).toMatch(/export function KindTag\(\{ kind \}: \{ kind: EmployeeKind \}\)/)
  })

  it('payroll export: the state + Replaced (only while a later version replaces it); the number left for the aside\'s facts, under the version', () => {
    const model = exportOf('file')
    const value = model.loaded.status === 'ready' ? model.loaded.value : null
    const { html } = page(createElement(PastExportView, { model }))
    expect(flagsOf(html)).toBe(value!.correctedById ? 2 : 1)
    if (value!.number) {
      expect(textOf(chipsOf(bandOf(html)))).not.toContain(value!.number)
      expect(bodyOf(html)).toContain(value!.number)
    }
    expect(source('./payroll/record/view/PastExportView.tsx')).toContain("{ label: t('col.version'), value: `v${record.revision}`, hint: record.number ?? t('list.noNumber') },")
    const replaced = page(createElement(PastExportView, { model: exportOf('replaced') })).html
    expect(flagsOf(replaced)).toBe(2)
    expect(textOf(chipsOf(bandOf(replaced)))).toContain('Replaced')
  })

  it('timesheet: ALREADY the diet — the stage pill alone and the short ref "<month> · code <code>" (6c.8)', () => {
    const { html, band } = page(createElement(TimesheetView, { model: sheetOf('hr') }))
    expect(flagsOf(html)).toBe(1)
    expect(String(band.ref)).toMatch(/^\S.* · code \S+$/)
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-22): the ONE main is the primary (prototype v2.css:97 `.band .acts .btn.primary`)', () => {
  it('employee: Loan to another line, the ONE main, is the primary button (was a plain 30 px button)', () => {
    const band = bandOf(page(createElement(EmployeeRecordView, { model: employeeOf('profile') })).html)
    expect(mainOf(band)).toMatch(/^Loan to another line/)
    expect(mainControlOf(band)).toContain('class="nds-btn primary sm"')
  })
})
