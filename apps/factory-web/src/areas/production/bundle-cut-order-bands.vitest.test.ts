import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { designScreen as bundleScreen } from './bundles/record/fixtures'
import type { BundleRecordModel } from './bundles/record/record-model'
import { BundleRecordView } from './bundles/record/view/BundleRecordView'
import { designScreen as orderScreen } from './cutting/orders/record/fixtures'
import { CutOrderRecordView, type CutOrderRecordModel } from './cutting/orders/record/view/CutOrderRecordView'

/**
 * owr-b-6c (BASE; plan § 3 D12; brief owr-b-6 § 5 rows 38, 39; pattern M) — the bundle and the cut order on the shared record frame's
 * design band (prototype js/ui.js:164-168 bandHTML). Per page: the design band (never the old DetailHeader), parts in order, ONE pill
 * (a second pill became a chip), at most ONE main, ONE ⋯ after it (the moved paper first; owr-b-21: no Print, no Keyboard line),
 * no Live word, the band object, every chip the design's flag, no Chat with the chat panel, every state before the read draws the
 * design band. No thread: no `record`. The harness is owr-b-5a's.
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
  expect(textOf(drawn), label).not.toMatch(/\bLive\b|\bOffline\b/)
  expect(unflagged(chipsOf(drawn)), label).toEqual([])
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const bundleOf = (id: string): BundleRecordModel => bundleScreen.cases.find((item) => item.id === id)!.model as unknown as BundleRecordModel
const orderOf = (id: string): CutOrderRecordModel => (orderScreen.cases.find((item) => item.id === id)!.model as unknown as { model: CutOrderRecordModel }).model

describe('owr-b-6c — the bundle on the design band (row 38)', () => {
  it('‹ Bundles · BN-000001 · "style · colourway size" · ONE pill (its status) · place · stuck · the work order · its status · no main · ONE ⋯', () => {
    const { html, band, record } = page(createElement(BundleRecordView, { model: bundleOf('progress') }))
    expectBandRule(html, band, 'bundle')
    expect(record).toBeUndefined()
    expect(band.title).toBe('BN-000001')
    expect(band.ref).toBe('DEMO-JKT-01 Giacca pelle demo · BLK 52')
    expect(band.primary).toBeUndefined()
    expect(inOrder(textOf(bandOf(html)), ['Bundles', 'BN-000001', 'DEMO-JKT-01 Giacca pelle demo · BLK 52'])).toBe(true)
    // The place and the work order's status were pills beside the status: chips now (R3), in today's order.
    expect((chipsOf(bandOf(html)).match(/class="nds-tag /g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(bandOf(html)).not.toContain('fw-pr-title-sub')
  })

  it('the ⋯ keeps today\'s lines (Open the work order, the ticket PDF — another paper —, Void bundle (danger) last; owr-b-21: no Print, no Keyboard line)', () => {
    const drawn = bandOf(page(createElement(BundleRecordView, { model: bundleOf('progress') })).html)
    const lines = linesOf(drawn)
    expect(inOrder(lines.join(' '), ['order', 'ticket', 'void'])).toBe(true)
    expect(lines.at(-1)).toBe('void') // owr-b-21 (pin moved)
    expect(drawn).toMatch(/data-line="void"[^>]*data-danger="true"/)
  })

  it('no Live word (W12): the record model carries no live', () => {
    expect(source('./bundles/record/record-model.ts')).not.toMatch(/^\s+live: LiveState/m)
  })

  it('the states before the read draw the same design band (loading, failed, not found, no right)', () => {
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      const { html, band } = page(createElement(BundleRecordView, { model: bundleOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-6c — the cut order on the design band (row 39)', () => {
  it('‹ Cutting · "Cut order · CO-…" (the noun stays) · ONE pill (its status, today in the meta) · kind · material · plan · work orders · Reconcile cut', () => {
    const model = orderOf('lays')
    const { html, band, record } = page(createElement(CutOrderRecordView, { model }))
    expectBandRule(html, band, 'cut order')
    expect(record).toBeUndefined()
    const number = model.record.value!.cutOrder.number
    expect(inOrder(textOf(bandOf(html)), ['Cutting', `Cut order · ${number}`, 'Work orders'])).toBe(true)
    expect(mainOf(bandOf(html))).toMatch(/^Reconcile cut/)
    // The hint under the band (work orders · styles · customers) is a chip now: no line under the band.
    expect(html.slice(html.search(/class="fw-rcf[ "]/))).not.toMatch(/<p class="fw-ct-hint">Work orders/)
  })

  it('a planned cut order: Release is the main', () => {
    expect(mainOf(bandOf(page(createElement(CutOrderRecordView, { model: orderOf('planned') })).html))).toMatch(/^Release/)
  })

  it('the ⋯: the lay sheet / cut ticket PDF first (today the button beside the main; a link in a new tab), Back to planning, Cancel, Copy (owr-b-21: no Print, no Keyboard line)', () => {
    const drawn = bandOf(page(createElement(CutOrderRecordView, { model: orderOf('lays') })).html)
    const lines = linesOf(drawn)
    expect(lines[0]).toBe('sheet')
    expect(inOrder(lines.join(' '), ['sheet', 'back', 'cancel', 'copy'])).toBe(true)
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    expect(drawn).toMatch(/data-line="cancel"[^>]*data-danger="true"/)
  })

  it('no Live word (W12): the model carries no live; the "Offline" design case and the cut order\'s live words are gone (en, it)', () => {
    expect(source('./cutting/orders/record/view/CutOrderRecordView.tsx')).not.toMatch(/readonly live: LiveState/)
    expect(orderScreen.cases.some((item) => item.id === 'offline')).toBe(false)
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/cutting-orders.json`, import.meta.url), 'utf8')) as Record<string, unknown>
      expect(words.live, locale).toBeUndefined()
    }
  })

  it('the states before the read draw the same design band (loading, not found, failed, no right)', () => {
    for (const id of ['loading', 'missing', 'error', 'no-permission']) {
      const { html, band } = page(createElement(CutOrderRecordView, { model: orderOf(id) }))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })

  it('with the office chat panel: no Chat, no dock', () => {
    const { html } = page(createElement(CutOrderRecordView, { model: orderOf('lays') }), { panel: true })
    expect(bandOf(html)).not.toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('class="fw-rcf-dock"')
  })
})

describe('owr-b-6c — pattern M: both on the shared frame', () => {
  it('both views import the shared RecordFrame and the ONE chip class; no DetailHeader; the cut order\'s band CSS is gone', () => {
    for (const path of ['./bundles/record/view/BundleRecordView.tsx', './cutting/orders/record/view/CutOrderRecordView.tsx']) {
      expect(source(path), path).toContain("_shared/record-frame/RecordFrame'")
      expect(source(path), path).toContain("_shared/record-frame/band-chip'")
      expect(source(path), path).not.toContain('DetailHeader')
    }
    expect(source('./cutting/cutting.css')).not.toContain('.fw-ct-band')
  })
})
