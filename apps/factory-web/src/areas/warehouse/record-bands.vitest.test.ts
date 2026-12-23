import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, chipClassesOf, chipsOf, fromBand, inOrder, mainOf, PANEL, unflaggedOf } from '../_shared/record-frame/band-testing'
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
/** owr-b-22b: the page's body — what the frame draws after the design band (where the parts that left the band went). */
const bodyOf = (html: string): string => fromBand(html).slice(bandOf(html).length)
/** owr-b-22b: the words of the band's chips (the ONE status, its flags). */
const chipWords = (html: string): string => textOf(chipsOf(bandOf(html)))
/** owr-b-28: the band's ONE main control — the first button or link from the main's place on; '' with no main. */
const mainControlOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  return at < 0 ? '' : (band.slice(at).match(/<(?:button|a)\b[^>]*>/)?.[0] ?? '')
}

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
      // owr-b-22b (B2; brief owr-b-22): ONE status + at most 2 state flags; no plain words or links among them (B3).
      expect(chipClassesOf(chipsOf(bandOf(html))).length, row.page).toBeLessThanOrEqual(3)
      expect(chipsOf(bandOf(html)), row.page).not.toMatch(/<a\b|fw-(?:sh|by|wl|cn)-hint/)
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
  it('shipment: the number alone as the title; "customer · its order(s) and PO · city" the plain words; ONE status + its state flag; Keep the defaultWidth rule', () => {
    const { html } = draw(shipmentScreen, 'draft')
    // owr-b-22b (B2/B4; the work order's band, owr-b-14): the order(s) and PO left the chips for the ref (who · code · place).
    const band = bandOf(html)
    const ref = band.slice(band.indexOf('class="fw-rcf-dref"'), band.indexOf('class="fw-rcf-dchips"'))
    expect(textOf(ref)).toContain('Order SO-2026-0088')
    expect(chipWords(html)).not.toContain('Order ')
    // The chips: the status and, before it leaves, the open checks (a problem) — no carrier, no "made elsewhere", no link.
    expect(chipClassesOf(chipsOf(band)).length).toBeLessThanOrEqual(2)
    expect(chipsOf(band)).not.toContain('fw-sh-hint')
    expect(chipWords(html)).not.toMatch(/Made elsewhere|Own van|Customer collects|No carrier chosen/)
    // Once it left: the carrier's tracking while it says more than the status (B6: a delivered shipment says "Delivered" once).
    expect(chipWords(draw(shipmentScreen, 'shipped').html)).toContain('In transit')
    expect(chipWords(draw(shipmentScreen, 'delivered').html).match(/Delivered/g) ?? []).toHaveLength(1)
    expect(chipClassesOf(chipsOf(bandOf(draw(shipmentScreen, 'delivered').html)))).toHaveLength(1)
    expect(bandOf(html)).not.toContain('fw-sh-title-sub')
    expect(source('./shipments/record/view/ShipmentRecordView.tsx')).toMatch(/defaultWidth=\{.+ \? 'grid' : undefined \/\* F-SA-263 \*\/\}/)
    expect(source('./shipments/shipments.css')).not.toContain('.fw-sh-title-sub')
    // Where the parts that left went (S3's body, already there): the carrier and its service (Carrier & tracking), "made elsewhere" (the notice).
    expect(source('./shipments/record/view/CarrierTab.tsx')).toContain("{ label: t('carrier.carrier'), value: t(carrier.key, carrier.params) }, { label: t('carrier.service')")
    expect(source('./shipments/record/view/ShipmentRecordView.tsx')).toContain("shipment.origin === 'ELSEWHERE' ? (\n              <Banner tone=\"info\"")
  })

  it('receipt: no main — the Reverse button went (the ⋯\'s own Reverse line, first, held with its reason)', () => {
    const { html, lines } = draw(receiptScreen, 'record-thread')
    expect(bandRule(html).mains).toBe(0)
    expect(lines[0]).toBe('reverse')
    expect(draw(receiptScreen, 'record-read-only').frame.band.more?.find((line) => line.id === 'reverse')?.disabled).toBe(true)
    expect(source('./receipts/record/view/ReceiptRecordView.tsx')).not.toContain("t('rc.reverse.button')")
  })

  it('receipt: ONE status + "No supplier DDT" only while the paper is missing; the DDT, the site · place and the time left for the Lines facts', () => {
    // owr-b-22b (B2/B3)
    const lines = draw(receiptScreen, 'record-thread-lines').html
    expect(chipClassesOf(chipsOf(bandOf(lines)))).toHaveLength(1)
    expect(chipWords(lines)).not.toMatch(/\bDDT\b|received/)
    expect(inOrder(textOf(bodyOf(lines)), ['Supplier DDT', 'Site', 'Received at'])).toBe(true)
    const noDdt = draw(receiptScreen, 'w2a-docs-no-ddt').html
    expect(chipWords(noDdt)).toContain('No supplier DDT')
    expect(chipClassesOf(chipsOf(bandOf(noDdt)))).toHaveLength(2)
  })

  it('lot: "Lot <code>" the title; its quality the ONE pill; lifecycle and Cr VI are chips (Tags), never a second pill', () => {
    const overview = draw(lotScreen, 'w2b-overview')
    expect(bandRule(overview.html).pills).toBe(1)
    expect(chipsOf(bandOf(overview.html))).toMatch(/class="nds-tag /)
    expect(bandRule(draw(lotScreen, 'cr-vi-failed').html).pills).toBe(1)
    expect(source('./lots/record/view/LotRecordView.tsx')).toContain('<LifecyclePill state={dv.lifecycle.state} chip />')
    expect(source('./lots/record/view/LotRecordView.tsx')).toMatch(/<CrViPill [^>]*chip \/>/)
    // The pin that holds: the release checklist's ?tab=release.
    expect(source('./lots/record/view/LotRecordView.tsx')).toContain('?tab=release')
    // owr-b-22b (B3): "Same conversation as Compliance › Tests & substances" is no state — it left the band for the Overview's quality card.
    const docked = draw(lotScreen, 'thread-docked').html
    expect(textOf(bandOf(docked))).not.toContain('Same conversation as Compliance › Tests & substances')
    expect(textOf(bodyOf(docked))).toContain('Same conversation as Compliance › Tests & substances')
  })

  it('lot: ONE status + at most 2 state flags (Cr VI while it waits or failed, the lifecycle when it says more); "Released" once (B6); the site, when it came, a passed Cr VI in the Overview', () => {
    // owr-b-22b (B2/B3/B6)
    const released = draw(lotScreen, 'thread-docked').html
    expect(chipWords(released).match(/Released/g) ?? []).toHaveLength(1)
    expect(chipWords(released)).not.toMatch(/Cr VI pass|Received|\bA1\b/)
    expect(textOf(bodyOf(released))).toContain('Chromium VI') // Overview › Quality: its Cr VI, passed or not
    const facts = textOf(bodyOf(released)).slice(textOf(bodyOf(released)).indexOf('What the lot is'))
    expect(inOrder(facts, ['What the lot is', 'Received at', 'Site'])).toBe(true)
    expect(chipWords(draw(lotScreen, 'quarantine').html)).toContain('Cr VI pending')
    expect(chipWords(draw(lotScreen, 'cr-vi-failed').html)).toContain('Cr VI fail')
    const inUse = draw(lotScreen, 'w2b-overview').html // released, in use: the lifecycle says more than the pill
    expect(chipClassesOf(chipsOf(bandOf(inUse)))).toHaveLength(2)
    expect(chipWords(inUse).match(/Released/g) ?? []).toHaveLength(1)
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

  it('hide: ONE status + its lot\'s quality only while the lot is held; when it came stays in the Overview\'s Facts', () => {
    // owr-b-22b (B2/B3)
    const partly = draw(hideScreen, 'partly-cut').html // its lot is released
    expect(chipClassesOf(chipsOf(bandOf(partly)))).toHaveLength(1)
    expect(chipWords(partly)).not.toMatch(/Released|Received/)
    expect(textOf(bodyOf(partly))).toContain('Released')
    expect(chipWords(draw(hideScreen, 'quarantine').html)).toContain('Quarantine')
    expect(chipWords(draw(hideScreen, 'cr-vi-failed').html)).toMatch(/Blocked|Rejected/)
    expect(source('./hides/record/view/HideRecordView.tsx')).toContain("label: t('hd.facts.received')")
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

  it('count: ONE status + "Freezes moves" (a lock) only while it freezes; the kind, site, dates and team head the Lines tab', () => {
    // owr-b-22b (B2/B3)
    const counting = draw(countScreen, 'lines-counting').html
    expect(chipWords(counting)).not.toMatch(/Cycle count|Year-end inventory|Expected as of|Team:/)
    expect(inOrder(textOf(bodyOf(counting)), ['Kind of count', 'Site', 'Inventory date'])).toBe(true)
    const frozen = draw(countScreen, 'w2b-frozen').html
    expect(chipWords(frozen)).toContain('Freezes moves')
    expect(chipClassesOf(chipsOf(bandOf(frozen)))).toHaveLength(2)
    // A draft that will freeze holds nothing yet: no flag; its Lines tab says it will.
    const later = draw(countScreen, 'w2b-frozen-draft').html
    expect(chipWords(later)).not.toContain('Freezes moves')
    expect(chipClassesOf(chipsOf(bandOf(later)))).toHaveLength(1)
    expect(textOf(bodyOf(later))).toContain('This count freezes its lines’ moves once counting starts')
    expect(textOf(bodyOf(draw(countScreen, 'draft-cycle').html))).toContain('Kind of count') // a draft's Lines tab too
    expect(source('./counts/parts.tsx')).not.toMatch(/export function KindTag\([^)]*flag/) // its band-only `flag` went
  })
})

describe('owr-b-28 — the D12 re-shoot (look B-16)', () => {
  // 28.1 (prototype v2.css:97 `.band .acts .btn.primary`): the ONE main is the primary.
  it('hide: Reserve, the ONE main, is the primary button (was a plain 30 px button); held, it keeps its reason', () => {
    const band = bandOf(draw(hideScreen, 'partly-cut').html)
    expect(mainOf(band)).toMatch(/Reserve/)
    expect(mainControlOf(band)).toContain('class="nds-btn primary sm"')
    expect(source('./hides/record/view/HideRecordView.tsx')).toContain('<Button size="sm" variant="primary" heldReason={reserveHeld ? t(reserveHeld) : null} onClick={() => actions?.onReserve?.()}>')
  })

  // 28.2c (B5): the main's long words filled the phone's acts row and pushed the ⋯ to a 4th row.
  it('lot: the main says the short act "Release checklist"; where it opens is its title hint (the old words); held without the right, the same', () => {
    for (const id of ['thread-docked', 'quarantine', 'no-quality']) {
      const band = bandOf(draw(lotScreen, id).html)
      expect(mainOf(band), id).toBe('Release checklist')
      expect(mainOf(band), id).not.toContain('Tests & substances')
      expect(mainControlOf(band), id).toContain('title="Release checklist in Tests &amp; substances"')
      expect(mainControlOf(band), id).toContain('class="nds-btn primary sm"')
    }
    expect(mainControlOf(bandOf(draw(lotScreen, 'thread-docked').html))).toMatch(/^<a\b[^>]*href="[^"]*\?tab=release"/)
    expect(mainControlOf(bandOf(draw(lotScreen, 'no-quality').html))).toContain('aria-disabled="true"')
    const view = source('./lots/record/view/LotRecordView.tsx')
    expect(view).toContain("<Link href={decideHref} title={t('lt.record.toChecklist')}>")
    expect(view).not.toContain("<ClipboardCheck size={14} aria-hidden /> {t('lt.record.toChecklist')}")
  })

  // 28.7 (B4; the lead's yes as S3's owner): two orders' numbers and POs made the ref so long the acts dropped to a 2nd row at PC.
  it('shipment: ONE order — the order with its PO in the ref, as before; TWO or more — "customer · N orders · city", no link and no PO in the band', () => {
    const plain = (html: string): string => {
      const band = bandOf(html)
      return textOf(band.slice(band.indexOf('>', band.indexOf('class="fw-rcf-dref"')) + 1, band.lastIndexOf('<', band.indexOf('class="fw-rcf-dchips"')))).trim()
    }
    const one = draw(shipmentScreen, 'draft').html
    expect(plain(one)).toContain('Order SO-2026-0088')
    expect(plain(one)).not.toMatch(/\d+ orders/)
    for (const id of ['shared-draft', 'shared-packed']) {
      const html = draw(shipmentScreen, id).html
      const band = bandOf(html)
      const refHtml = band.slice(band.indexOf('class="fw-rcf-dref"'), band.indexOf('class="fw-rcf-dchips"'))
      expect(plain(html), id).toMatch(/^.+ · 2 orders( · .+)?$/)
      expect(plain(html), id).not.toMatch(/order number|SO-2026-|Order /)
      expect(refHtml, id).not.toContain('<a ')
      // PC 1440 (band content ≈ 1294 px): back · number · this ref · status + one flag · the main · ⋯ stay ONE row — the ref ≈ 7 px a letter.
      expect(plain(html).length * 7, id).toBeLessThan(500)
      expect(textOf(bodyOf(html)), id).toContain('SO-2026-0090 · Customer\'s order number PO-MD-7740') // each order with its PO: the Lines groups
    }
    const view = source('./shipments/record/view/ShipmentRecordView.tsx')
    expect(view).toContain("{orders.length > 1 ? ` · ${t('record.orders', { count: orders.length })}` : null}")
    expect(view).toContain('{orders.length === 1 ? (')
  })
})
