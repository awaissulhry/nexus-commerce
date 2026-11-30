import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../../../lib/record-frame/chat-panel'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BandSlotContext } from '../../../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, PANEL, PRINT } from '../../../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { record } from '../list/fixtures'
import type { PaymentRecordModel } from './record-model'
import { PaymentRecordView } from './view/PaymentRecordView'

/**
 * owr-b-6c (BASE; plan § 3 D12; brief owr-b-6 § 5 row 37; pattern M) — the payment on the shared record frame's design band (prototype
 * js/ui.js:164-168 bandHTML): ‹ Payments · the bank reference · its customer in plain words · ONE pill (placed state │ payment status) ·
 * (owr-b-22b: no other chip; the received date · method are the first tab's facts) · Place the rest · ⋯ (Refund, Void, Copy reference;
 * owr-b-21: no Print, no Keyboard line). No Live
 * word, no thread (by design: its history is the ledger), so no `record` and no Chat. The harness is owr-b-5a's.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
vi.mock('../../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../../_shared/record-frame/RecordFrame')>()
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

function page(model: PaymentRecordModel, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  let view: ReactNode = createElement(BandSlotContext.Provider, { value: PRINT }, createElement(PaymentRecordView, { model }))
  if (options.panel) view = createElement(ChatPanelContext.Provider, { value: PANEL }, view)
  const html = render(view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
const modelOf = (over: Partial<PaymentRecordModel> = {}): PaymentRecordModel => {
  const made = record('finance', undefined, over)
  if (made.kind !== 'record') throw new Error('a record case')
  return made.record
}

describe('owr-b-6c — the payment on the design band (row 37)', () => {
  it('‹ Payments · CRO-0000-ESEMPIO-41 · its customer · ONE pill (Partly placed) · Place the rest · ONE ⋯', () => {
    const { html, band, record: named } = page(modelOf())
    const drawn = bandOf(html)
    expect(drawn).toContain('class="fw-rcf-dband')
    expect(html).not.toContain('nds-detailhdr')
    expect(inOrder(textOf(drawn), ['Payments', 'CRO-0000-ESEMPIO-41', 'Partly placed', 'Place the rest'])).toBe(true)
    expect(drawn).not.toContain('fw-fin-title-sub') // the customer left the title for the ref
    expect((chipsOf(drawn).match(/class="nds-pill /g) ?? []).length).toBe(1)
    expect([...chipsOf(drawn).matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].every((match) => /\bfw-band-chip is-/.test(match[1]!))).toBe(true)
    expect(drawn.indexOf('aria-haspopup="menu"')).toBeGreaterThan(drawn.indexOf('class="fw-rcf-primary"'))
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(typeof band.ref).toBe('string')
    expect(named).toBeUndefined() // no thread of its own (by design): no record for the chat panel
  })

  // owr-b-22b (B2/B3; brief owr-b-22, the band diet): ONE status and no other chip — "Received <day> · <method>" is no state flag; it left
  // the band, and the day and the method stay the Allocation tab's facts (What arrived: Received on · Method).
  it('owr-b-22b: the chips are the ONE pill alone; the received day and the method are the first tab\'s facts, not the band\'s', () => {
    const model = modelOf()
    const { html } = page(model)
    const drawn = bandOf(html)
    const chips = chipsOf(drawn)
    expect(chipClassesOf(chips)).toHaveLength(1)
    expect(chips.match(/class="nds-pill /g)).toHaveLength(1)
    expect(textOf(chips)).not.toContain('Received')
    expect(textOf(drawn)).not.toMatch(/\bReceived\b/)
    const body = fromBand(html).slice(drawn.length)
    expect(model.tab).toBe('allocation')
    expect(inOrder(textOf(body), ['What arrived', 'Received on', 'Method'])).toBe(true)
    const view = readFileSync(new URL('./view/PaymentRecordView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain("t('payment.meta'")
  })

  it('the ⋯ keeps today\'s lines in today\'s order (Refund, Void (danger), Copy reference); owr-b-21: no Print, no Keyboard line', () => {
    const drawn = bandOf(page(modelOf()).html)
    const lines = linesOf(drawn)
    expect(inOrder(lines.join(' '), ['refund', 'void', 'copy'])).toBe(true)
    expect(lines.at(-1)).toBe('copy') // owr-b-21 (pin moved): Copy reference is the last line
    expect(drawn).toMatch(/data-line="void"[^>]*data-danger="true"/)
  })

  it('no Live word in the band (W12); the live state still holds the refund while offline', () => {
    const drawn = bandOf(page(modelOf()).html)
    expect(drawn).not.toContain('fw-fin-status')
    expect(textOf(drawn)).not.toMatch(/\bLive\b/)
    const view = readFileSync(new URL('./view/PaymentRecordView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('t(`live.${model.live}`)')
    expect(view).toContain("model.live === 'offline'")
  })

  it('the states before the read draw the same design band (loading, failed, not found, no right)', () => {
    for (const payment of [{ status: 'loading' }, { status: 'error', problem: 'problem.read.unavailable' }, { status: 'not_found' }, { status: 'forbidden' }] as PaymentRecordModel['payment'][]) {
      const { html, band } = page(modelOf({ payment }))
      expect(band.design, payment.status).toBe(true)
      expect(html, payment.status).toContain('class="fw-rcf-dband')
      expect(html, payment.status).not.toContain('nds-detailhdr')
    }
  })

  it('with the office chat panel: no Chat, no dock; the view is on the shared frame with the ONE chip class', () => {
    const { html } = page(modelOf(), { panel: true })
    expect(bandOf(html)).not.toContain('aria-controls="fw-chat-panel-x"')
    expect(html).not.toContain('class="fw-rcf-dock"')
    const view = readFileSync(new URL('./view/PaymentRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("_shared/record-frame/RecordFrame'")
    expect(view).toContain("_shared/record-frame/band-chip'")
    expect(view).not.toContain('DetailHeader')
  })
})
