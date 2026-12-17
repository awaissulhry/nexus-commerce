import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { ApiClient } from '../../api/client'
import { findCustomerStyles, readStyle } from '../../../areas/sales/inquiries/api'
import { linesLeftBy } from '../../../areas/sales/orders/draft/leave-lines'

/** Session 2 PR 2 — the hosts of the draft's grid: nothing is sent, confirmed, closed or left while a typed cell waits or is refused. */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the portal: Send always answers a press (the lead’s points 1 and 2)', () => {
  const page = source('../../../portal/customer/neworder/NewOrderPage.tsx')
  const send = page.slice(page.indexOf('  const send = async () => {'), page.indexOf('  const sendNow = async () => {'))
  it('a cell’s save (`busy`) never makes Send return; Send waits for the typed cells, then goes', () => {
    expect(send).toContain('if (sendingNow.current) return')
    expect(send).toContain("if (await linesDoor.settled('send')) await sendNow()")
    expect(send).not.toMatch(/\bif \(busy\)/)
    const now = page.slice(page.indexOf('  const sendNow = async () => {'), page.indexOf('  const sendNow = async () => {') + 1500)
    expect(now).not.toMatch(/\bif \(busy\)/)
  })
  it('the window is busy while Send runs, not while a cell is saved', () => {
    expect(page).toContain('    busy: sending,\n')
    expect(page).toContain('const sendHeldNow = record ? draftSendHeld(record.request, { preview, offline, busy: false })')
  })
  it('Save and close, Make it small and another draft ask first; the one question stands over the window', () => {
    expect(page).toContain("linesDoor.settled('close')")
    expect(page).toContain("onLeaveLines: () => linesDoor.settled('leave')")
    expect(page).toContain("onOpenDraft: (id) => void linesDoor.settled('leave')")
    expect(page).toContain('<NotSavedWindow ask={linesDoor.ask} />')
  })
})

describe('MONEY WALL: the price columns on an empty order (design 1)', () => {
  it('the draft’s answer decides; before it exists, the session’s price right — never a guess, and no other right', () => {
    const portal = source('../../../portal/customer/neworder/NewOrderPage.tsx')
    expect(portal).toContain("const seesPrices = record ? record.seesPrices : can('money.price')")
    expect(portal).toContain('const prices: LinePrices | null = seesPrices\n')
    const office = source('../../../areas/sales/orders/draft/view/OfficeDraftView.tsx')
    expect(office).toContain('const prices: LinePrices | null = (record ? record.seesPrices : model.priceRight === true)\n')
    expect(source('../../../areas/sales/orders/draft/OfficeDraftPage.tsx')).toContain("priceRight: may('money.price'),")
  })
})

