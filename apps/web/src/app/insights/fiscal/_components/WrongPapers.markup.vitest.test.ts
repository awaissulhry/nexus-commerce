import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement('a', { href }, children as never) }))
import { WrongPapersList, type WrongPapersAnswer } from './WrongPapers'

const invoice = (number: string, onPaper: number, right: number | null) => ({ number, issued: '2026-12-02', orderId: `id-${number}`, orderNo: `TEST-${number}`, currency: 'EUR', onPaper, right, difference: right === null ? null : onPaper - right, saleDay: '2026-12-01', why: 'a line with 2 or more pieces was counted more than once' })
const show = (list: Partial<WrongPapersAnswer>, more: object = {}) => renderToStaticMarkup(createElement(WrongPapersList, { list: { invoices: [], orders: [], days: [], ...list }, saving: false, problem: null, onSave: () => {}, ...more }))

describe('the papers with a wrong sum on the fiscal page', () => {
  it('shows nothing when every paper is right', () => expect(show({})).toBe(''))
  it('names both sums, the door to the order, and the day that can be too high', () => {
    const html = show({ invoices: [invoice('1', 20000, 10000)], days: [{ day: '2026-12-01', invoices: 1, orders: 0, tooHigh: 10000 }] })
    for (const words of ['1 invoice shows too much', '€200.00', '€100.00', 'href="/orders/id-1"', '1 Dec 2026', 'Nexus does not know what was typed', 'Download for the accountant']) expect(html).toContain(words)
  })
  it('says "a wrong sum" when one shows too little, and "Not known" when nobody can say it', () => {
    const html = show({ invoices: [invoice('1', 10000, 10500), invoice('2', 16000, null)] })
    expect(html).toContain('2 invoices show a wrong sum')
    expect(html).toContain('-€5.00')
    expect(html).toContain('Not known')
  })
  it('without a wrong invoice it still names the orders that stood too high on our pages', () => {
    expect(show({ orders: [{}, {}] })).toContain('2 eBay orders showed too much on the pages of Nexus')
  })
})
