import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../lib/i18n/messages'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, brokenRulesOf, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { QUALITY_WAITING, QualityMessages } from './_shared/parts'
import { RecordWaiting } from '../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M part
import { designScreen as capaScreen } from './capa/record/fixtures'
import { designScreen as complaintScreen } from './complaints/record/fixtures'
import { designScreen as ncrScreen } from './ncr/record/fixtures'
import { designScreen as inspectionScreen } from './inspections/record/fixtures'
import { designScreen as incomingScreen } from './inspections/incoming/fixtures'
import { designScreen as inlineScreen } from './inspections/inline/fixtures'
import { designScreen as planScreen } from './plans/record/fixtures'

/**
 * owr-b-6b (plan § 3 D12; brief owr-b-6 § 4 rows 16–22, § 1 R1–R11, § 6) — the record bands of Quality on the design band (prototype
 * js/ui.js:164-168 bandHTML): ‹ back · title · ref · ONE pill · the chips (each the design's outlined flag, band-chip.ts) · ONE main · ONE
 * ⋯ after it (the page's lines only — owr-b-21: no Print, no Keyboard line; no lines, no ⋯). No Live word, no picture, no People, no
 * Chat of its own; a page with a thread names its record (with the office chat panel its band draws no Chat). The final, incoming and
 * inline inspection and the inspection plan moved off the quality frame onto the shared one (pattern M).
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
  // (`items ?? []`: the office shell around a design case draws menus of its own.)
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items?: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        (items ?? []).filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})
// owr-b-21 (pin moved): every record frame here reads the office shell's slot as it is now — no Print in it.
vi.mock('../../shell/office/band-slot', async (original) => {
  const actual = await original<typeof import('../../shell/office/band-slot')>()
  const slot = { element: null, claim: () => () => undefined }
  return { ...actual, useBandSlot: () => slot }
})

interface Screen {
  readonly view: ComponentType<{ model: never }>
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
const screenOf = (screen: unknown): Screen => screen as Screen
function draw(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  seen.bands.length = 0
  seen.records.length = 0
  const view = createElement(screen.view, { model: found.model as never })
  const html = render(options.panel ? createElement(ChatPanelContext.Provider, { value: PANEL }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

interface Page {
  readonly name: string
  readonly screen: Screen
  /** A read case (the band at work). */
  readonly ready: string
  /** The states before the read the fixtures draw. */
  readonly states: readonly string[]
  /** The thread's record type (pages with a thread), drawn with the case that has the thread. */
  readonly record?: { readonly type: string; readonly id: string }
  readonly view: string
}
const PAGES: readonly Page[] = [
  { name: 'CAPA', screen: screenOf(capaScreen), ready: 'thread-docked', states: ['loading', 'not-found', 'error', 'no-permission'], record: { type: 'Capa', id: 'thread-docked' }, view: './capa/record/view/CapaRecordView.tsx' },
  { name: 'complaint', screen: screenOf(complaintScreen), ready: 'thread-docked', states: ['loading', 'not-found', 'no-permission'], record: { type: 'Complaint', id: 'thread-docked' }, view: './complaints/record/view/ComplaintRecordView.tsx' },
  { name: 'NCR', screen: screenOf(ncrScreen), ready: 'thread-docked', states: ['loading', 'error', 'not-found', 'no-permission'], record: { type: 'Nonconformance', id: 'thread-docked' }, view: './ncr/record/view/NcrRecordView.tsx' },
  { name: 'final inspection', screen: screenOf(inspectionScreen), ready: 'open-ready', states: ['no-permission', 'loading', 'not-found', 'error'], view: './inspections/record/view/InspectionRecordView.tsx' },
  { name: 'incoming inspection', screen: screenOf(incomingScreen), ready: 'units', states: [], view: './inspections/incoming/view/IncomingRecordView.tsx' },
  { name: 'inline inspection', screen: screenOf(inlineScreen), ready: 'first-piece', states: [], view: './inspections/inline/view/InlineRecordView.tsx' },
  { name: 'quality plan', screen: screenOf(planScreen), ready: 'checks', states: ['no-permission', 'loading', 'not-found', 'error'], view: './plans/record/view/PlanRecordView.tsx' },
]

