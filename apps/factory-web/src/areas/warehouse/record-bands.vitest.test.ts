import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, chipsOf, mainOf, PANEL, unflaggedOf } from '../_shared/record-frame/band-testing'
import { designScreen as shipmentScreen } from './shipments/record/fixtures'
import { designScreen as receiptScreen } from './receipts/list/fixtures'
import { designScreen as lotScreen } from './lots/record/fixtures'
import { designScreen as hideScreen } from './hides/record/fixtures'
import { designScreen as countScreen } from './counts/record/fixtures'

/**
 * owr-b-6a (BASE; plan § 3 D12 "one band rule for every record", brief owr-b-6 § 1 R1–R11, § 3 rows 1–5) — the warehouse records on the
 * design band of prototype ui.js:164-168 (the rule the invoice sample follows): back · title · `ref` in plain words · ONE pill · the
 * chips (each the design's flag in its tone, the shared chipClassOf: `fw-band-chip is-<tone>`; no button in a chip) · ONE main · ONE ⋯ after it (the shell's Print and the frame's
 * Keyboard line INSIDE it, frame-tested). No Chat of its own (a page with a thread names its record: with the office chat panel there
 * is no Chat in the band), no picture, no People, no Live word. Every state before the read draws the same design band.
 */

const seen = vi.hoisted(() => ({ frames: [] as RecordFrameProps[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.frames.push(props)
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
      createElement('ul', null, items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label))),
    )
  return { ...actual, Menu }
})

