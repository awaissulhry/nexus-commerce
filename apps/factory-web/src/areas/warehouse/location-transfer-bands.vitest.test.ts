import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { designScreen as locationScreen } from './locations/record/fixtures'
import { LocationRecordView, type LocationRecordModel } from './locations/record/view/LocationRecordView'
import { designScreen as transferScreen } from './transfers/record/fixtures'
import type { TransferRecordModel } from './transfers/record/view-model'
import { TransferRecordView } from './transfers/record/view/TransferRecordView'

/**
 * owr-b-6c (BASE; plan § 3 D12; brief owr-b-6 § 5 rows 34, 35; pattern M) — the location and the transfer on the shared record frame's
 * design band (prototype js/ui.js:164-168 bandHTML). Per page: the design band (never the old DetailHeader), parts in order, ONE pill,
 * at most ONE main, ONE ⋯ after it (each moved button first; owr-b-21: no Print, no Keyboard line), no "Updated" / Live word, the
 * band object, every chip the design's flag, no Chat with the office chat panel, every state before the read draws the design band
 * (the location drew no band at all before). No thread: no `record`. The harness is owr-b-5a's.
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

/** The office shell's band slot as it is now (owr-b-21, pin moved: no Print in it). */
const PRINT: BandSlot = { element: null, claim: () => () => undefined }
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
  expect(textOf(drawn), label).not.toMatch(/\bLive\b|Updated \d/)
  expect(unflagged(chipsOf(drawn)), label).toEqual([])
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const locationOf = (id: string): LocationRecordModel => (locationScreen.cases.find((item) => item.id === id)!.model as unknown as { model: LocationRecordModel }).model
const transferOf = (id: string): TransferRecordModel => (transferScreen.cases.find((item) => item.id === id)!.model as unknown as { model: TransferRecordModel }).model

describe('owr-b-6c — the location on the design band (row 34)', () => {
  it('‹ Locations · "Bin N-MAG-A-01" · its name in plain words · ONE pill (its state) · the path as ONE chip · no main · ONE ⋯', () => {
    const { html, band, record } = page(createElement(LocationRecordView, { model: locationOf('bin') }))
    expectBandRule(html, band, 'location')
    expect(record).toBeUndefined()
    expect(band.title).toBe('Bin N-MAG-A-01')
    expect(band.ref).toBe('Ripiano A1')
    expect(band.primary).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Locations', 'Bin N-MAG-A-01', 'Ripiano A1', 'Active'])).toBe(true)
    expect(text).not.toContain('N-MAG-A-01 · Ripiano A1') // the name left the title for the ref
    expect(chipsOf(bandOf(html))).toContain('nds-entitypath') // the same breadcrumb, inside its chip
  })

  it('the ⋯ keeps today\'s lines in today\'s order (owr-b-21: no shell Print, no Keyboard line)', () => {
    const lines = linesOf(bandOf(page(createElement(LocationRecordView, { model: locationOf('bin') })).html))
    expect(inOrder(lines.join(' '), ['move', 'archive', 'block', 'label', 'list'])).toBe(true)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
  })

  it('every state before the read now draws the design band (it drew none): no right, loading, not found, failed', () => {
    for (const id of ['no-permission', 'loading', 'not-found', 'error']) {
      const { html, band } = page(createElement(LocationRecordView, { model: locationOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
    }
  })

  it('no "Updated hh:mm" (W12): the record model carries no as-of; the title key with the name is gone (en, it)', () => {
    expect(source('./locations/record/view/LocationRecordView.tsx')).not.toMatch(/export interface LocationRecordModel \{[^}]*\basOf:/)
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/warehouse-locations.json`, import.meta.url), 'utf8')) as { lc: { record: Record<string, unknown> } }
      expect(words.lc.record.title, locale).toBeUndefined()
    }
  })

  it('with the office chat panel: no Chat, no dock', () => {
    const { html } = page(createElement(LocationRecordView, { model: locationOf('bin') }), { panel: true })
    expect(bandOf(html)).not.toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('class="fw-rcf-dock"')
  })
})

describe('owr-b-6c — the transfer on the design band (row 35)', () => {
  it('‹ Transfers · "Transfer TRF-…" · "A → B" in plain words · ONE pill (its lifecycle) · companies · Ship │ Receive · ONE ⋯', () => {
    const model = transferOf('draft')
    const { html, band, record } = page(createElement(TransferRecordView, { model }))
    expectBandRule(html, band, 'transfer')
    expect(record).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Transfers', 'Transfer TRF-DEMO-0007', '→'])).toBe(true)
    expect(mainOf(bandOf(html))).toMatch(/^Ship/)
    expect(bandOf(html)).not.toContain('fw-trf-title-name')
  })

  it('the ⋯: Print DDT first (today the button beside the main; held with its reason), Copy number, All transfers, Cancel (danger) (owr-b-21: no shell Print, no Keyboard line)', () => {
    const lines = linesOf(bandOf(page(createElement(TransferRecordView, { model: transferOf('draft') })).html))
    expect(lines[0]).toBe('ddt')
    expect(inOrder(lines.join(' '), ['ddt', 'copy', 'list', 'cancel'])).toBe(true)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    const draft = bandOf(page(createElement(TransferRecordView, { model: transferOf('draft') })).html)
    expect(draft).toMatch(/data-line="ddt"[^>]*data-held="true"/) // a draft has no DDT yet: held, the reason as the line's description
    expect(draft).toMatch(/data-line="cancel"[^>]*data-danger="true"/)
  })

  it('no freshness word (W12): the record model carries no as-of', () => {
    expect(source('./transfers/record/view-model.ts')).not.toMatch(/^\s+asOf: string \| null/m)
    expect(source('./transfers/record/view/TransferRecordView.tsx')).not.toContain('Freshness')
  })

  it('every state before the read draws the design band (no right, loading, not found, failed)', () => {
    for (const id of ['no-permission', 'loading', 'not-found', 'error']) {
      const { html, band } = page(createElement(TransferRecordView, { model: transferOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-6c — pattern M: both on the shared frame, their own band CSS gone', () => {
  it('both views import the shared RecordFrame and the ONE chip class; no DetailHeader; the band CSS is gone', () => {
    for (const path of ['./locations/record/view/LocationRecordView.tsx', './transfers/record/view/TransferRecordView.tsx']) {
      expect(source(path), path).toContain("_shared/record-frame/RecordFrame'")
      expect(source(path), path).toContain("_shared/record-frame/band-chip'")
      expect(source(path), path).not.toContain('DetailHeader')
    }
    expect(source('./locations/locations.css')).not.toContain('.fw-lc-band')
    expect(source('./transfers/transfers.css')).not.toContain('.fw-trf-band')
    expect(source('./transfers/transfers.css')).not.toContain('.fw-trf-title-name')
  })
})
