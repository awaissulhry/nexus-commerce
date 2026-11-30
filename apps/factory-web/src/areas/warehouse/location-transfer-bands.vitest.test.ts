import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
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
  expect(textOf(drawn), label).not.toMatch(/\bLive\b|Updated \d/)
  expect(unflaggedOf(chipsOf(drawn)), label).toEqual([])
  expect(band.design, label).toBe(true)
  expect(band.chatInBand, label).toBeUndefined()
  expect(band.picture, label).toBeUndefined()
  expect(band.people, label).toBeUndefined()
  // owr-b-22b (B2; brief owr-b-22): ONE status + at most 2 state flags.
  expect(chipClassesOf(chipsOf(drawn)).length, label).toBeLessThanOrEqual(3)
}
/** owr-b-22b: the page's body — what the frame draws after the design band (where the parts that left the band went). */
const bodyOf = (html: string): string => fromBand(html).slice(bandOf(html).length)
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const locationOf = (id: string): LocationRecordModel => (locationScreen.cases.find((item) => item.id === id)!.model as unknown as { model: LocationRecordModel }).model
const transferOf = (id: string): TransferRecordModel => (transferScreen.cases.find((item) => item.id === id)!.model as unknown as { model: TransferRecordModel }).model

describe('owr-b-6c — the location on the design band (row 34)', () => {
  it('‹ Locations · "Bin N-MAG-A-01" · its name in plain words · ONE pill (its state) and no other chip · no main · ONE ⋯', () => {
    const { html, band, record } = page(createElement(LocationRecordView, { model: locationOf('bin') }))
    expectBandRule(html, band, 'location')
    expect(record).toBeUndefined()
    expect(band.title).toBe('Bin N-MAG-A-01')
    expect(band.ref).toBe('Ripiano A1')
    expect(band.primary).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Locations', 'Bin N-MAG-A-01', 'Ripiano A1', 'Active'])).toBe(true)
    expect(text).not.toContain('N-MAG-A-01 · Ripiano A1') // the name left the title for the ref
    // owr-b-22b (B2/B3): the path is no state — it left the band for the Overview's place card ("Where it is"), the same breadcrumb.
    expect(chipsOf(bandOf(html))).not.toContain('nds-entitypath')
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    expect(bodyOf(html)).toContain('nds-entitypath')
    expect(textOf(bodyOf(html))).toContain('Where it is')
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
  it('‹ Transfers · the number "TRF-…" (owr-b-31) · "A → B" in plain words · ONE pill (its lifecycle) and no other chip · Ship │ Receive · ONE ⋯', () => {
    const model = transferOf('draft')
    const { html, band, record } = page(createElement(TransferRecordView, { model }))
    expectBandRule(html, band, 'transfer')
    expect(record).toBeUndefined()
    const text = textOf(bandOf(html))
    expect(inOrder(text, ['Transfers', 'TRF-DEMO-0007', '→'])).toBe(true)
    // owr-b-31 (look B-24): the number alone is the title ("Trasferimento …" broke the Italian phone band to 4 rows)
    expect(band.title).toBe('TRF-DEMO-0007')
    expect(mainOf(bandOf(html))).toMatch(/^Ship/)
    expect(bandOf(html)).not.toContain('fw-trf-title-name')
    // owr-b-22b (B2/B3): the companies and the DDT are no state — they left the band: the companies head the Lines tab (From site /
    // To site, each with its company), the DDT number stays on the In transit tab's DDT card.
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    expect(textOf(chipsOf(bandOf(html)))).not.toMatch(/→|DDT/)
    const transfer = (model.loaded as { status: 'ready'; transfer: { from: { companyName: string }; to: { companyName: string } } }).transfer
    const body = textOf(bodyOf(html))
    expect(inOrder(body, ['From site', transfer.from.companyName])).toBe(true)
    expect(inOrder(body, ['To site'])).toBe(true)
    expect(body.slice(body.indexOf('To site'))).toContain(transfer.to.companyName)
    expect(source('./transfers/record/view/TransitTab.tsx')).toContain("{ label: t('transit.number'), value: <span className=\"fw-trf-code\">{ddt.number}</span> }")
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
      expect(source(path), path).not.toContain('DetailHeader')
    }
    // The ONE chip class: the location's pill takes it in the view; the transfer's ONE status takes it through its LifecyclePill's
    // `flag` (owr-b-22b: its other chips left the band, so the view no longer draws a chip itself).
    expect(source('./locations/record/view/LocationRecordView.tsx')).toContain("_shared/record-frame/band-chip'")
    expect(source('./transfers/record/view/TransferRecordView.tsx')).toContain('<LifecyclePill lifecycle={lifecycle} flag />')
    expect(source('./transfers/parts.tsx')).toContain("_shared/record-frame/band-chip'")
    expect(source('./locations/locations.css')).not.toContain('.fw-lc-band')
    expect(source('./transfers/transfers.css')).not.toContain('.fw-trf-band')
    expect(source('./transfers/transfers.css')).not.toContain('.fw-trf-title-name')
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-24 (2)): the late transfer draws the red Late flag (B2)', () => {
  it('28.6: while it is late — the ONE status + "Late: expected <day>" (the list row\'s words) in red; not late — the pill alone', () => {
    const late = transferOf('transit-carrier')
    expect((late.loaded as unknown as { transfer: { late: boolean } }).transfer.late).toBe(true)
    const { html, band } = page(createElement(TransferRecordView, { model: late }))
    expectBandRule(html, band, 'late transfer')
    const chips = chipsOf(bandOf(html))
    expect(chipClassesOf(chips)).toHaveLength(2)
    expect(chips).toMatch(/class="nds-tag danger [^"]*fw-band-chip is-red/)
    expect(textOf(chips)).toMatch(/Late: expected \S+/)
    expect(textOf(bodyOf(html))).toContain('Late: it was expected on') // the body's banner stays
    for (const id of ['draft', 'shipped-lines']) {
      const model = transferOf(id)
      expect((model.loaded as unknown as { transfer: { late: boolean } }).transfer.late, id).toBe(false)
      const plain = chipsOf(bandOf(page(createElement(TransferRecordView, { model })).html))
      expect(chipClassesOf(plain), id).toHaveLength(1)
      expect(textOf(plain), id).not.toContain('Late')
    }
    const view = source('./transfers/record/view/TransferRecordView.tsx')
    expect(view).toContain("meta: r.late ? (\n          <Tag tone=\"danger\" className={chipClassOf('danger')}>\n            {t('row.late', { day: day(r.expectedOn) })}")
    expect(view).toContain("_shared/record-frame/band-chip'")
  })
})
