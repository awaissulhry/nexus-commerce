import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { designScreen as incidentScreen } from './incidents/record/fixtures'
import { IncidentRecordView } from './incidents/record/view/IncidentRecordView'
import type { IncidentRecordModel } from './incidents/view-model'
import { designScreen as riskScreen } from './risk/record/fixtures'
import { RecordView as RiskRecordView } from './risk/record/view/RecordView'
import type { RiskRecordModel } from './risk/view-model'

/**
 * owr-b-6c (BASE; plan § 3 D12; brief owr-b-6 § 5 rows 33, 36; pattern M) — the incident and the risk assessment on the shared record
 * frame's design band (prototype js/ui.js:164-168 bandHTML). Per page: the design band (never the old DetailHeader), parts in order,
 * ONE pill, ONE main, ONE ⋯ after it with each moved button first, the page's own print line (another paper) kept, the shell's Print
 * and the Keyboard line last; the page's keys in `band.keys` (no keys line of its own); no Live / as-of word; the band object; every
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

const PRINT: BandSlot = { element: null, print: { href: '/w/DEMO/plant/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' }

function page(node: ReactNode, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  let view: ReactNode = createElement(BandSlotContext.Provider, { value: PRINT }, node)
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
  expect(unflagged(chipsOf(drawn)), label).toEqual([])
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

  it('‹ Incidents · the number · its kind in plain words · ONE pill (its status, today a chip) · severity · site · seen · Record INAIL filing', () => {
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

  it('the ⋯: Close incident │ Reopen first (today the other button), Cancel, the machine / request, the anonymised list print (another paper), Print, Keyboard', () => {
    const lines = linesOf(bandOf(page(createElement(IncidentRecordView, { model: REPORT })).html))
    expect(lines[0]).toBe('close')
    expect(inOrder(lines.join(' '), ['close', 'cancel', 'print', 'keys'])).toBe(true)
    expect(lines.filter((line) => line === 'print')).toHaveLength(2) // its own list print (kept) + the shell's Print of the record
    expect(lines.at(-1)).toBe('keys')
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

  it('‹ Risk assessment · the name · ONE pill (the version in force) · site · a version waiting (a chip) · next review · New DVR version', () => {
    const { html, band, record } = page(createElement(RiskRecordView, { model: VERSIONS }))
    expectBandRule(html, band, 'risk')
    expect(record).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Risk assessment', 'Next review'])).toBe(true)
    expect(text).not.toContain('‹ Risk assessment') // the frame draws the chevron; the band says the list's word once
    expect(mainOf(bandOf(html))).toMatch(/^New DVR version/)
  })

  it('the ⋯: Add measure first (today the button beside the main), the frozen PDF, the prints, the facts; Print; Keyboard last', () => {
    const lines = linesOf(bandOf(page(createElement(RiskRecordView, { model: VERSIONS })).html))
    expect(inOrder(lines.join(' '), ['measure', 'pdf', 'plan', 'sheets', 'edit', 'print', 'keys'])).toBe(true)
    expect(lines[0]).toBe('measure')
    expect(lines.at(-1)).toBe('keys')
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
