import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../../shell/office/band-slot'
import { bandChatOf } from '../../../_shared/record-frame/model'
import type { RecordBand, RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { TD04_ISSUED } from '../daily/demo/fixtures'
import { designScreen } from './fixtures'
import type { InvoiceRecordModel } from './record-model'
import { InvoiceRecordView } from './view/InvoiceRecordView'

/**
 * owr-b-5a (plan § 3 D12 "the design band + ⋯ only where a page has more actions (Print inside); you see 3 sample bands first"; R2 § 1g,
 * § 2g, § 3 F3) — sample band 2, the INVOICE (the design never drew it; it follows the band's rule): ‹ Invoices · the number (a draft:
 * "Draft · <type>") · its customer in plain words · ONE pill · the chips (type, paid / late, deadlines, issue day, orders) · ONE main
 * (the next step by state; an issued credit note's Refund while no step is due) · ⋯ (the files, credit / debit note, Refund, Delete a
 * draft, Copy the number, the shell's Print INSIDE it, the Keyboard line). No Chat drawn for it (the design draws none), no Live.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[] }))
vi.mock('../../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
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
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

const recordOf = (id: string): InvoiceRecordModel => (designScreen.cases.find((item) => item.id === id)!.model as unknown as { record: InvoiceRecordModel }).record
const PRINT: BandSlot = { element: null, print: { href: '/w/DEMO/finance/invoices/i1?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
function page(model: InvoiceRecordModel, slot?: BandSlot): { html: string; band: RecordBand } {
  seen.bands.length = 0
  const view = createElement(InvoiceRecordView, { model, thread: createElement('div', { className: 'stand-in-thread' }, 'messages') })
  const html = render(slot ? createElement(BandSlotContext.Provider, { value: slot }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand }
}
const bandOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The band's ONE main button: its words (from the main's place to the ⋯). */
const mainOf = (band: string): string => textOf(band.slice(band.indexOf('class="fw-rcf-primary"'), band.indexOf('class="menu-stand-in"')))
const DELIVERED = recordOf('thread-docked')
const NAME = DELIVERED.invoice.status === 'ready' ? DELIVERED.invoice.value.party.legalName : ''

describe('owr-b-5a sample band 2 — the invoice: the design band, its parts in order', () => {
  it('‹ Invoices · FT-2026-00031 · its customer · ONE pill · the type chip · Record payment · then ONE ⋯ (after the main button)', () => {
    const { html } = page(DELIVERED)
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('nds-detailhdr')
    const text = textOf(band)
    const at = ['Invoices', 'FT-2026-00031', NAME, 'TD01', 'Record payment'].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('Record payment'))
    // The customer is the band's words, no longer a second time after the number.
    expect(band).not.toContain('fw-fin-title-sub')
  })

  it('the band the page hands the frame: design; no Chat of its own (no `chatInBand`), no picture, no People, a ⋯ (it has acts)', () => {
    const { band } = page(DELIVERED)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    // Once the conversation lives in the chat panel, Chat leaves this band (the top bar's Chat opens it at the invoice).
    expect(bandChatOf({ chatInBand: band.chatInBand === true, toPanel: true })).toBe(false)
  })

  it('a draft: "Draft · <type>", Check and issue as the main, Delete the draft in the ⋯', () => {
    const { html } = page(recordOf('draft-ready'))
    const band = bandOf(html)
    expect(textOf(band)).toMatch(/Draft · /)
    expect(mainOf(band)).toMatch(/^Check and issue/)
    expect(linesOf(band)).toContain('delete')
  })

  it('no Live in the band (W12): the invoice\'s own live word is gone, and the model no longer carries it', () => {
    const band = bandOf(page(DELIVERED).html)
    expect(band).not.toContain('fw-fin-status')
    expect(band).not.toContain('fw-rcf-live')
    expect(textOf(band)).not.toMatch(/\bLive\b/)
    expect(readFileSync(new URL('./record-model.ts', import.meta.url), 'utf8')).not.toMatch(/^\s+live: LiveState/m)
  })

  it('the states before the read (loading, failed, not found, no right) draw the same design band: no jump once it is read', () => {
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      const { html, band } = page(recordOf(id))
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband"')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-5a sample band 2 — nothing lost: every act of today\'s band in the ⋯, Print inside it', () => {
  it('the ⋯ lines in order: View the XML · Download the XML · the courtesy PDF · Create a credit note · Copy the number · Print · Keyboard', () => {
    const lines = linesOf(bandOf(page(DELIVERED, PRINT).html))
    const order = ['xml-view', 'xml', 'pdf', 'credit', 'copy', 'print', 'keys']
    const at = order.map((id) => lines.indexOf(id))
    expect(at.every((index) => index >= 0), lines.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('the shell\'s Print is a line INSIDE the ⋯, never a button in the band', () => {
    const band = bandOf(page(DELIVERED, PRINT).html)
    expect(band).not.toContain('fw-band-print')
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
  })

  it('an issued credit note: Refund is the ONE main while no step is due; with a step due (Send to SDI) Refund is a line of the ⋯', () => {
    const refund = page(recordOf('w2a-td04-refund'))
    expect(mainOf(bandOf(refund.html))).toMatch(/^Refund/)
    expect(linesOf(bandOf(refund.html))).not.toContain('refund')
    const issued = { ...recordOf('w2a-td04-refund'), invoice: { status: 'ready' as const, value: { ...TD04_ISSUED, status: 'ISSUED' as const } } }
    const due = bandOf(page(issued).html)
    expect(mainOf(due)).toMatch(/^Send to SDI/)
    expect(linesOf(due)).toContain('refund')
    // ONE main: never two buttons before the ⋯.
    const view = readFileSync(new URL('./view/InvoiceRecordView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('<span className="fw-fin-actions">')
    expect(view).toContain('const refundMain = refundable && !primary')
  })
})
