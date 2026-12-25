import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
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
  expect(textOf(drawn), label).not.toMatch(/\bLive\b|\bOffline\b/)
  expect(unflaggedOf(chipsOf(drawn)), label).toEqual([])
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** owr-b-28: the band's ONE main control — the first button or link from the main's place on; '' with no main. */
const mainControlOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  return at < 0 ? '' : (band.slice(at).match(/<(?:button|a)\b[^>]*>/)?.[0] ?? '')
}
const bundleOf = (id: string): BundleRecordModel => bundleScreen.cases.find((item) => item.id === id)!.model as unknown as BundleRecordModel
const orderOf = (id: string): CutOrderRecordModel => (orderScreen.cases.find((item) => item.id === id)!.model as unknown as { model: CutOrderRecordModel }).model

describe('owr-b-6c — the bundle on the design band (row 38)', () => {
  it('‹ Bundles · BN-000001 · "style · colourway size" · ONE pill (its status) · held in quality │ stuck (owr-b-22b: only while true) · no main · ONE ⋯', () => {
    const { html, band, record } = page(createElement(BundleRecordView, { model: bundleOf('progress') }))
    expectBandRule(html, band, 'bundle')
    expect(record).toBeUndefined()
    expect(band.title).toBe('BN-000001')
    expect(band.ref).toBe('DEMO-JKT-01 Giacca pelle demo · BLK 52')
    expect(band.primary).toBeUndefined()
    expect(inOrder(textOf(bandOf(html)), ['Bundles', 'BN-000001', 'DEMO-JKT-01 Giacca pelle demo · BLK 52'])).toBe(true)
    // owr-b-22b (B2/B3, pin moved): the place (on the line, not held), the work order and its status left the band for the Progress tab's
    // "Where it is" facts; the stuck wait stays (a state flag) — ONE Tag beside the pill.
    expect((chipsOf(bandOf(html)).match(/class="nds-tag /g) ?? []).length).toBe(1)
    expect(textOf(chipsOf(bandOf(html)))).toMatch(/h with no scan \(limit 4 h\)/)
    expect(textOf(chipsOf(bandOf(html)))).not.toMatch(/Line · |WO-00012|In progress/)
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
  it('‹ Cutting · "Cut order · CO-…" (the noun stays) · ONE pill (its status, today in the meta) · no flag (owr-b-22b) · Reconcile cut', () => {
    const model = orderOf('lays')
    const { html, band, record } = page(createElement(CutOrderRecordView, { model }))
    expectBandRule(html, band, 'cut order')
    expect(record).toBeUndefined()
    const number = model.record.value!.cutOrder.number
    expect(inOrder(textOf(bandOf(html)), ['Cutting', `Cut order · ${number}`, 'Reconcile cut'])).toBe(true)
    expect(mainOf(bandOf(html))).toMatch(/^Reconcile cut/)
    // owr-b-22b (B2/B3, pin moved): none of its six chips was a state — the pill alone; no line under the band either.
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    expect(textOf(bandOf(html))).not.toContain('Work orders')
    expect(html.slice(html.search(/class="fw-rcf[ "]/))).not.toMatch(/<p class="fw-cutting-hint">Work orders/)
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

/** The record's body (from the frame's body on): where the facts that left the band now stand. */
const bodyOf = (html: string): string => textOf(html.slice(html.indexOf('class="fw-rcf-body"')))

describe('owr-b-22b — the band diet (brief owr-b-22 B1–B6): ONE pill + at most 2 STATE flags; every other part in the body', () => {
  it('bundle: the place joins the band only while it is held in quality (on hold │ rework); the work order and its status stand in "Where it is"', () => {
    const progress = bundleOf('progress')
    const { html } = page(createElement(BundleRecordView, { model: progress }))
    expect(chipClassesOf(chipsOf(bandOf(html))).length).toBeLessThanOrEqual(3)
    const body = bodyOf(html)
    expect(body).toContain('Where it is')
    expect(body).toContain('Line · ') // the place, there already
    expect(body).toContain('WO-00012') // the work order (a link with the right), added
    expect(body).toContain('In progress') // its status, added
    expect(html.slice(html.indexOf('class="fw-rcf-body"'))).toContain('/production/work-orders/')
    // Held in quality: the place is a flag (the list's PlaceCell order: the place, then the stuck wait).
    const value = progress.bundle.status === 'ready' ? progress.bundle.value : null
    const held: BundleRecordModel = { ...progress, bundle: { status: 'ready', value: { ...value!, place: 'QUALITY', qualityReason: 'HOLD' } } } as BundleRecordModel
    const chips = chipsOf(bandOf(page(createElement(BundleRecordView, { model: held })).html))
    expect(chipClassesOf(chips)).toHaveLength(3)
    expect(inOrder(textOf(chips), ['Quality · on hold', 'h with no scan'])).toBe(true)
    expect(source('./bundles/record/view/BundleRecordView.tsx')).toContain("const held = record.place === 'QUALITY'")
  })

  it('cut order: kind, material, the plan, due, work orders, styles and customers stand in the Lay tab\'s facts (the first card), in the same words', () => {
    const model = orderOf('lays')
    const order = model.record.value!.cutOrder
    const { html } = page(createElement(CutOrderRecordView, { model }))
    const body = bodyOf(html)
    for (const label of ['Kind', 'Material and colour', 'Plan', 'Due', 'Work orders', 'Style']) expect(body, label).toContain(label)
    for (const workOrder of order.workOrders) expect(body).toContain(workOrder.number)
    const view = source('./cutting/orders/record/view/CutOrderRecordView.tsx')
    expect(view).toMatch(/<CutOrderFacts record=\{record\} model=\{model\} customers=\{customers\} \/>\s*<LaysTab /)
    expect(view).not.toContain('useProductionWords')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/cutting-orders.json`, import.meta.url), 'utf8')) as { record: Record<string, unknown> }
      expect(words.record.workOrders, locale).toBeUndefined() // only the band's chip read it
      expect(words.record.facts, locale).toEqual({ plan: expect.any(String), customers: expect.any(String) })
      expect(words.record.due, locale).toEqual(expect.any(String)) // the lay sheet still reads it
      const production = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/production.json`, import.meta.url), 'utf8')) as { customer: Record<string, unknown> }
      expect(production.customer.facts, locale).toBeUndefined() // only the band's "Customers: A, B" chip read it (F-PR-02)
    }
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-24 (3)): the ONE main is the primary (prototype v2.css:97 `.band .acts .btn.primary`)', () => {
  it('cut order: Reconcile cut is the primary in every state (while cutting it was a plain 30 px button); Release while planned', () => {
    for (const id of ['lays', 'cut', 'supervisor']) {
      const band = bandOf(page(createElement(CutOrderRecordView, { model: orderOf(id) })).html)
      expect(mainOf(band), id).toMatch(/^Reconcile cut/)
      expect(mainControlOf(band), id).toContain('class="nds-btn primary sm"')
    }
    expect(mainControlOf(bandOf(page(createElement(CutOrderRecordView, { model: orderOf('planned') })).html))).toContain('class="nds-btn primary sm"')
    expect(source('./cutting/orders/record/view/CutOrderRecordView.tsx')).not.toContain("variant={order.status === 'CUT' ? 'primary' : undefined}")
  })
})