describe('owr-b-6b — every Quality record band keeps the design band rule', () => {
  for (const page of PAGES) {
    it(`${page.name}: design band, ONE pill, ONE main, at most ONE ⋯ after it (no Print, no Keyboard line), flags only, no Live`, () => {
      const { html } = draw(page.screen, page.ready)
      expect(brokenRulesOf(html), page.name).toEqual([])
    })

    it(`${page.name}: the band object — design, no Chat of its own, no picture, no People`, () => {
      const { band } = draw(page.screen, page.ready)
      expect(band.design).toBe(true)
      expect(band.chatInBand).toBeUndefined()
      expect(band.picture).toBeUndefined()
      expect(band.people).toBeUndefined()
      expect(band.doorsOnPage).toBeUndefined()
      expect(band.noMore).toBeUndefined()
    })

    if (page.states.length > 0)
      it(`${page.name}: every state before the read draws the same design band (it never jumps)`, () => {
        for (const id of page.states) {
          const { html, band } = draw(page.screen, id)
          expect(band.design, id).toBe(true)
          expect(html, id).toContain('class="fw-rcf-dband"')
          expect(fromBand(html), id).not.toContain('nds-detailhdr')
        }
      })

    const record = page.record
    if (record)
      it(`${page.name}: names its record (${record.type}); with the office chat panel its band draws no Chat`, () => {
        const { record: named } = draw(page.screen, record.id)
        expect(named).toMatchObject({ type: record.type })
        expect(typeof (named as { id?: unknown }).id).toBe('string')
        expect(brokenRulesOf(draw(page.screen, record.id, { panel: true }).html, { panel: true })).toEqual([])
        expect(source(page.view)).toMatch(new RegExp(`record=\\{thread \\? \\{ type: '${record.type}', id: `))
      })
    else
      it(`${page.name}: no thread — it names no record`, () => {
        expect(draw(page.screen, page.ready).record).toBeUndefined()
      })
  }
})