describe('the office: Confirm and leaving the lines', () => {
  const page = source('../../../areas/sales/orders/draft/OfficeDraftPage.tsx')
  it('Confirm opens on every typed cell saved', () => {
    expect(page).toMatch(/onOpen: \(\) =>\s*void settled\('confirm'\)\.then\(\(go\) => \{\s*if \(go\) setTimeout\(\(\) => confirmOrder\.actions\.onOpen\?\.\(\), 0\)/)
    expect(page).toContain('onDoor: linesDoor.onDoor')
    expect(page).toContain('<NotSavedWindow ask={linesDoor.ask} />')
  })
  it('a click that leaves the lines: another page, another draft or another tab; not the same tab, a new window or an anchor', () => {
    const here = { origin: 'https://factory.test', pathname: '/w/SCA/sales/orders/new', search: '?draft=D1&tab=lines' }
    const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }
    const to = (href: string, over = {}) => linesLeftBy({ ...click, ...over }, { href: `${here.origin}${href}`, target: '', download: false }, here)
    expect(to('/w/SCA/sales/orders')).toBe('/w/SCA/sales/orders')
    expect(to('/w/SCA/sales/orders/new?draft=D1&tab=overview')).toBe('/w/SCA/sales/orders/new?draft=D1&tab=overview')
    expect(to('/w/SCA/sales/orders/new?draft=D2&tab=lines')).toBe('/w/SCA/sales/orders/new?draft=D2&tab=lines')
    expect(to('/w/SCA/sales/orders/new?draft=D1&tab=lines&talk=1')).toBeNull()
    expect(to('/w/SCA/sales/orders/new?draft=D1&tab=lines#row')).toBeNull()
    expect(to('/w/SCA/sales/orders', { metaKey: true })).toBeNull()
    expect(linesLeftBy(click, { href: 'https://example.org/', target: '', download: false }, here)).toBeNull()
    expect(linesLeftBy(click, null, here)).toBeNull()
  })
})

describe('the office’s product list (the lead’s e): this customer’s and the open range, asked of the server, never cut at 200', () => {
  it('asks for the customer and reads every page', async () => {
    const asked: Record<string, unknown>[] = []
    const style = (id: string) => ({ id, code: id, name: id, sizes: [], status: 'ACTIVE' })
    const pages = [{ styles: [style('S1')], nextCursor: 'next' }, { styles: [style('S2')], nextCursor: null }]
    const api = {
      get: async (path: string, options: { query: Record<string, unknown>; schema: z.ZodType }) => {
        asked.push({ path, ...options.query })
        return options.schema.parse(pages[asked.length - 1])
      },
    } as unknown as ApiClient
    expect((await findCustomerStyles(api, 'P1')).map((found) => found.id)).toEqual(['S1', 'S2'])
    expect(asked).toEqual([
      { path: '/product/styles', forCustomer: 'P1', status: 'OPEN', limit: 200, cursor: undefined },
      { path: '/product/styles', forCustomer: 'P1', status: 'OPEN', limit: 200, cursor: 'next' },
    ])
  })
  it('the draft page and the Confirm window both read it; the brand wall stands behind it', () => {
    for (const path of ['../../../areas/sales/orders/draft/OfficeDraftPage.tsx', '../../../areas/sales/orders/confirm-row/api.ts']) {
      expect(source(path), path).toContain('findCustomerStyles(api, ')
      expect(source(path), path).toContain('mapStylesOf(all, ')
    }
    expect(source('../../../areas/sales/orders/draft/ConfirmOrderWindow.tsx')).toContain('readStyleChoices(api, office.request.party.id, ')
  })
  it('no office list of products is cut at its first 200 (PR 4, list point 18): the requests, the new request, the order made from a request, the orders sheet', () => {
    const sales = '../../../areas/sales/'
    for (const path of ['inquiries/use-catalogue-order.tsx', 'inquiries/use-inquiry.tsx', 'inquiries/use-new-request.ts', 'orders/list/office-sheet/use-office-sheet.ts'].map((file) => sales + file)) {
      expect(source(path), path).toMatch(/findCustomerStyles\(api, |findEveryStyle\(api/)
      expect(source(path), path).not.toContain('findStyles(')
    }
    expect(source(`${sales}inquiries/api.ts`)).not.toContain('export function findStyles(')
  })
  it('the colours of a product are asked for this customer (none made for another), for the list, a pasted word and the Confirm window', async () => {
    const asked: Record<string, unknown>[] = []
    const api = {
      get: async (path: string, options: { query: Record<string, unknown>; schema: z.ZodType }) => {
        asked.push({ path, ...options.query })
        return options.schema.parse({ style: { id: 'S1', code: 'S1', name: 'S1', sizes: [], status: 'ACTIVE', colourways: [] } })
      },
    } as unknown as ApiClient
    await readStyle(api, 'S1', undefined, 'P1')
    await readStyle(api, 'S1')
    expect(asked).toEqual([{ path: '/product/styles/S1', forCustomer: 'P1' }, { path: '/product/styles/S1', forCustomer: undefined }])
    const draft = source('../../../areas/sales/orders/draft/OfficeDraftPage.tsx')
    expect(draft).toContain('await readStyle(api, styleId, signal, partyId)')
    expect(draft).toContain('customerId: partyId,')
    expect(source('../../../areas/sales/orders/confirm-row/use-lines.ts')).toContain('readStyle(api, styleId, undefined, customerId)')
    expect(source('../../../areas/sales/orders/draft/ConfirmOrderWindow.tsx')).toContain('setCustomerId(office.request.party.id)')
    // Incoming's request and its Confirm, New request, the order typed by hand: one read, never without the customer.
    expect(source('../../../areas/sales/inquiries/use-style-details.ts')).toContain('readStyle(api, styleId, undefined, forCustomer)')
    for (const hook of ['use-inquiry.tsx', 'use-catalogue-order.tsx', 'use-new-request.ts']) expect(source(`../../../areas/sales/inquiries/${hook}`), hook).toContain('useStyleDetails(api, can.styles, ')
    expect(source('../../../areas/sales/orders/new/NewOrderEditor.tsx').match(/getStyle\(api, styleId, undefined, customerId\)/g)).toHaveLength(2)
  })
})
