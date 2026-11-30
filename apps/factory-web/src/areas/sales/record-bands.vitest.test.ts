import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { designScreen as quoteScreen } from './quotes/record/fixtures'
import { designScreen as priceListScreen } from './pricelists/record/fixtures'
import { designScreen as returnScreen } from './returns/record/fixtures'
import { designScreen as serviceScreen } from './service/record/fixtures'
import { designScreen as profileScreen } from './mtm/record/fixtures'

/**
 * owr-b-5b (plan § 3 D12 "one band rule for every record"; brief owr-b-5 § 1, § 3 rows 1–6, § 6; prototype ui.js:164-168 bandHTML; the
 * Owner's sample changes owr-b-12 / owr-b-14) — the six Sales record pages draw the design band: ‹ back · the title (no "· sub-part") ·
 * its ref in plain words · ONE pill · the chips, each the design's flag in its tone (chipClassOf) · ONE main · ONE ⋯ after it (the moved
 * buttons first, today's lines, the shell's Print, the Keyboard line last). No Live word, no picture, no People, no `chatInBand`; a page
 * with a thread names its record, so with the office chat panel the band has no Chat. Every state before the read draws the design band.
 */

const PRINT = vi.hoisted(() => ({ href: '/w/DEMO/sales/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' })) // hoisted: the vi.mock factories below read it
const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
// The frame as it is, with the band the page hands it recorded and the shell's Print slot under it (the design shell has no print kind).
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  const slot: BandSlot = { element: null, print: PRINT, claim: () => () => undefined }
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      seen.records.push(props.record)
      return createElement(BandSlotContext.Provider, { value: slot }, createElement(actual.RecordFrame, props))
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
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