interface Screen {
  readonly view: unknown
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
/** A design case drawn as the office draws it; the band the page handed the frame and the ids of its ⋯ lines, in order. */
function draw(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; frame: RecordFrameProps; band: RecordBand; lines: string[] } {
  seen.frames.length = 0
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  let node: ReactNode = createElement(screen.view as ComponentType<{ model: unknown }>, { model: found.model })
  if (options.panel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  const html = render(node)
  const frame = seen.frames.at(-1)!
  return { html, frame, band: frame.band, lines: (frame.band.more ?? []).filter((line) => !line.separator).map((line) => line.id) }
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

/** The page table: its screen, a ready case with its conversation, one without, the states before the read, the thread's type. */
const PAGES = [
  { page: 'shipment', screen: shipmentScreen, ready: 'thread-docked', preRead: ['loading', 'not-found', 'no-permission', 'error'], type: 'Shipment' },
  { page: 'receipt', screen: receiptScreen, ready: 'record-thread', preRead: ['record-loading', 'record-not-found', 'record-no-permission'], type: 'GoodsReceipt' },
  { page: 'lot', screen: lotScreen, ready: 'thread-docked', preRead: ['loading', 'not-found', 'error'], type: 'Lot' },
  { page: 'hide', screen: hideScreen, ready: 'partly-cut', preRead: ['loading', 'not-found', 'error', 'sales'], type: null },
  { page: 'count', screen: countScreen, ready: 'thread-docked', preRead: ['loading', 'error', 'not-found', 'sales'], type: 'StockCount' },
] as const

describe('owr-b-6a — every warehouse record: the design band and its rule', () => {
  for (const row of PAGES) {
    it(`${row.page}: the design band (never the old header) · ONE pill · at most ONE main · ONE ⋯ after it · no Live part`, () => {
      const { html } = draw(row.screen, row.ready)
      const rule = bandRule(html)
      expect(rule.design, row.page).toBe(true)
      expect(html, row.page).not.toContain('fw-rcf-hdr')
      expect(html, row.page).not.toContain('class="fw-wl-band"') // the hide's old local frame
      expect(rule.pills, row.page).toBe(1)
      expect(rule.mains, row.page).toBeLessThanOrEqual(1)
      expect(rule.menuAfterMain, row.page).toBe(true)
      expect(rule.live, row.page).toBe(false)
      expect(chipsOf(bandOf(html)), row.page).not.toContain('<button') // no button inside a chip
    })

    it(`${row.page}: the band object — design; no chatInBand, no picture, no People; the status and chips the design's flag (chipClassOf)`, () => {
      const { band, html } = draw(row.screen, row.ready)
      expect(band.design, row.page).toBe(true)
      expect(band.chatInBand, row.page).toBeUndefined()
      expect(band.picture, row.page).toBeUndefined()
      expect(band.people, row.page).toBeUndefined()
      expect(band.ref, row.page).toBeTruthy() // the sub-part, now the band's plain words
      expect(unflaggedOf(chipsOf(bandOf(html))), row.page).toEqual([])
      expect(chipsOf(bandOf(html)), row.page).toContain('fw-band-chip is-')
    })

    it(`${row.page}: every state before the read draws the same design band`, () => {
      for (const id of row.preRead) {
        const { html, band } = draw(row.screen, id)
        expect(band.design, `${row.page} ${id}`).toBe(true)
        expect(bandOf(html), `${row.page} ${id}`).toContain('class="fw-rcf-dband')
        expect(html, `${row.page} ${id}`).not.toContain('fw-rcf-hdr')
      }
    })

    it(`${row.page}: ${row.type ? `names its record (${row.type}); with the office chat panel no Chat in its band` : 'has no conversation: no record, no Chat'}`, () => {
      const { frame } = draw(row.screen, row.ready)
      if (row.type) expect(frame.record, row.page).toEqual({ type: row.type, id: expect.any(String) })
      else expect(frame.record, row.page).toBeUndefined()
      const band = bandOf(draw(row.screen, row.ready, { panel: true }).html)
      expect(band, row.page).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      expect(textOf(band), row.page).not.toMatch(/\bChat\b|\bThread\b/)
    })
  }
})

describe('owr-b-6a — each warehouse record: its parts and where the old band parts went', () => {
  it('shipment: the number alone as the title, "customer · city" the plain words; the order chip stays; Keep the defaultWidth rule', () => {
    const { band, html } = draw(shipmentScreen, 'draft')
    expect(textOf(bandOf(html))).toContain('Order SO-2026-0088')
    expect(typeof band.ref).toBe('string')
    expect(bandOf(html)).not.toContain('fw-sh-title-sub')
    expect(source('./shipments/record/view/ShipmentRecordView.tsx')).toMatch(/defaultWidth=\{.+ \? 'grid' : undefined \/\* F-SA-263 \*\/\}/)
    expect(source('./shipments/shipments.css')).not.toContain('.fw-sh-title-sub')
  })

  it('receipt: no main — the Reverse button went (the ⋯\'s own Reverse line, first, held with its reason)', () => {
    const { html, lines } = draw(receiptScreen, 'record-thread')
    expect(bandRule(html).mains).toBe(0)
    expect(lines[0]).toBe('reverse')
    expect(draw(receiptScreen, 'record-read-only').frame.band.more?.find((line) => line.id === 'reverse')?.disabled).toBe(true)
    expect(source('./receipts/record/view/ReceiptRecordView.tsx')).not.toContain("t('rc.reverse.button')")
  })

  it('lot: "Lot <code>" the title; its quality the ONE pill; lifecycle and Cr VI are chips (Tags), never a second pill', () => {
    const overview = draw(lotScreen, 'w2b-overview')
    expect(bandRule(overview.html).pills).toBe(1)
    expect(chipsOf(bandOf(overview.html))).toMatch(/class="nds-tag /)
    expect(bandRule(draw(lotScreen, 'cr-vi-failed').html).pills).toBe(1)
    expect(source('./lots/record/view/LotRecordView.tsx')).toContain('<LifecyclePill state={dv.lifecycle.state} chip />')
    expect(source('./lots/record/view/LotRecordView.tsx')).toMatch(/<CrViPill [^>]*chip \/>/)
    // The pins that hold: the same conversation as Compliance › Tests & substances, the release checklist's ?tab=release.
    expect(textOf(bandOf(draw(lotScreen, 'thread-docked').html))).toContain('Same conversation as Compliance › Tests & substances')
    expect(source('./lots/record/view/LotRecordView.tsx')).toContain('?tab=release')
  })

  it('hide (pattern M): on the shared frame; Reserve the ONE main (R7); Print tag and Scrap (danger) the TOP lines, then the lot, moves, Copy', () => {
    const { html, band, lines } = draw(hideScreen, 'partly-cut')
    expect(mainOf(bandOf(html))).toMatch(/Reserve/)
    expect(lines).toEqual(['printTag', 'scrap', 'lot', 'moves', 'copy'])
    expect(band.more?.find((line) => line.id === 'scrap')?.tone).toBe('danger')
    expect(bandRule(html).pills).toBe(1) // the lot's quality is a chip
    expect(source('./hides/record/view/HideRecordView.tsx')).toContain("from '../../../../_shared/record-frame/RecordFrame'")
    expect(source('./hides/record/view/HideRecordView.tsx')).not.toContain("RecordFrame, useWords } from '../../../lots/shared/parts'")
    // The local frame is gone with its last user (pattern: counts.vitest.test.ts's parts pin).
    expect(source('./lots/shared/parts.tsx')).not.toContain('export function RecordFrame')
    expect(source('./lots/shared/warehouse-lots.css')).not.toContain('.fw-wl-title-sub')
  })

  it('hide: its Live / "Updated hh:mm" words left the band, and the model no longer carries them', () => {
    const band = textOf(bandOf(draw(hideScreen, 'partly-cut').html))
    expect(band).not.toMatch(/\bLive\b|Updated \d/)
    expect(source('./hides/model.ts')).not.toMatch(/export interface HideRecordModel \{[^}]*\blive: LiveState/)
    expect(source('./hides/record/HideRecord.tsx')).not.toContain('const [asOf, setAsOf]')
  })

  it('count: the step is the ONE main; the Count sheets menu\'s two lines lead the ⋯ (same words); Sign off is never a line', () => {
    const counting = draw(countScreen, 'lines-counting')
    expect(bandRule(counting.html).mains).toBe(1)
    expect(counting.lines.slice(0, 2)).toEqual(['sheets-with', 'sheets-blind'])
    expect(bandOf(counting.html)).not.toContain('fw-cn-actions')
    const draft = draw(countScreen, 'draft-cycle')
    expect(draft.lines).not.toContain('sheets-with')
    const applied = draw(countScreen, 'year-end-applied')
    expect(mainOf(bandOf(applied.html))).toBeTruthy()
    expect(applied.lines).not.toContain('signOff')
    expect(draw(countScreen, 'thread-no-right').frame.record).toBeUndefined()
  })
})
