import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { SUPPLIERS } from '../parties/_shared/fixtures'
import { countryName } from '../parties/_shared/model'
import { designScreen as orderScreen } from './orders/record/fixtures'
import { designScreen as subcontractScreen } from './subcontracting/record/fixtures'
import { designScreen as claimScreen } from './claims/list/fixtures'
import { designScreen as supplierScreen } from './suppliers/record/fixtures'

/**
 * owr-b-5b (plan § 3 D12 "one band rule for every record"; brief owr-b-5 § 1, § 3 rows 7–10, § 6; prototype ui.js:164-168 bandHTML; the
 * Owner's sample changes owr-b-12 / owr-b-14) — the Purchasing record pages (purchase order, subcontract order, supplier claim, supplier)
 * draw the design band: ‹ back · the title (no "· supplier") · its ref in plain words · ONE pill · the chips, each the design's flag in its
 * tone (chipClassOf) · ONE main · ONE ⋯ after it (the moved buttons first, today's lines, the shell's Print, the Keyboard line last). No Live
 * word, no picture, no People, no `chatInBand`; a page with a thread names its record, so with the office chat panel the band has no Chat.
 * Every state before the read draws the design band.
 */

const PRINT = vi.hoisted(() => ({ href: '/w/DEMO/purchasing/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' })) // hoisted: the vi.mock factories below read it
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
  readonly ready: string
  readonly noThread?: string
  /** The design cases before the read (loading, failed, not found, no right). */
  readonly preRead: readonly string[]
  readonly view: string
  /** The view names its record only where there is a thread. */
  readonly recordPin: string
}