type Screen = { readonly view: unknown; readonly cases: readonly { readonly id: string; readonly model: unknown }[] }
const panel = (): ChatPanel => ({ open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' })
function page(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  const view = createElement(screen.view as ComponentType<{ model: unknown }>, { model: found.model })
  const html = render(options.panel ? createElement(ChatPanelContext.Provider, { value: panel() }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
/** From the record's band on (the office shell's own page head, drawn before the frame in a static render, is not the record's band). */
const fromBand = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'))
const bandOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
const chipsOf = (band: string): string => band.slice(band.indexOf('class="fw-rcf-dchips"'), band.indexOf('class="fw-rcf-dacts"'))
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
const heldLines = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)" data-held="true"/g)].map((match) => match[1]!)
const words = (node: ReactNode): string => textOf(render(node))
/** The band's ONE main button: its words (from the main's place to the ⋯). */
const mainOf = (band: string): string => {
  const from = band.indexOf('>', band.indexOf('class="fw-rcf-primary"')) + 1
  return textOf(band.slice(from, band.lastIndexOf('<', band.indexOf('class="menu-stand-in"')))).trim()
}
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

interface Page {
  readonly name: string
  readonly screen: Screen
  /** The type the page's OfficeRecordThread gets (the frame names the record with it). */
  readonly type: string
  readonly back: string
  /** A ready case with a thread, and one without (where the design cases have it). */
  readonly ready: string
  readonly noThread?: string
  /** The design cases before the read (loading, failed, not found, no right). */
  readonly preRead: readonly string[]
  readonly view: string
  /** The view names its record only where there is a thread. */
  readonly recordPin: string
}

const PAGES: readonly Page[] = [
  { name: 'quote', screen: quoteScreen, type: 'Quote', back: 'Quotes', ready: 'thread-docked', preRead: ['loading', 'error', 'not-found', 'no-permission'], view: './quotes/record/view/QuoteRecordView.tsx', recordPin: "record={thread ? { type: 'Quote', id: quote.id } : undefined" },
  { name: 'price list', screen: priceListScreen, type: 'PriceList', back: 'Price lists', ready: 'thread-prices', noThread: 'no-thread', preRead: ['loading', 'not-found', 'error', 'no-permission'], view: './pricelists/record/view/PriceListRecordView.tsx', recordPin: "record={thread ? { type: 'PriceList', id: list.id } : undefined" },
  { name: 'return', screen: returnScreen, type: 'ReturnAuthorisation', back: 'Returns & repairs', ready: 'rma-thread', noThread: 'rma-no-thread', preRead: [], view: './returns/record/view/RmaRecordView.tsx', recordPin: "record={thread ? { type: 'ReturnAuthorisation', id: rma.id } : undefined" },
  { name: 'repair', screen: returnScreen, type: 'RepairOrder', back: 'Returns & repairs', ready: 'repair-thread', noThread: 'repair-no-thread', preRead: [], view: './returns/repair/view/RepairRecordView.tsx', recordPin: "record={thread ? { type: 'RepairOrder', id: repair.id } : undefined" },
  { name: 'service case', screen: serviceScreen, type: 'ServiceCase', back: 'Warranty & service', ready: 'case', noThread: 'thread-no-right', preRead: ['loading', 'not-found', 'error', 'no-permission'], view: './service/record/view/ServiceRecordView.tsx', recordPin: "record={thread ? { type: 'ServiceCase', id: record.id } : undefined" },
  { name: 'measurement profile', screen: profileScreen, type: 'MeasurementProfile', back: 'Made-to-measure', ready: 'measurements', noThread: 'no-thread', preRead: ['loading', 'error', 'not-found', 'no-permission'], view: './mtm/record/view/ProfileRecordView.tsx', recordPin: "record={model.thread && model.threadRecordId ? { type: 'MeasurementProfile', id: model.threadRecordId } : undefined}" },
]

describe.each(PAGES)('owr-b-5b — the $name: the design band (D12)', (entry) => {
  it('the design band, never the old DetailHeader: ‹ back · title · ref · ONE pill · ONE main · ONE ⋯ after it', () => {
    const { html, band } = page(entry.screen, entry.ready)
    const row = bandOf(html)
    expect(row).toContain('class="fw-rcf-dband"')
    expect(fromBand(html)).not.toContain('nds-detailhdr') // the office shell around a static render draws its own page head before the frame
    const text = textOf(row)
    const title = words(band.title)
    const ref = words(band.ref)
    expect(title.length).toBeGreaterThan(0)
    expect(ref.length).toBeGreaterThan(0)
    const at = [entry.back, title, ref].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), `${at.join(',')} in ${text}`).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    // The title carries no "· sub-part" of the ref any more (R2): the ref is its own words after it.
    expect(title).not.toContain(ref)
    expect(row.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
    expect(row.match(/aria-haspopup="menu"/g)).toHaveLength(1) // ONE ⋯
    const places = ['class="fw-rcf-dtitle"', 'class="fw-rcf-dref"', 'class="nds-pill ', 'aria-haspopup="menu"'].map((part) => row.indexOf(part))
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    if (band.primary) {
      expect(row.match(/class="fw-rcf-primary"/g)).toHaveLength(1) // ONE main
      expect(row.indexOf('aria-haspopup="menu"')).toBeGreaterThan(row.indexOf('class="fw-rcf-primary"'))
      expect(mainOf(row).length).toBeGreaterThan(0)
    }
  })

  it('the band object: design; no chatInBand, no picture, no People; the record named where there is a thread', () => {
    const { band, record } = page(entry.screen, entry.ready)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(record).toEqual({ type: entry.type, id: expect.any(String) })
    expect((record as { id: string }).id.length).toBeGreaterThan(0)
    if (entry.noThread) expect(page(entry.screen, entry.noThread).record, entry.noThread).toBeUndefined()
    expect(source(entry.view)).toContain(entry.recordPin)
  })

  it('with the office chat panel the conversation lives there: no Chat in the band, no dock', () => {
    const { html } = page(entry.screen, entry.ready, { panel: true })
    expect(textOf(bandOf(html))).not.toMatch(/\bChat\b/)
    expect(html).not.toContain('class="fw-rcf-dock"')
  })

  it('every chip is the design\'s flag in its tone (owr-b-12: the outline in its own tone), no button in a chip, no Live word', () => {
    const row = bandOf(page(entry.screen, entry.ready).html)
    const chips = chipsOf(row)
    const flags = [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
    expect(flags.length).toBeGreaterThan(0)
    for (const flag of flags) expect(flag, flag).toMatch(/ fw-band-chip is-(emerald|red|blue|yellow|slate)\b/)
    expect(chips).not.toContain('<button')
    // W12: no Live / freshness word (only the shell's "updates paused" notice, while updates are lost).
    expect(textOf(row)).not.toMatch(/\bLive\b|\bUpdated\b|Not read yet/)
    for (const part of ['fw-q-asof', 'fw-pty-asof', 'fw-rcf-live']) expect(row).not.toContain(part)
  })

  it('the ⋯ lines end with the shell\'s Print (inside the ⋯, never a button) and the ONE Keyboard line', () => {
    const row = bandOf(page(entry.screen, entry.ready).html)
    const lines = linesOf(row)
    expect(lines.slice(-2), lines.join(',')).toEqual(['print', 'keys'])
    expect(lines.filter((line) => line === 'keys')).toHaveLength(1)
    expect(row).not.toContain('fw-band-print')
  })

  it.runIf(entry.preRead.length > 0)('every state before the read draws the same design band (no jump once the record is read)', () => {
    for (const id of entry.preRead) {
      const { html, band } = page(entry.screen, id)
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband"')
      expect(fromBand(html), id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-5b — each page\'s own moves (R2, R6)', () => {
  it('quote, asking for the approval: Ask for approval is the ONE main, the held "Send to customer…" the first ⋯ line with its reasons', () => {
    const row = bandOf(page(quoteScreen, 'below-floor-sales').html)
    expect(mainOf(row)).toMatch(/^Ask for approval/)
    expect(linesOf(row)[0]).toBe('send')
    expect(heldLines(row)).toContain('send')
    expect(row.match(/class="fw-rcf-primary"/g)).toHaveLength(1)
  })

  it('quote, waiting for the approver: Approve is the ONE main, "Reject" (danger) the first ⋯ line', () => {
    const row = bandOf(page(quoteScreen, 'pending-approver').html)
    expect(mainOf(row)).toMatch(/^Approve/)
    expect(linesOf(row)[0]).toBe('reject')
    const view = source('./quotes/record/view/QuoteRecordView.tsx')
    expect(view).toContain("stepLines: [{ id: 'reject', label: t('action.reject'), tone: 'danger'")
    expect(view).toContain("stepLines: [{ id: 'send', label: t('action.send'), disabled: true, description: t(needsApprovalKey(reasons, 'held')")
    expect(view).toContain('...stepLines, // owr-b-5b (R6)')
    expect(view).not.toContain('variant="danger-outline"')
  })

  it('quote: the customer is the ref, no longer "· customer" after the number; its links sit in flags', () => {
    const { html, band } = page(quoteScreen, 'th-257-made-from')
    expect(words(band.title)).not.toContain('·')
    const chips = chipsOf(bandOf(html))
    expect(chips).toContain('/sales/incoming/0190f0e2-5151-7000-8000-000000000042')
    expect(textOf(chips)).toContain('Made from INQ-2026-0042 — Open')
    expect(textOf(chips)).toContain('Customer sees: Quote being prepared')
  })

  it('repair: the kind word left the title for the first chip', () => {
    const { html, band } = page(returnScreen, 'repair-intake')
    expect(words(band.title)).not.toContain('·')
    const chips = chipsOf(bandOf(html))
    const firstTag = chips.slice(chips.indexOf('class="nds-tag '))
    expect(textOf(firstTag).length).toBeGreaterThan(0)
    expect(source('./returns/repair/view/RepairRecordView.tsx')).toMatch(/meta: \(\s*<>\s*<Tag tone="neutral" className=\{chipClassOf\('neutral'\)\}>\s*\{t\(`kind\.\$\{repair\.kind\}`\)\}/)
  })

  it('return and repair: the states before the read (in the containers) draw the design band', () => {
    expect(source('./returns/record/RmaRecord.tsx')).toContain("title: t('record.title'), moreLabel: t('record.more'), design: true }}")
    expect(source('./returns/repair/RepairRecord.tsx')).toContain("title: t('record.repairTitle'), moreLabel: t('record.more'), design: true }}")
  })

  it('the record models lost the fields only the Live word read (R4)', () => {
    expect(source('./pricelists/record/record-model.ts')).not.toMatch(/^\s+(asOf|live): /m)
    const returns = source('./returns/view-model.ts')
    for (const name of ['RmaModel', 'RepairModel']) {
      const body = returns.slice(returns.indexOf(`export interface ${name} {`), returns.indexOf('\n}\n', returns.indexOf(`export interface ${name} {`)))
      expect(body, name).not.toMatch(/readonly (asOf|live): /)
    }
    expect(source('./service/record/view-model.ts')).not.toMatch(/readonly asOf: /)
    expect(source('./mtm/record/view-model.ts')).not.toMatch(/readonly asOf: /)
    for (const view of PAGES.map((entry) => entry.view)) expect(source(view), view).not.toContain('<Freshness')
  })

  it('the measurement profile: the customer "name · code" is the ref; the frame names the chain\'s first revision', () => {
    const { band, record } = page(profileScreen, 'measurements')
    expect(words(band.ref)).toMatch(/ · /)
    expect(record).toEqual({ type: 'MeasurementProfile', id: expect.any(String) })
    expect(source('./mtm/record/ProfileRecord.tsx')).toContain('threadRecordId: firstId')
  })
})
