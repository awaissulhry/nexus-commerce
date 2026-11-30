import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../../shell/office/band-slot'
import { bandChatOf } from '../../../_shared/record-frame/model'
import type { RecordBand, RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { workOrder } from '../../_shared/fixtures'
import { recordCase } from './fixtures'
import type { WorkOrderRecordModel } from './record-model'
import { WorkOrderRecordView } from './view/WorkOrderRecordView'

/**
 * owr-b-5a (plan § 3 D12 "the design band + ⋯ only where a page has more actions (Print inside); you see 3 sample bands first"; R2 § 1g,
 * § 2g, § 3 F3) — sample band 3, the WORK ORDER (the design never drew it; it follows the band's rule): ‹ Work orders · the number · its
 * orders and product in plain words · ONE pill · the chips (customer, % done, health, waiting on, the supervisor, rush, batch, revision,
 * due, site) · ONE main (Report finished while released garments wait, else the next step) · ⋯ (the hold, Order files (n), Order thread,
 * Ask the supervisor, Split, the traveller, Change request, Copy number, Preview, Cancel, the shell's Print INSIDE it, the Keyboard
 * line). No Chat drawn for it (the design draws none), no Live.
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

const PRINT: BandSlot = { element: null, print: { href: '/w/DEMO/production/work-orders/wo1?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
function page(model: WorkOrderRecordModel, slot?: BandSlot): { html: string; band: RecordBand } {
  seen.bands.length = 0
  const view = createElement(WorkOrderRecordView, { model, thread: createElement('div', { className: 'stand-in-thread' }, 'messages') })
  const html = render(slot ? createElement(BandSlotContext.Provider, { value: slot }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand }
}
const bandOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The band without its ⋯ lines (what the row itself shows). */
const rowOf = (band: string): string => band.replace(/<ul>[\s\S]*?<\/ul>/g, '')
/** The main's place: from it to the ⋯. */
const mainOf = (band: string): string => band.slice(band.indexOf('class="fw-rcf-primary"'), band.indexOf('class="menu-stand-in"'))
const WO = workOrder('IN_PROGRESS')
const RUNNING = recordCase('manager', 'IN_PROGRESS').record

describe('owr-b-5a sample band 3 — the work order: the design band, its parts in order', () => {
  it('‹ Work orders · WO number · its order and product · ONE pill · the chips · ONE main · then ONE ⋯ (after the main)', () => {
    const { html } = page(RUNNING)
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('nds-detailhdr')
    // The title is the number alone; the order and the product are the band's words after it.
    expect(textOf(band.match(/<h1 class="fw-rcf-dtitle">([\s\S]*?)<\/h1>/)?.[1] ?? '')).toBe(WO.number)
    const text = textOf(rowOf(band))
    const at = ['Work orders', WO.number, WO.orders[0]!.number, WO.style.code].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.indexOf('class="fw-rcf-dref"')).toBeLessThan(band.indexOf('class="fw-rcf-dchips"'))
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
    // ONE main: one button (or link) in the main's place, then the ⋯.
    expect(mainOf(band).match(/<(button|a)\b/g)).toHaveLength(1)
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('class="fw-rcf-primary"'))
  })

  it('the band the page hands the frame: design; no Chat of its own (no `chatInBand`), no picture, no People, a ⋯', () => {
    const { band } = page(RUNNING)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(bandChatOf({ chatInBand: band.chatInBand === true, toPanel: true })).toBe(false)
  })

  it('the row\'s chips hold no act of their own any more: no hold, no Order files, no Order thread (the supervisor fact keeps its own doors)', () => {
    const row = rowOf(bandOf(page(RUNNING).html))
    expect(row).not.toContain('fw-pr-actions')
    expect(textOf(row)).not.toContain('Order files')
    expect(textOf(row)).not.toContain('Order thread')
    expect(textOf(row)).not.toContain('Put on hold')
    expect(textOf(row)).not.toMatch(/\bLive\b/)
  })

  it('the states before the read draw the same design band: no jump once it is read', () => {
    const loading = page({ ...RUNNING, workOrder: { status: 'loading' } })
    expect(loading.band.design).toBe(true)
    expect(loading.html).toContain('class="fw-rcf-dband"')
  })
})

describe('owr-b-5a sample band 3 — nothing lost: every act of today\'s band in the ⋯, Print inside it', () => {
  it('the ⋯ lines in order: Put on hold · Order files (4) · Order thread · Split · the traveller · Copy number · Print · Keyboard', () => {
    const lines = linesOf(bandOf(page(RUNNING, PRINT).html))
    const order = ['hold', 'orderFiles', 'orderThread', 'split', 'traveller', 'copy', 'print', 'keys']
    const at = order.map((id) => lines.indexOf(id))
    expect(at.every((index) => index >= 0), lines.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(textOf(bandOf(page(RUNNING).html))).toContain('Order files (4)')
  })

  it('a held work order: Release the hold is the ⋯ line (the hold\'s second button left the band)', () => {
    const held = recordCase('manager', 'ON_HOLD').record
    const lines = linesOf(bandOf(page(held).html))
    expect(lines).toContain('releaseHold')
    expect(lines).not.toContain('hold')
  })

  it('the shell\'s Print is a line INSIDE the ⋯, never a button in the band', () => {
    const band = bandOf(page(RUNNING, PRINT).html)
    expect(band).not.toContain('fw-band-print')
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
  })

  it('the Order thread line picks the order and shows the thread through the frame (FrameDoors, a child of the frame)', () => {
    const view = readFileSync(new URL('./view/WorkOrderRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<FrameDoors into={frameDoors} />')
    expect(view).toMatch(/actions\?\.orderFiles\?\.onThread\?\.\(orderId\)\s*frameDoors\.current\?\.showThread\?\.\(\)/)
    // The supervisor fact stays a chip (its Change… and Ask are its own doors, the shared part's).
    expect(readFileSync(new URL('./view/BandFacts.tsx', import.meta.url), 'utf8')).toContain('<SupervisorFact face="line"')
  })
})
