import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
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
 * after it), the ⋯ lines in order with each moved button and the shell's Print, the Keyboard line last; no Live word; the band object
 * (`design: true`, no `chatInBand`, no picture, no People; no `record`: none of these pages has a thread); every chip the design's flag
 * (band-chip.ts chipClassOf); with the office chat panel no Chat; every state before the read draws the same design band.
 * The harness is owr-b-5a's (finance/invoices/record/band.vitest.test.ts): a RecordFrame spy, the DS Menu drawn in place, the Print slot.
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

const PRINT: BandSlot = { element: null, print: { href: '/w/DEMO/people/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' }

function page(node: ReactNode, options: { print?: boolean; panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  let view = node
  if (options.print !== false) view = createElement(BandSlotContext.Provider, { value: PRINT }, view)
  if (options.panel) view = createElement(ChatPanelContext.Provider, { value: PANEL }, view)
  const html = render(view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
const bandOf = (html: string): string => {
  const from = html.indexOf('class="fw-rcf-dband')
  return from < 0 ? '' : html.slice(from, html.search(/class="fw-rcf[ "]/))
}
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
const mainOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  if (at < 0) return ''
  const from = band.indexOf('>', at) + 1
  const menu = band.indexOf('class="menu-stand-in"')
  return textOf(band.slice(from, menu < 0 ? band.length : band.lastIndexOf('<', menu))).trim()
}
const chipsOf = (band: string): string => {
  const from = band.indexOf('class="fw-rcf-dchips"')
  return from < 0 ? '' : band.slice(from, band.indexOf('class="fw-rcf-dacts"'))
}
const unflagged = (chips: string): string[] => [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!).filter((name) => !/\bfw-band-chip is-(?:emerald|red|blue|yellow|slate)\b/.test(name))
const inOrder = (text: string, parts: readonly string[]): boolean => {
  const at = parts.map((part) => text.indexOf(part))
  return at.every((index) => index >= 0) && at.every((index, n) => n === 0 || index > at[n - 1]!)
}
/** The design band's rule on a drawn page: the band, never the old header; ONE pill; at most ONE main; ONE ⋯ after it; no Live part. */
function expectBandRule(html: string, label: string): void {
  const band = bandOf(html)
  expect(band, label).toContain('class="fw-rcf-dband')
  expect(html, label).not.toContain('nds-detailhdr')
  expect((chipsOf(band).match(/class="nds-pill /g) ?? []).length, label).toBe(1)
  expect((band.match(/class="fw-rcf-primary"/g) ?? []).length, label).toBeLessThanOrEqual(1)
  expect((band.match(/aria-haspopup="menu"/g) ?? []).length, label).toBe(1)
  const main = band.indexOf('class="fw-rcf-primary"')
  if (main >= 0) expect(band.indexOf('aria-haspopup="menu"'), label).toBeGreaterThan(main)
  expect(band, label).not.toContain('fw-rcf-live')
  expect(unflagged(chipsOf(band)), label).toEqual([])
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

describe('owr-b-6c — the employee on the design band (row 31)', () => {
  const PAOLO = employeeOf('profile')
  const name = PAOLO.loaded.status === 'ready' ? PAOLO.loaded.value.employee.name : ''

  it('‹ Employees · the name · ONE pill (the lifecycle) · type · site · code · Loan to another line · ONE ⋯', () => {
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

  it('the ⋯: Print badge · Start leaver steps (danger) first, then Change team · the neighbours · the shell\'s Print · Keyboard last', () => {
    const lines = linesOf(bandOf(page(createElement(EmployeeRecordView, { model: PAOLO })).html))
    expect(inOrder(lines.join(' '), ['badge', 'leaver', 'team', 'prev', 'next', 'print', 'keys'])).toBe(true)
    expect(lines.at(-1)).toBe('keys')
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
  it('‹ Payroll export · the month · "v<version>" · ONE pill (its state) · the number · Make correction (latest only) · ONE ⋯', () => {
    const model = exportOf('file')
    const { html, band } = page(createElement(PastExportView, { model }))
    expectBandRule(html, 'export')
    expectBandObject(band, 'export')
    const value = model.loaded.status === 'ready' ? model.loaded.value : null
    expect(band.ref).toBe(`v${value!.revision}`)
    expect(textOf(bandOf(html))).toContain('Payroll export')
    expect(textOf(bandOf(html))).not.toMatch(/ · v\d/) // the version left the title for the ref
  })

  it('a draft: Cancel (danger, held without the right) is the ⋯\'s TOP line, then the shell\'s Print, Keyboard last', () => {
    const model = exportOf('file')
    const value = model.loaded.status === 'ready' ? model.loaded.value : null
    const draft: PastExportModel = { ...model, loaded: { status: 'ready', value: { ...value!, status: 'DRAFT' } } }
    const lines = linesOf(bandOf(page(createElement(PastExportView, { model: draft })).html))
    expect(lines[0]).toBe('cancel')
    expect(lines.slice(-2)).toEqual(['print', 'keys'])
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

  it('its own Print button left (the shell\'s Print in the ⋯ prints the same record); Send back is a ⋯ line, Keyboard last', () => {
    const { html } = page(createElement(TimesheetView, { model: sheetOf('hr') }))
    const band = bandOf(html)
    expect(band.match(/>Print</g) ?? []).toHaveLength(1) // the shell's line only
    const lines = linesOf(band)
    expect(lines.slice(-2)).toEqual(['print', 'keys'])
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