const PAGES: readonly Page[] = [
  { name: 'purchase order', screen: orderScreen, type: 'PurchaseOrder', back: 'Purchase orders', ready: 'thread-docked', preRead: ['loading', 'error', 'not-found', 'no-permission'], view: './orders/record/view/OrderRecordView.tsx', recordPin: "record={thread ? { type: 'PurchaseOrder', id: order.id } : undefined" },
  { name: 'subcontract order', screen: subcontractScreen, type: 'SubcontractOrder', back: 'Subcontract orders', ready: 'thread-docked', preRead: ['loading', 'error', 'not-found', 'forbidden', 'sales'], view: './subcontracting/record/view/SubcontractRecordView.tsx', recordPin: "record={thread ? { type: 'SubcontractOrder', id: order.id } : undefined" },
  { name: 'supplier claim', screen: claimScreen, type: 'SupplierClaim', back: 'Returns & claims', ready: 'record-thread-docked', preRead: ['record-loading', 'record-not-found', 'record-forbidden', 'record-error'], view: './claims/record/view/ClaimRecordView.tsx', recordPin: "record={thread ? { type: 'SupplierClaim', id: claim.id } : undefined" },
  { name: 'supplier', screen: supplierScreen, type: 'Party', back: 'Suppliers', ready: 'thread-docked', noThread: 'thread-no-right', preRead: ['loading', 'not-found', 'no-access'], view: '../parties/_shared/view/PartyRecordView.tsx', recordPin: "record={thread ? { type: config.recordType, id: party.id } : undefined" },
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
    // The title carries no "· supplier" any more (R2): the supplier / workshop is the ref, its own words after it.
    expect(title).not.toContain(ref)
    expect(row).not.toContain('fw-by-title-sub')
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
    expect(chips).not.toContain('fw-by-hint')
    // W12: no Live / freshness word (only the shell's "updates paused" notice, while updates are lost).
    expect(textOf(row)).not.toMatch(/\bLive\b|\bUpdated\b|Not read yet/)
    for (const part of ['fw-pty-asof', 'fw-rcf-live']) expect(row).not.toContain(part)
  })

  it('the ⋯ lines end with the shell\'s Print (inside the ⋯, never a button) and the ONE Keyboard line', () => {
    const row = bandOf(page(entry.screen, entry.ready).html)
    const lines = linesOf(row)
    expect(lines.slice(-2), lines.join(',')).toEqual(['print', 'keys'])
    expect(lines.filter((line) => line === 'keys')).toHaveLength(1)
    expect(row).not.toContain('fw-band-print')
  })

  it('every state before the read draws the same design band (no jump once the record is read)', () => {
    for (const id of entry.preRead) {
      const { html, band } = page(entry.screen, id)
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband"')
      expect(fromBand(html), id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-5b — each page\'s own moves (R2, R6)', () => {
  it('subcontract order at the workshop: Receive back is the ONE main, "Send kit" (beside it until now) the first ⋯ line', () => {
    const row = bandOf(page(subcontractScreen, 'at-workshop').html)
    expect(mainOf(row)).toMatch(/^Receive back/)
    expect(linesOf(row)[0]).toBe('send')
    expect(row.match(/class="fw-rcf-primary"/g)).toHaveLength(1)
    expect(textOf(row.slice(row.indexOf('class="fw-rcf-primary"'), row.indexOf('class="menu-stand-in"')))).not.toContain('Send kit')
    const view = source('./subcontracting/record/view/SubcontractRecordView.tsx')
    expect(view).toContain("...(primary === 'receive' && sendBeside(order) ? [{ id: 'send', label: t('band.act.send'), onSelect: () => open('send'), disabled: !!sendHeld, description: sendHeld ?? undefined }] : []),")
    expect(view).not.toContain("button('send', 'secondary')")
  })

  it('purchase order: What the supplier sees and Preview PDF stay the first lines; "Send a new link" is the main of a sent order, never also a line', () => {
    expect(linesOf(bandOf(page(orderScreen, 'draft').html)).slice(0, 2)).toEqual(['supplierView', 'preview'])
    const sent = bandOf(page(orderScreen, 'sent').html)
    expect(mainOf(sent)).toMatch(/^Send a new link/)
    expect(linesOf(sent)).not.toContain('newLink')
    expect(source('./orders/record/view/OrderRecordView.tsx')).not.toContain("id: 'newLink'")
  })

  it('supplier: "CODE · Country" is the ref; the VAT / fiscal code left the band (the Overview\'s identity card shows them)', () => {
    const own = SUPPLIERS.find((item) => item.code === 'CONCERIA-DEMO')!
    const { html, band } = page(supplierScreen, 'thread-docked')
    expect(words(band.ref)).toBe(`CONCERIA-DEMO · ${countryName(own.country, 'en')}`)
    // The band's words before its acts (the ⋯ stand-in draws its lines in place: Projects (n) IS one of them, as it should be).
    const row = bandOf(html)
    const text = textOf(row.slice(0, row.indexOf('class="fw-rcf-dacts"')))
    if (own.vatNumber) expect(text).not.toContain(own.vatNumber)
    expect(text).not.toContain('Projects (')
    expect(source('../parties/_shared/view/cards.tsx')).toContain("label: t(current.taxMode === 'EXTRA_EU' ? 'field.foreignTaxId' : 'field.vatNumber')")
  })

  it('supplier: Projects (n) is the ⋯ line after Start a project…, before Copy code (ONE builder with the customer); no letters picture', () => {
    const { html, band } = page(supplierScreen, 'thread-docked')
    const lines = linesOf(bandOf(html))
    expect(lines.indexOf('project')).toBeGreaterThanOrEqual(0)
    expect(lines.indexOf('projects')).toBeGreaterThan(lines.indexOf('project'))
    expect(lines.indexOf('copy')).toBeGreaterThan(lines.indexOf('projects'))
    expect(band.picture).toBeUndefined()
    const view = source('../parties/_shared/view/PartyRecordView.tsx')
    expect(view).toContain('usePartyBand(model, party, actions, { more: projectsLineOf(model, party, t) })')
    expect(view).toContain('<ViesMark standing={party.vies} flag />')
  })

  it('supplier: a prospect\'s Approve supplier is the ONE main; holds are the customer\'s (no On hold read here)', () => {
    const row = bandOf(page(supplierScreen, 'prospect').html)
    expect(mainOf(row)).toMatch(/^Approve supplier/)
    expect(source('../parties/_shared/view/PartyRecordView.tsx')).toContain('status: <StatusPill status={party.status} flag />')
  })

  it('the shared gate draws the design band for both records; the customer keeps its own band', () => {
    const view = source('../parties/_shared/view/PartyRecordView.tsx')
    expect(view).toContain("band={{ back: backLink, title, moreLabel: t('record.more'), design: true }}")
    expect(source('../sales/customers/record/view/CustomerRecordView.tsx')).toContain('chatInBand: true')
  })
})
