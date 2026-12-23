import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing'
import { designScreen } from './payables/record/fixtures'
import type { SupplierInvoiceModel } from './payables/record/record-model'
import { SupplierInvoiceView } from './payables/record/view/SupplierInvoiceView'

/**
 * owr-b-6a (BASE; plan § 3 D12 "one band rule for every record", brief owr-b-6 § 1 R1–R11, § 3 row 6) — the SUPPLIER INVOICE's design
 * band (the design never drew it; it follows the band rule of prototype ui.js:164-168, as the invoice sample owr-b-5a / owr-b-12):
 * ‹ Supplier invoices · the number · its supplier (plain words) · ONE pill · the match (owr-b-22b: the ONE flag; source, kind, type,
 * dates, company and credit of are the Lines tab's facts) · ONE main (Approve │ Mark paid │ else As received) · ONE ⋯ (As received while a
 * step leads, the moves, the PDF, Copy number; owr-b-21: no Print, no Keyboard line). No Chat (the page names its record), no picture, no
 * Live word.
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

const recordOf = (id: string): SupplierInvoiceModel => (designScreen.cases.find((item) => item.id === id)!.model as unknown as { record: SupplierInvoiceModel }).record
const invoiceOf = (id: string) => {
  const loaded = recordOf(id).invoice
  return loaded.status === 'ready' ? loaded.value : null
}
/** The bare page (as the office draws it: in the shell's band slot — owr-b-21: no Print in it), with a stand-in thread where the case has one. */
function page(id: string, options: { print?: boolean; panel?: boolean; thread?: boolean } = {}): { html: string; frame: RecordFrameProps; band: RecordBand } {
  seen.frames.length = 0
  const thread = options.thread === false || !invoiceOf(id) ? undefined : createElement('div', { className: 'stand-in-thread' }, 'messages')
  let node: ReactNode = createElement(SupplierInvoiceView, { model: recordOf(id), thread })
  if (options.print !== false) node = createElement(BandSlotContext.Provider, { value: PRINT }, node)
  if (options.panel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  const html = render(node)
  const frame = seen.frames.at(-1)!
  return { html, frame, band: frame.band }
}

describe('owr-b-6a — the supplier invoice: the design band, its parts in order', () => {
  it('‹ Supplier invoices · the number · its supplier · ONE pill · the chips · ONE main · then ONE ⋯ after it; never the old header', () => {
    const { html } = page('approval-ready')
    const value = invoiceOf('approval-ready')!
    const band = bandOf(html)
    const rule = bandRule(html)
    expect(rule).toMatchObject({ design: true, oldHeader: false, pills: 1, mains: 1, menus: 1, menuAfterMain: true, live: false })
    expect(inOrder(textOf(band), ['Supplier invoices', value.number, value.supplier.name])).toBe(true)
    expect(textOf(band)).not.toContain(value.company.name) // owr-b-22b (B3): the company is the first tab's fact, not the band's
    // The supplier is the band's words (`ref`), no longer a second time after the number.
    expect(band).not.toContain('fw-fin-title-sub')
    expect(textOf(/class="fw-rcf-dref">([^<]*)</.exec(band)?.[1] ?? '').trim()).toBe(value.supplier.name)
  })

  it('the band object: design on the ready band; no Chat of its own, no picture, no People; the A key byte-equal (payables pin)', () => {
    const { band } = page('approval-ready')
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    const view = readFileSync(new URL('./payables/record/view/SupplierInvoiceView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("keys: [{ keys: ['A'], label: t('keys.approve') }]")
  })

  it('the states before the read (loading, failed, not found, no right) draw the design band too: no jump once it is read', () => {
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      const { html, band } = page(id)
      expect(band.design, id).toBe(true)
      expect(bandOf(html), id).toContain('class="fw-rcf-dband')
      expect(html, id).not.toContain('fw-rcf-hdr')
    }
  })

  // owr-b-22b (B2/B3; brief owr-b-22, the band diet): the chips are the ONE status + ONE state flag, the match — only while it waits or is
  // wrong (not mapped yet, differences, waiting goods — the list's Match column); Matched and No PO draw the pill alone (B2: a flag only
  // while true). The source, kind, SDI type, dates, company and credited invoice left the band for the first tab's facts (InvoiceFacts).
  const MATCH_WORD = { PENDING: 'Not mapped yet', MATCHED: 'Matched', DIFFERENCES: 'Differences', NO_PO: 'No PO', WAITING_GOODS: 'Waiting goods' } as const
  it('the chips while the match waits or is wrong: the ONE pill, then the match flag — and nothing else; each DS chip the design\'s flag', () => {
    for (const [id, status] of [['lines-unmapped', 'PENDING'], ['lines', 'DIFFERENCES'], ['match-waiting', 'WAITING_GOODS']] as const) {
      const value = invoiceOf(id)!
      expect(value.matchStatus, id).toBe(status)
      const chips = chipsOf(bandOf(page(id).html))
      expect(chips.match(/class="nds-pill /g), id).toHaveLength(1)
      expect(chipClassesOf(chips), id).toHaveLength(2)
      expect(textOf(chips), id).toContain(MATCH_WORD[status])
      for (const word of ['SDI', 'E-mail', 'Typed', 'Credit note', 'Issued', value.company.name]) expect(textOf(chips), `${id} ${word}`).not.toContain(word)
      expect(chips, id).not.toContain('<a ') // the credited invoice is no link in the band any more
      expect(unflaggedOf(chips), id).toEqual([]) // the status and every chip: `fw-band-chip is-<tone>` (owr-b-16's band-chip.ts)
      expect(chips, id).toMatch(/class="nds-pill [^"]*fw-band-chip is-(?:emerald|red|blue|yellow|slate)/)
      expect(chips.indexOf('class="nds-pill '), id).toBeLessThan(chips.indexOf('class="nds-tag '))
      expect(chips, id).not.toContain('<button') // no button inside a chip
    }
  })

  it('the chips in a good state (Matched │ No PO): the ONE pill alone — no match flag', () => {
    for (const [id, status] of [['approval-ready', 'MATCHED'], ['lines-typed', 'NO_PO']] as const) {
      expect(invoiceOf(id)!.matchStatus, id).toBe(status)
      const chips = chipsOf(bandOf(page(id).html))
      expect(chips.match(/class="nds-pill /g), id).toHaveLength(1)
      expect(chipClassesOf(chips), id).toHaveLength(1)
      expect(chips, id).not.toContain('class="nds-tag ')
      expect(textOf(chips), id).not.toContain(MATCH_WORD[status])
      expect(unflaggedOf(chips), id).toEqual([])
    }
  })

  it('owr-b-22b (B3): the source, the match in words, the kind, the dates and the company are the first tab\'s facts (Lines), under the band', () => {
    const { html } = page('lines')
    expect(recordOf('lines').tab).toBe('lines')
    const value = invoiceOf('lines')!
    const band = bandOf(html)
    const body = fromBand(html).slice(band.length)
    const sourceWord = { SDI: 'SDI', EMAIL: 'E-mail', MANUAL: 'Typed' }[value.source]
    // the facts card, from its first label on (the tabs before it say "Match" too)
    const factsOf = (text: string): string => text.slice(Math.max(0, text.indexOf('Source')))
    expect(textOf(body)).toContain('Source')
    expect(inOrder(factsOf(textOf(body)), ['Source', sourceWord, 'Match', MATCH_WORD[value.matchStatus], 'Kind', 'Date', 'Issued', 'received', 'Company', value.company.name])).toBe(true)
    // a good state reads in words too: the typed foreign invoice without PO says "No PO" in its facts, though its band draws no flag
    const typed = page('lines-typed')
    const typedBody = textOf(fromBand(typed.html).slice(bandOf(typed.html).length))
    expect(typedBody).toContain('Source')
    expect(inOrder(factsOf(typedBody), ['Source', 'Match', 'No PO', 'Kind'])).toBe(true)
    for (const word of ['Issued', value.company.name]) expect(textOf(band), word).not.toContain(word)
    const tabs = readFileSync(new URL('./payables/record/view/RecordTabs.tsx', import.meta.url), 'utf8')
    expect(tabs).toContain('<InvoiceFacts invoice={invoice} model={model} actions={actions} />')
    expect(tabs).toMatch(/t\('record\.creditOf', \{ number: invoice\.creditOf\.number \}\)/)
    for (const lang of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${lang}/finance-payables.json`, import.meta.url), 'utf8')) as { record: Record<string, unknown> }
      expect(typeof words.record.company, lang).toBe('string')
    }
  })

  it('no Live word in the band (W12): the page\'s own live word is gone, and the model no longer carries it', () => {
    const band = bandOf(page('approval-ready').html)
    expect(band).not.toContain('fw-fin-status')
    for (const word of ['Live', 'Connecting…', 'Refreshes every 30 s', 'Offline — reading again when back']) expect(textOf(band), word).not.toContain(word)
    expect(readFileSync(new URL('./payables/record/record-model.ts', import.meta.url), 'utf8')).not.toMatch(/^\s+readonly live: /m)
    expect(readFileSync(new URL('./payables/record/SupplierInvoiceRecord.tsx', import.meta.url), 'utf8')).not.toContain('const live = useLive(')
  })
})

describe('owr-b-6a — the supplier invoice: ONE main, As received moved (owr-b-21: no Print, no Keyboard line)', () => {
  it('RECEIVED: Approve is the main; As received is the TOP line of the ⋯ (R6); no Print, no Keyboard line', () => {
    expect(invoiceOf('approval-ready')!.status).toBe('RECEIVED')
    const band = bandOf(page('approval-ready').html)
    expect(mainOf(band)).toMatch(/^Approve/)
    const lines = linesOf(band)
    expect(lines[0]).toBe('asReceived')
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    expect(inOrder(lines.join(' '), ['asReceived', 'dispute', 'copy'])).toBe(true)
  })

  it('APPROVED: Mark paid is the main, As received the top line', () => {
    expect(invoiceOf('approval-approved')!.status).toBe('APPROVED')
    const band = bandOf(page('approval-approved').html)
    expect(mainOf(band)).toMatch(/^Mark paid/)
    expect(linesOf(band)[0]).toBe('asReceived')
  })

  it('no step due (paid): As received stays the ONE main (R7, a lone button) and is no ⋯ line', () => {
    const value = invoiceOf('payment-paid')!
    expect(['RECEIVED', 'APPROVED']).not.toContain(value.status)
    const band = bandOf(page('payment-paid').html)
    expect(mainOf(band)).toMatch(/As received/)
    expect(linesOf(band)).not.toContain('asReceived')
    expect(band.match(/class="fw-rcf-primary"/g)).toHaveLength(1)
  })

  it('owr-b-21 (pin moved; the Owner, 2026-11-30): no Print at all — never a button in the band, never a line in the ⋯', () => {
    const band = bandOf(page('approval-ready').html)
    expect(band).not.toContain('fw-band-print')
    expect(linesOf(band)).not.toContain('print')
  })
})

describe('owr-b-6a — the supplier invoice names its record: with the office chat panel, no Chat in its band', () => {
  it('a page with a thread passes record = SupplierInvoice + its id; without a thread none', () => {
    expect(page('thread-docked').frame.record).toEqual({ type: 'SupplierInvoice', id: invoiceOf('thread-docked')!.id })
    expect(page('thread-none', { thread: false }).frame.record).toBeUndefined()
  })

  it('with the chat panel the band draws no Chat (no dock door, no panel door)', () => {
    const band = bandOf(page('thread-docked', { panel: true }).html)
    expect(band).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
    expect(textOf(band)).not.toMatch(/\bChat\b|\bThread\b/)
  })
})
