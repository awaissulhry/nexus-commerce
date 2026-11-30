import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { designScreen as incidentScreen } from './incidents/record/fixtures'
import { IncidentRecordView } from './incidents/record/view/IncidentRecordView'
import type { IncidentRecordModel } from './incidents/view-model'
import { designScreen as riskScreen } from './risk/record/fixtures'
import { RecordView as RiskRecordView } from './risk/record/view/RecordView'
import type { RiskRecordModel } from './risk/view-model'

/**
 * owr-b-6c (BASE; plan § 3 D12; brief owr-b-6 § 5 rows 33, 36; pattern M) — the incident and the risk assessment on the shared record
 * frame's design band (prototype js/ui.js:164-168 bandHTML). Per page: the design band (never the old DetailHeader), parts in order,
 * ONE pill, ONE main, ONE ⋯ after it with each moved button first, the page's own print line (another paper) kept (owr-b-21: no shell
 * Print, no Keyboard line); the page's keys in `band.keys` (no keys line of its own); no Live / as-of word; the band object; every
 * chip the design's flag; no Chat with the office chat panel; every state before the read draws the design band. No thread: no `record`.
 * The harness is owr-b-5a's (finance/invoices/record/band.vitest.test.ts).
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

function page(node: ReactNode, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  let view: ReactNode = createElement(BandSlotContext.Provider, { value: PRINT }, node)
  if (options.panel) view = createElement(ChatPanelContext.Provider, { value: PANEL }, view)
  const html = render(view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
function expectBandRule(html: string, band: RecordBand, label: string): void {
  const drawn = bandOf(html)
  expect(drawn, label).toContain('class="fw-rcf-dband')
  expect(html, label).not.toContain('nds-detailhdr')
  expect((chipsOf(drawn).match(/class="nds-pill /g) ?? []).length, label).toBe(1)
  expect((drawn.match(/class="fw-rcf-primary"/g) ?? []).length, label).toBeLessThanOrEqual(1)
  expect((drawn.match(/aria-haspopup="menu"/g) ?? []).length, label).toBe(1)
  const main = drawn.indexOf('class="fw-rcf-primary"')
  if (main >= 0) expect(drawn.indexOf('aria-haspopup="menu"'), label).toBeGreaterThan(main)
  expect(drawn, label).not.toContain('fw-rcf-live')
  expect(unflaggedOf(chipsOf(drawn)), label).toEqual([])
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const incidentOf = (id: string): IncidentRecordModel => (incidentScreen.cases.find((item) => item.id === id)!.model as unknown as { model: IncidentRecordModel }).model
const riskOf = (id: string): RiskRecordModel => (riskScreen.cases.find((item) => item.id === id)!.model as unknown as { model: RiskRecordModel }).model

describe('owr-b-6c — the incident on the design band (row 33)', () => {
  const REPORT = incidentOf('report')

  it('‹ Incidents · the number · its kind in plain words · ONE pill (its status, today a chip) · an injury · not seen (owr-b-22b: only while true) · Record INAIL filing', () => {
    const { html, band, record } = page(createElement(IncidentRecordView, { model: REPORT }))
    expectBandRule(html, band, 'incident')
    expect(record).toBeUndefined()
    expect(band.ref).toBe('Injury')
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Incidents', 'INC-2026-0012', 'Injury', 'Open', 'Record INAIL filing'])).toBe(true)
    expect(text).not.toContain('INC-2026-0012 · Injury') // the kind left the title
    expect(mainOf(bandOf(html))).toMatch(/^Record INAIL filing/)
    expect(chipsOf(bandOf(html))).toMatch(/class="nds-pill [^"]*fw-band-chip/)
  })

  it('the ⋯: Close incident │ Reopen first (today the other button), Cancel, the machine / request, the anonymised list print (another paper) last', () => {
    const lines = linesOf(bandOf(page(createElement(IncidentRecordView, { model: REPORT })).html))
    expect(lines[0]).toBe('close')
    expect(inOrder(lines.join(' '), ['close', 'cancel', 'print'])).toBe(true)
    expect(lines.filter((line) => line === 'print')).toHaveLength(1) // owr-b-21 (pin moved): its own list print (kept); no shell Print
    expect(lines).not.toContain('keys')
    expect(lines.at(-1)).toBe('print')
    const closed = linesOf(bandOf(page(createElement(IncidentRecordView, { model: incidentOf('closed') })).html))
    expect(closed[0]).toBe('reopen')
  })

  it('its keys go to the frame\'s Keyboard window (`band.keys`: f, ?); `?` and the Actions tab\'s help open it; no keys dialog of its own', () => {
    const { band } = page(createElement(IncidentRecordView, { model: REPORT }))
    expect(band.keys?.map((entry) => entry.keys.join('+'))).toEqual(['f', '?'])
    const view = source('./incidents/record/view/IncidentRecordView.tsx')
    expect(view).toContain('frameDoors.current?.openKeys?.()')
    expect(view).not.toContain('KeysModal')
    expect(source('./incidents/view-model.ts')).not.toMatch(/export interface IncidentRecordModel \{[^}]*keysOpen/)
  })

  it('no Live line (W12): the record model carries no as-of / live', () => {
    const { html } = page(createElement(IncidentRecordView, { model: REPORT }))
    expect(textOf(bandOf(html))).not.toMatch(/\bLive\b|Updated \d/)
    expect(source('./incidents/view-model.ts')).not.toMatch(/export interface IncidentRecordModel \{[^}]*readonly asOf/)
  })

  it('the states before the read draw the same design band (loading, failed, not found)', () => {
    for (const id of ['loading', 'error', 'not-found']) {
      const { html, band } = page(createElement(IncidentRecordView, { model: incidentOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })

  it('with the office chat panel: no Chat, no dock', () => {
    const { html } = page(createElement(IncidentRecordView, { model: REPORT }), { panel: true })
    expect(bandOf(html)).not.toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('class="fw-rcf-dock"')
  })
})

describe('owr-b-6c — the risk assessment on the design band (row 36)', () => {
  const VERSIONS = riskOf('versions')

  it('‹ Risk assessment · the name · ONE pill (the version in force) · a version waiting (a chip) · New DVR version', () => {
    const { html, band, record } = page(createElement(RiskRecordView, { model: VERSIONS }))
    expectBandRule(html, band, 'risk')
    expect(record).toBeUndefined()
    const text = textOf(bandOf(html))
    // owr-b-22b (B2/B3, pin moved): the next review (due soon, not late) left the band for the facts under the tabs.
    expect(inOrder(text, ['Risk assessment', 'waiting for'])).toBe(true)
    expect(text).not.toContain('Next review')
    expect(text).not.toContain('‹ Risk assessment') // the frame draws the chevron; the band says the list's word once
    expect(mainOf(bandOf(html))).toMatch(/^New DVR version/)
  })

  it('the ⋯: Add measure first (today the button beside the main), the frozen PDF, the prints, the facts last (owr-b-21: no Print, no Keyboard line)', () => {
    const lines = linesOf(bandOf(page(createElement(RiskRecordView, { model: VERSIONS })).html))
    expect(inOrder(lines.join(' '), ['measure', 'pdf', 'plan', 'sheets', 'edit'])).toBe(true)
    expect(lines[0]).toBe('measure')
    expect(lines.at(-1)).toBe('edit') // owr-b-21 (pin moved)
  })

  it('its keys go to the frame\'s Keyboard window (c, J K, ⌘S; Esc is the frame\'s); `?` and the plan\'s help open it; no keys dialog on the record', () => {
    const { band } = page(createElement(RiskRecordView, { model: VERSIONS }))
    expect(band.keys?.map((entry) => entry.keys.join('+'))).toEqual(['c', 'J+K', '⌘+S'])
    const view = source('./risk/record/view/RecordView.tsx')
    expect(view).toContain('frameDoors.current?.openKeys?.()')
    expect(view).not.toContain('KeysModal')
    expect(view).not.toContain('AsOf')
  })

  it('the states before the read draw the same design band (loading, failed, not found, no right)', () => {
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      const { html, band } = page(createElement(RiskRecordView, { model: riskOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-6c — pattern M: the plant pages on the shared frame, the area\'s own frame gone', () => {
  it('both views import the shared RecordFrame; plant/_shared/parts.tsx has no RecordFrame of its own, no DetailHeader', () => {
    for (const path of ['./incidents/record/view/IncidentRecordView.tsx', './risk/record/view/RecordView.tsx']) expect(source(path), path).toContain("_shared/record-frame/RecordFrame'")
    const parts = source('./_shared/parts.tsx')
    expect(parts).not.toMatch(/export function RecordFrame\b/)
    expect(parts).not.toMatch(/export interface RecordFrameProps\b/)
    expect(parts).not.toContain('DetailHeader')
    // owr-b-19 (19.1, pin moved): the doors and the pre-read are the ONE pattern-M parts (_shared/record-frame/pattern-m.tsx); Plant keeps its look.
    expect(parts).not.toMatch(/export function (FrameDoors|PlantWaiting)\b/)
    expect(parts).toContain("export const PLANT_WAITING: WaitingLook = { ns: 'plant', keys: 'loaded', wrap: 'fw-pl', hint: 'fw-pl-hint', stack: 'fw-pl-stack tight' }")
    for (const path of ['./incidents/record/view/IncidentRecordView.tsx', './risk/record/view/RecordView.tsx']) expect(source(path), path).toMatch(/import \{ FrameDoors[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/_shared\/record-frame\/pattern-m'/)
    const css = source('./_shared/plant.css')
    expect(css).not.toContain('.fw-pl-band')
    expect(css).not.toContain('.fw-pl-meta')
    expect(source('./risk/risk.css')).not.toContain('.fw-rk-record-band')
  })

  it('the chips take the ONE flag class (band-chip.ts chipClassOf), never band-flags', () => {
    for (const path of ['./incidents/view/parts.tsx', './incidents/record/view/IncidentRecordView.tsx', './risk/view/parts.tsx', './risk/record/view/RecordView.tsx']) {
      expect(source(path), path).toContain("_shared/record-frame/band-chip'")
      expect(source(path), path).not.toContain('band-flags')
    }
  })
})

/** The DS pills and tags among the band's chips: the ONE status + its flags (owr-b-22b B2: at most 3 in all). */
const flagsOf = (html: string): number => chipClassesOf(chipsOf(bandOf(html))).length
/** The record's body (from the frame's body on): where the facts that left the band now stand. */
const bodyOf = (html: string): string => textOf(html.slice(html.indexOf('class="fw-rcf-body"')))