describe('owr-b-6b — the title is the number, its sub-part the ref (R2); the freshness left the band and its model (R4)', () => {
  it('CAPA: number · its title as the ref · ONE stage pill (+ its state flags, owr-b-22b); ⋯ Move to a stage · 8D report · Keep · Copy · Cancel', () => {
    const { html, band } = draw(screenOf(capaScreen), 'thread-docked')
    const text = textOf(bandOf(html))
    expect(typeof band.title).toBe('string')
    expect(typeof band.ref).toBe('string')
    expect(inOrder(text, [band.title as string, band.ref as string])).toBe(true)
    expect(linesOf(bandOf(html))).toEqual(['stage', 'report', 'keep', 'copy', 'cancel']) // owr-b-21 (pin moved): no Print, no Keyboard line
    expect(mainOf(bandOf(html))).toMatch(/^Move to /)
    expect(source('./capa/record/view-model.ts')).not.toMatch(/readonly asOf:/)
    expect(source('./capa/record/view/CapaRecordView.tsx')).not.toContain('Freshness')
  })

  it('complaint: ONE main — the step; Create NCR is the ⋯ TOP line (R6); a closed complaint has neither', () => {
    const band = bandOf(draw(screenOf(complaintScreen), 'thread-docked').html)
    expect(linesOf(band)[0]).toBe('createNcr')
    expect(mainOf(band)).not.toContain('Create NCR')
    expect(mainOf(band)).not.toBe('')
    const closed = bandOf(draw(screenOf(complaintScreen), 'closed').html)
    expect(linesOf(closed)).not.toContain('createNcr')
    expect(closed).not.toContain('class="fw-rcf-primary"')
    expect(source('./complaints/record/view-model.ts')).not.toMatch(/readonly (asOf|live):/)
  })

  it('NCR: number · title · stage pill (owr-b-22b: + Critical / containment overdue only; the source, site, PPE and CAPA in the body); ⋯ starts Copy · Escalate · report · Keep', () => {
    const { html, band } = draw(screenOf(ncrScreen), 'thread-docked')
    expect(typeof band.ref).toBe('string')
    expect(linesOf(bandOf(html)).slice(0, 4)).toEqual(['copy', 'escalate', 'report', 'keepReport'])
    expect(source('./ncr/record/view-model.ts')).not.toMatch(/readonly asOf:/)
  })

  // owr-b-28 (28.2b; pin moved): the number is the title, "Final inspection" its plain line (was the title "Final inspection <label>").
  it('final inspection: "<label>" the title, "Final inspection" the ref, Sign result… the main, its keys in the band (no keys line of its own)', () => {
    const { html, band } = draw(screenOf(inspectionScreen), 'open-ready')
    const lines = linesOf(bandOf(html))
    expect(band.title).toBe(modelOf(screenOf(inspectionScreen), 'open-ready').model.read.inspection.label)
    expect(band.ref).toBe('Final inspection')
    expect(mainOf(bandOf(html))).toMatch(/^Sign result/)
    expect(inOrder(lines.join(' '), ['assign', 'hold', 'ncr', 'cancel', 'copy'])).toBe(true)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    expect(band.keys?.map((entry) => entry.keys.join('+'))).toEqual(['s', '⌘+↵', 'Tab'])
    // owr-b-22b (B2, pin moved): ONE pill and at most 2 state flags — the work order, batch, style, assigned and due left for the body.
    expect(chipsOf(bandOf(html)).match(/class="nds-pill /g)).toHaveLength(1)
    expect(chipClassesOf(chipsOf(bandOf(html))).length).toBeLessThanOrEqual(3)
    const view = source('./inspections/record/view/InspectionRecordView.tsx')
    expect(view).not.toContain("kind: 'shortcuts'")
    expect(view).not.toContain('function RecordKeys')
    expect(source('./inspections/model.ts')).not.toMatch(/RecordDialog =[\s\S]*?\| \{ kind: 'shortcuts' \}[\s\S]*?export interface PlanDraft/)
  })

  it('incoming inspection: no main (the hold stays in the body); owr-b-21: no ⋯ (it held only Print and the Keyboard line)', () => {
    const band = bandOf(draw(screenOf(incomingScreen), 'units').html)
    expect(textOf(band)).toMatch(/Incoming inspection /)
    expect(mainOf(band)).toBe('')
    expect(linesOf(band)).toEqual([])
    expect(band).not.toContain('aria-haspopup="menu"')
  })

  it('inline inspection: what was checked is the title ("First piece"), where it is the ref', () => {
    const { band } = draw(screenOf(inlineScreen), 'first-piece')
    expect(band.title).toBe('First piece')
    expect(typeof band.ref).toBe('string')
    expect(linesOf(bandOf(draw(screenOf(inlineScreen), 'first-piece').html))).toEqual([]) // owr-b-21 (pin moved): no Print, no Keyboard line
  })

  it('quality plan: code · name, its save words in `save`, its own checklist paper the first line; Start version N+1 out while it is the main', () => {
    const { html, band } = draw(screenOf(planScreen), 'checks')
    expect(typeof band.ref).toBe('string')
    expect(band.save).toBeTruthy()
    expect(linesOf(bandOf(html))[0]).toBe('checklist')
    const approved = bandOf(draw(screenOf(planScreen), 'approved').html)
    expect(mainOf(approved)).toMatch(/^Start version/)
    expect(linesOf(approved)).not.toContain('newVersion')
    expect(source('./plans/plans.css')).not.toMatch(/fw-qp-band-status|fw-qp-meta/)
  })
})

describe('owr-b-6b — pattern M: the quality frame is gone, every moved page is on the shared record frame', () => {
  const moved = [
    './inspections/record/view/InspectionRecordView.tsx',
    './inspections/incoming/view/IncomingRecordView.tsx',
    './inspections/inline/view/InlineRecordView.tsx',
    './plans/record/view/PlanRecordView.tsx',
    '../compliance/declarations/view/RecordView.tsx',
    '../compliance/labels/record/view/LabelRecordView.tsx',
    '../compliance/register/depth/recall/view/RecallBuilderView.tsx',
  ]
  it('each moved view imports the shared RecordFrame and no local frame', () => {
    for (const path of moved) {
      const view = source(path)
      expect(view, path).toMatch(/_shared\/record-frame\/RecordFrame'/)
      expect(view, path).not.toMatch(/\bRecordFrame\b[^\n]*from '[^']*quality\/_shared\/parts'|\bRecordFrame\b[^\n]*from '\.\.\/\.\.\/\.\.\/_shared\/parts'/)
    }
  })

  it('the local RecordFrame, its DetailHeader and its CSS are gone', () => {
    const parts = source('./_shared/parts.tsx')
    expect(parts).not.toContain('export function RecordFrame')
    expect(parts).not.toContain('DetailHeader')
    expect(source('./_shared/quality.css')).not.toMatch(/\.fw-q-record \{|\.fw-q-band \{|\.fw-q-record-body|\.fw-q-record-main/)
  })

  it('the states before the read of the incoming and inline inspection draw the design band too (the containers wrap them)', () => {
    for (const problem of [null, 'problem.notFound', 'problem.forbidden', 'problem.unavailable']) {
      seen.bands.length = 0
      const html = render(createElement(QualityMessages, null, createElement(RecordWaiting, { look: QUALITY_WAITING, recordType: 'IncomingInspection', back: { href: '/w/DEMO/quality/inspections?kind=incoming', label: 'Inspections' }, problem })))
      expect((seen.bands.at(-1) as RecordBand).design, String(problem)).toBe(true)
      expect(html).toContain('class="fw-rcf-dband"')
      expect(fromBand(html)).not.toContain('nds-detailhdr')
    }
    for (const path of ['./inspections/record/InspectionRecord.tsx', './inspections/incoming/IncomingRecord.tsx', './inspections/inline/InlineRecord.tsx']) {
      const container = source(path)
      expect(container, path).toContain('<RecordWaiting look={QUALITY_WAITING} recordType=') // owr-b-19 (19.1, pin moved): the shared part, Quality's look
      expect(container, path).not.toMatch(/return <RecordProblem|return <RecordSkeleton/)
    }
  })

  it("the inspection's keys are plain labels in both languages (the key is drawn by the Keyboard window)", () => {
    for (const locale of ['en', 'it'] as const) {
      const quality = CATALOGUE[locale].quality!
      for (const key of ['keys.sign', 'keys.save', 'keys.tabs']) {
        expect(quality[key], `${locale} ${key}`).toBeTruthy()
        expect(quality[key], `${locale} ${key}`).not.toMatch(/—|⋯/)
      }
    }
  })
})

// ---- owr-b-22b (brief owr-b-22 B1–B6, the band diet; the Owner-approved work order band): ONE status + at most 2 STATE flags, each only
// while it is true; every other chip, plain word or link left the band for the page body (the first tab's facts); ref = ONE short line.
/** The page after the design band: the record's body (its tabs and the first tab's facts). */
const bodyOf = (html: string): string => fromBand(html).slice(bandOf(html).length)
/** A design case's model, to read the facts the band and the body draw (the complaint's case holds `record`; the inspections' and the
 * plan's hold the view's model under `model`). */
const modelOf = (screen: Screen, id: string): any => screen.cases.find((item) => item.id === id)!.model
const chipWords = (html: string): string => textOf(chipsOf(bandOf(html)))
const word = (locale: 'en' | 'it', namespace: string, key: string): string | undefined => CATALOGUE[locale][namespace]?.[key]

describe('owr-b-22b — the band diet: ONE status + at most 2 state flags; the rest in the body', () => {
  for (const page of PAGES)
    it(`${page.name}: at most 3 DS pills / tags in the chips (ONE pill + 2 flags)`, () => {
      const { html } = draw(page.screen, page.ready)
      expect(chipClassesOf(chipsOf(bandOf(html))).length, page.name).toBeLessThanOrEqual(3)
      expect(chipsOf(bandOf(html)).match(/class="nds-pill /g) ?? [], page.name).toHaveLength(1)
    })

  it('CAPA: the stage, then late (only once late) and High (only when high); type, customer, owner and due day in the Problem tab', () => {
    const { html } = draw(screenOf(capaScreen), 'thread-docked')
    const chips = chipWords(html)
    expect(chips).toMatch(/\d+ days? late/)
    expect(chips).toContain('High')
    expect(chips).not.toMatch(/\b8D\b|For |Internal|Owner|Due /)
    expect(chipWords(draw(screenOf(capaScreen), 'closed').html)).not.toMatch(/late/)
    // read mode (the sales role may not edit): the head facts say every part that left
    const body = textOf(bodyOf(draw(screenOf(capaScreen), 'problem-read-only').html))
    for (const words of ['Type', '8D', 'Owner', 'Due', 'Priority', 'Customer']) expect(body, words).toContain(words)
    // an internal CAPA: "Internal" left the band; the Problem tab says it (read: the Customer fact; editing: "No customer (internal)")
    expect(chipWords(draw(screenOf(capaScreen), 'thread-internal').html)).not.toContain('Internal')
    expect(textOf(bodyOf(draw(screenOf(capaScreen), 'thread-internal').html))).toContain('No customer (internal)')
    expect(source('./capa/record/view/ProblemTab.tsx')).toContain(": t('row.internal') },")
    const view = source('./capa/record/view/CapaRecordView.tsx')
    expect(view).toContain("{capa.priority === 'HIGH' && <PriorityTag priority={capa.priority} flag />}")
    expect(view).toContain("{late?.key === 'due.late' && (")
    expect(view).not.toMatch(/<TypeTag|band\.(for|internal|owner|due)'/)
    const tab = source('./capa/record/view/ProblemTab.tsx')
    expect(tab).toContain("{ label: t('new.type'), value: t(`type.${capa.type}`) },")
    expect(tab).toContain("<Field label={t('new.type')}>")
  })

  it('complaint: ref = the customer (B4: the summary left for the body); Safety and an overdue answer are its only flags', () => {
    const { html, band } = draw(screenOf(complaintScreen), 'thread-docked')
    const complaint = modelOf(screenOf(complaintScreen), 'thread-docked').record.complaint
    expect(band.ref).toBe(complaint.party.legalName)
    expect(textOf(bandOf(html))).not.toContain(complaint.summary)
    const chips = chipWords(html)
    expect(chips).toContain('Safety')
    expect(chips).not.toContain(complaint.party.legalName)
    if (complaint.customerRef) expect(chips).not.toContain(complaint.customerRef)
    const body = textOf(bodyOf(html))
    expect(body).toContain(complaint.description)
    expect(body).toContain(complaint.party.legalName)
    // a Function complaint whose answer is overdue: the overdue flag, no category flag (the aside says the category)
    const late = draw(screenOf(complaintScreen), 'investigating').html
    expect(chipWords(late)).toMatch(/\d+ days? overdue/)
    expect(chipWords(late)).not.toContain('Function')
    expect(textOf(bodyOf(late))).toContain('Function')
    expect(chipClassesOf(chipsOf(bandOf(late))).length).toBeLessThanOrEqual(3)
    expect(source('./complaints/record/view/ComplaintRecordView.tsx')).toContain("{complaint.category === 'SAFETY' && <CategoryTag category={complaint.category} flag />}")
  })

  it('NCR: a Major one at Contained shows only its stage; a Critical one its Critical flag; the source and the site lead "What it is about"', () => {
    const { html } = draw(screenOf(ncrScreen), 'thread-docked')
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    expect(chipWords(html)).not.toMatch(/Major|Inspection|PPE|CAPA/)
    expect(textOf(bodyOf(html))).toContain('Source')
    const critical = draw(screenOf(ncrScreen), 'concession-critical').html
    expect(chipWords(critical)).toContain('Critical')
    expect(chipClassesOf(chipsOf(bandOf(critical))).length).toBeLessThanOrEqual(3)
    const view = source('./ncr/record/view/NcrRecordView.tsx')
    expect(view).toContain("{ncr.severity === 'CRITICAL' && <SeverityTag severity={ncr.severity} flag />}")
    expect(view).toMatch(/const containmentLate = ncr\.stage === 'OPEN' && !!ncr\.containmentDueAt/)
    expect(view).not.toMatch(/band\.(from|ppe|capa)'/)
    const tab = source('./ncr/record/view/ProblemTab.tsx')
    expect(tab).toContain("label: t('col.source'),")
    expect(tab).toContain("label: t('col.site'), value: `${model.site.code} · ${model.site.name}`")
    expect(tab).toContain("value: record.capaRecord ? <Link") // the CAPA stays in the aside
    expect(tab).toContain("hint: ncr.style?.ppe ? r('fact.ppe') : undefined") // PPE stays the style's hint
  })

  it('final inspection: Amended and Overdue are its only flags; the work order, batch, style, assigned and due in "Result now"', () => {
    const overdue = draw(screenOf(inspectionScreen), 'w2b-due-overdue').html
    expect(chipWords(overdue)).toContain('Overdue')
    expect(chipWords(overdue)).not.toMatch(/overdue since/)
    expect(textOf(bodyOf(overdue))).toMatch(/overdue since/)
    const { html } = draw(screenOf(inspectionScreen), 'open-ready')
    const read = modelOf(screenOf(inspectionScreen), 'open-ready').model.read
    expect(chipWords(html)).not.toContain(read.workOrder.number)
    expect(textOf(bodyOf(html))).toContain(read.workOrder.number)
    if (read.workOrder.batchNumber) expect(chipWords(html)).not.toContain(read.workOrder.batchNumber)
    const view = source('./inspections/record/view/InspectionRecordView.tsx')
    expect(view).toContain("{inspection.overridden && <p className=\"fw-q-hint\">{t('record.overridden')}</p>}")
    expect(view).toContain("{ label: t('col.workOrder'), value: read.workOrder.batchNumber ?")
    expect(view).toContain("[{ label: t('col.assigned'), value: t(assigned.key, assigned.params) }]")
  })

  it('incoming inspection: Amended is its only flag; the lot, material, supplier and plan in "What is inspected" (the workshop added)', () => {
    const { html } = draw(screenOf(incomingScreen), 'units')
    const read = modelOf(screenOf(incomingScreen), 'units').model.read
    const chips = chipWords(html)
    expect(chips).not.toContain(read.lot.code)
    expect(chips).not.toContain(read.lot.item.name)
    if (read.lot.supplier) expect(chips).not.toContain(read.lot.supplier.name)
    const body = textOf(bodyOf(html))
    expect(body).toContain(read.lot.code)
    expect(body).toContain(read.lot.item.name)
    expect(source('./inspections/incoming/view/IncomingRecordView.tsx')).toContain("[{ label: td('col.subject'), value: td('incoming.workshopOf', {")
  })

  it('inline inspection: Amended and Holds the run are its only flags; the line, operation and bundle in "What was checked"', () => {
    const { html } = draw(screenOf(inlineScreen), 'first-piece')
    const check = modelOf(screenOf(inlineScreen), 'first-piece').model.read
    expect(chipWords(html).includes('Holds the run')).toBe(!!check.holdsRun)
    if (check.line) expect(textOf(bodyOf(html))).toContain(`${check.line.code} · ${check.line.name}`)
    if (check.bundle) {
      expect(chipWords(html)).not.toContain(check.bundle.code)
      expect(textOf(bodyOf(html))).toContain(check.bundle.code)
    }
    if (check.operation) {
      expect(chipWords(html)).not.toContain(check.operation.name)
      expect(textOf(bodyOf(html))).toContain(`${check.operation.seq} · ${check.operation.name}`)
    }
  })

  it('quality plan: its waiting and the version on screen (only when it is not the plan\'s state, in the list\'s short words) are its flags; stage, owner and version in the Checks side', () => {
    // 'checks': an approved plan whose v2 draft waits (Approved · Waiting approval · v2 draft); 'approved': v1 in force, no flag
    expect(chipWords(draw(screenOf(planScreen), 'checks').html)).toMatch(/Waiting approval.*v2 draft/)
    for (const id of ['checks', 'approved']) {
      const { html } = draw(screenOf(planScreen), id)
      const record = modelOf(screenOf(planScreen), id).model.record.value
      const chips = chipWords(html)
      expect(chips.includes(`v${record.current.number} draft`), id).toBe(record.current.status !== record.plan.status)
      expect(chips, id).not.toContain('Showing v')
      const stage = word('en', 'quality-plans', `stage.${record.plan.stage}`)!
      expect(chips, id).not.toContain(stage)
      expect(chips, id).not.toContain('Owner')
      const body = textOf(bodyOf(html))
      expect(body, id).toContain(stage)
      expect(body, id).toContain(record.plan.owner?.name ?? 'No owner')
      expect(body, id).toContain(`Showing v${record.current.number}`)
    }
  })

  it('the words only the old chips read are gone, in en AND it', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['band.for', 'band.internal', 'band.owner', 'band.due']) expect(word(locale, 'quality-capa', key), `${locale} ${key}`).toBeUndefined()
      for (const key of ['band.from', 'band.ppe', 'band.capa']) expect(word(locale, 'ncr-record', key), `${locale} ${key}`).toBeUndefined()
      for (const key of ['inline.operation', 'inline.bundle']) expect(word(locale, 'inspections-depth', key), `${locale} ${key}`).toBeUndefined()
      expect(word(locale, 'quality-plans', 'record.owner'), `${locale} record.owner`).toBeUndefined()
      // the words the body now reads exist in both languages
      expect(word(locale, 'quality-capa', 'new.type'), locale).toBeTruthy()
      expect(word(locale, 'ncr', 'col.source'), locale).toBeTruthy()
      expect(word(locale, 'quality', 'evidence.operation'), locale).toBeTruthy()
      expect(word(locale, 'inspections-depth', 'new.inline.bundle'), locale).toBeTruthy()
      expect(word(locale, 'quality-plans', 'col.version'), locale).toBeTruthy()
    }
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-20): the final inspection fits 3 phone rows (B5)', () => {
  it('28.2b: the number alone is the title (it fits beside "‹ Inspections"), the kind is the ONE plain line; "Final inspection <label>" stays the thread\'s name', () => {
    for (const id of ['open-ready', 'w2b-due-overdue']) {
      const { html, band } = draw(screenOf(inspectionScreen), id)
      const label = modelOf(screenOf(inspectionScreen), id).model.read.inspection.label as string
      expect(band.title, id).toBe(label)
      expect(band.ref, id).toBe(word('en', 'quality', 'record.kind'))
      const drawn = bandOf(html)
      expect(textOf(drawn.slice(0, drawn.indexOf('class="fw-rcf-dref"'))), id).not.toContain('Final inspection')
      expect(textOf(drawn.slice(drawn.indexOf('class="fw-rcf-dref"'), drawn.indexOf('class="fw-rcf-dchips"'))), id).toContain('Final inspection')
    }
    expect(word('en', 'quality', 'record.kind')).toBe('Final inspection')
    expect(word('it', 'quality', 'record.kind')).toBe('Ispezione finale')
    const view = source('./inspections/record/view/InspectionRecordView.tsx')
    expect(view).toContain("threadLabel={t('record.title', { label: inspection.label })}")
    expect(view).toContain("title: inspection.label,\n        ref: t('record.kind'),")
  })
})