describe('owr-b-22b — the band diet (brief owr-b-22 B1–B6): ONE pill + at most 2 STATE flags; every other part in the body', () => {
  it('incident: the pill + an injury\'s severity (first aid │ lost days) + Not seen, only while true; the site and "Seen by safety" left for the Report tab', () => {
    const report = page(createElement(IncidentRecordView, { model: incidentOf('report') })).html
    const chips = textOf(chipsOf(bandOf(report)))
    expect(flagsOf(report)).toBeLessThanOrEqual(3)
    expect(chips).toContain('Lost days')
    expect(chips).not.toContain('Stabilimento Demo Nord')
    expect(chips).not.toContain('Seen by safety')
    const body = bodyOf(report)
    expect(body).toContain('Stabilimento Demo Nord') // Where, the site as its hint
    expect(body).toContain('Seen by safety')
    expect(body).toContain('Severity')
    // A hazard sent without a name: no injury to flag, not seen yet → the pill + Not seen; "To assess" stays in the Report's facts.
    const anonymous = page(createElement(IncidentRecordView, { model: incidentOf('anonymous') })).html
    expect(flagsOf(anonymous)).toBe(2)
    expect(textOf(chipsOf(bandOf(anonymous)))).toContain('Not seen by safety yet')
    expect(textOf(chipsOf(bandOf(anonymous)))).not.toContain('To assess')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/plant-incidents.json`, import.meta.url), 'utf8')) as { record: Record<string, unknown> }
      expect(words.record.seenAt, locale).toBeUndefined() // only the band's "Seen by safety <when>" chip read it
    }
  })

  it('risk: the pill + a version waiting + the next review only once overdue; the site and the next review in the facts under the tabs', () => {
    const VERSIONS = riskOf('versions')
    const html = page(createElement(RiskRecordView, { model: VERSIONS })).html
    expect(flagsOf(html)).toBe(2) // the version in force + the version waiting
    const value = (VERSIONS.record as { value: { assessment: { site: { name: string } } } }).value
    expect(textOf(chipsOf(bandOf(html)))).not.toContain(value.assessment.site.name)
    const body = bodyOf(html)
    expect(body).toContain('Next review')
    expect(body).toContain(value.assessment.site.name)
    // Overdue: the next review joins the band as the late flag (danger), still at most 2 flags.
    const record = VERSIONS.record as { value: { assessment: Record<string, unknown> } }
    const late = { ...VERSIONS, record: { ...record, value: { ...record.value, assessment: { ...record.value.assessment, reviewState: 'OVERDUE' } } } } as unknown as RiskRecordModel
    const overdue = page(createElement(RiskRecordView, { model: late })).html
    expect(flagsOf(overdue)).toBe(3)
    expect(textOf(chipsOf(bandOf(overdue)))).toContain('Next review')
    expect(chipsOf(bandOf(overdue))).toContain('fw-band-chip is-red')
    expect(source('./risk/record/view/RecordView.tsx')).toContain("const reviewLate = a.reviewState === 'OVERDUE'")
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-24 (1)): the risk assessment fits 3 phone rows while a version waits (B5)', () => {
  it('28.2d: the pill says the short "vN in force" (the page\'s measure.versionInForce); the certain date stays in the Versions tab', () => {
    const VERSIONS = riskOf('versions')
    const html = page(createElement(RiskRecordView, { model: VERSIONS })).html
    const value = (VERSIONS.record as unknown as { value: { versions: readonly { versionNo: number; inForce: boolean; status: string; missing: readonly unknown[] }[] } }).value
    const inForce = value.versions.find((version) => version.inForce)!
    const waiting = value.versions.find((version) => version.status === 'AWAITING_SIGNATURES')!
    const pill = `v${inForce.versionNo} in force`
    const flag = `v${waiting.versionNo} waiting for ${waiting.missing.length} signatures`
    const chips = textOf(chipsOf(bandOf(html))).replace(/\s+/g, ' ')
    expect(chips).toContain(pill)
    expect(chips).toContain(flag)
    expect(chips).not.toMatch(/certain date/i)
    expect(flagsOf(html)).toBe(2)
    // The phone's chips row (≈ 310 px; a flag ≈ 6.6 px a letter + 18, gaps 6): both chips on ONE row → back + title · chips · acts = 3.
    expect((pill.length + flag.length) * 6.6 + 2 * 18 + 6).toBeLessThanOrEqual(310)
    expect(bodyOf(html)).toContain('Certain date') // the Versions tab says each version's certain date
    expect(source('./risk/record/view/RecordView.tsx')).toContain('status: <InForcePill version={inForce} flag short />,')
    // The list and the version window keep the long pill (no `short`).
    expect(source('./risk/view/RiskPageView.tsx')).toContain('<InForcePill version={siteAssessment.inForce} />')
    expect(source('./risk/view/Sections.tsx')).toContain('<InForcePill version={data.inForce} />')
  })
})
