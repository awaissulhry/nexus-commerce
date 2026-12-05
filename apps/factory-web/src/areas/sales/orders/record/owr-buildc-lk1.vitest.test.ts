import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { todayIn } from '../../../../lib/order-draft/model'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { order } from '../_demo/fixtures'
import type { Order } from '../api'
import { DraftOverview } from '../draft/view/DraftOverview'
import { base } from './fixtures'
import type { OrderRecordModel } from './record-model'
import { LinkRow } from './view/overview/FlowParts'
import { LinkedCard } from './view/overview/LinkedCard'

/**
 * owr-buildc-lk1 — the last walk (look/BUILD-C.md difference 1; the lead's A, 2026-12-05): the CONFIRMED page's Linked records drew the
 * shared overview kit's label / value list, while P (rec.js:110-113 `.linkrow`) and the Draft / Sent page draw boxed rows — an icon, the
 * words with the record in bold, ›. Now both order pages draw the ONE row (FlowParts LinkRow, its look flow-parts.css `.fw-flow-link`, the
 * Draft page's own rule moved, unchanged). The older face (a design case without the flow) keeps its list.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
type Flow = NonNullable<OrderRecordModel['flow']>
const FLOW = { legs: null, baskets: null } as unknown as Flow
const wo = (n: number, status: string, value: Order) => ({ id: `0190f0e2-9191-7000-8000-0000000000${n}`, number: `WO-000${n}`, status, siteId: value.chain.workOrders[0]?.siteId ?? 'site-1', releasedAt: null })
const VALUE: Order = (() => {
  const value = order('IN_PRODUCTION')
  return { ...value, chain: { ...value.chain, workOrders: [wo(21, 'RELEASED', value), wo(23, 'DRAFT', value)] } }
})()
const modelOf = (over: Partial<OrderRecordModel> = {}): OrderRecordModel => {
  const record = base('owner', VALUE, { tab: 'overview' }).record
  return { ...record, can: { ...record.can, price: true, pricelists: true }, flow: FLOW, deliverTo: { name: 'Rider Example', line: 'Via Esempio 1, 00000 Example (MI)' }, ...over } as unknown as OrderRecordModel
}
const rowsOf = (html: string): string[] => html.match(/<(a|div) class="fw-flow-link"[^]*?<\/\1>/g) ?? []

describe('owr-buildc-lk1: the confirmed page\'s Linked records are the Draft / Sent page\'s boxed rows (P rec.js:110-113)', () => {
  it('the real page: Work orders · Customer · Deliver directly to · Agreed prices, each ONE boxed row; no kit list; the count unchanged', () => {
    const model = modelOf()
    const html = render(createElement(LinkedCard, { order: VALUE, model }), 'en')
    const rows = rowsOf(html)
    expect(rows).toHaveLength(4)
    expect(html).not.toContain('fw-so-ov-list')
    expect(html).not.toContain('fw-so-ov-row')
    // Work orders: the first DRAFT work order's page (the lead's A), its value bold.
    expect(rows[0]).toContain(`href="${model.prefix}/production/work-orders/0190f0e2-9191-7000-8000-000000000023"`)
    expect(textOf(rows[0] ?? '')).toBe('Work orders 2 · 1 in work · 1 draft')
    expect(rows[0]).toMatch(/Work orders <b>2 · 1 in work · 1 draft<\/b>/)
    // Customer <b>name</b> › (P), Deliver directly to <b>name</b> + its small address line, no door (P: a div, no ›).
    expect(rows[1]).toContain(`href="${model.prefix}/sales/customers/${encodeURIComponent(VALUE.partyId)}"`)
    expect(rows[1]).toMatch(/Customer <b>[^<]+<\/b>/)
    expect(rows[2]).toMatch(/^<div class="fw-flow-link">/)
    expect(rows[2]).toContain('Deliver directly to <b>Rider Example</b><small>Via Esempio 1, 00000 Example (MI)</small>')
    expect(rows[3]).toContain(`href="${model.prefix}/finance/agreed-prices"`)
    expect(textOf(rows[3] ?? '')).toBe(`Agreed prices ${todayIn().slice(0, 4)}`)
    // A door ends with its › icon; the plain row has none (each row: its icon first).
    for (const [index, row] of rows.entries()) expect((row.match(/<svg/g) ?? []).length, `row ${index}`).toBe(index === 2 ? 1 : 2)
    expect(html).toContain('<span class="fw-sec-n">4</span>') // Work orders · Customer · Deliver directly to · Agreed prices
  })

  it('no price grain: no Agreed prices row; Italian words', () => {
    const record = base('owner', VALUE, { tab: 'overview' }).record
    const html = render(createElement(LinkedCard, { order: VALUE, model: modelOf({ can: { ...record.can, price: false, pricelists: true } } as Partial<OrderRecordModel>) }), 'it')
    expect(html).not.toContain('/finance/agreed-prices')
    expect(rowsOf(html)).toHaveLength(3)
    expect(html).toMatch(/Cliente <b>/)
  })

  it('the older face (no flow) keeps the kit\'s list, node for node — no boxed row', () => {
    const html = render(createElement(LinkedCard, { order: VALUE, model: modelOf({ flow: null } as Partial<OrderRecordModel>) }), 'en')
    expect(html).toContain('fw-so-ov-list')
    expect(html).not.toContain('fw-flow-link')
    expect(textOf(html)).toContain('Shipments')
  })

  it('the Draft / Sent page draws the same ONE row: Customer and Agreed prices', () => {
    const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001' } as never })
    const html = render(createElement(DraftOverview, { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines', agreedPrices: true }), 'en')
    const rows = rowsOf(html)
    expect(rows.map((row) => textOf(row))).toEqual(['Customer Brand Alpha S.r.l.', `Agreed prices ${todayIn().slice(0, 4)}`])
    expect(rows[0]).toContain('href="/w/SCA/sales/customers/party-1"')
    expect(html).not.toContain('fw-dov-link')
  })

  it('LinkRow alone: a door is a link with its ›; `tab` keeps the order\'s tab link; no href: a plain row', () => {
    const icon = () => createElement('svg')
    const door = render(createElement(LinkRow, { icon: icon as never, href: '/w/SCA/x', children: 'Words' }), 'en')
    expect(door).toMatch(/^<a class="fw-flow-link" href="\/w\/SCA\/x">/)
    const plain = render(createElement(LinkRow, { icon: icon as never, sub: 'Second line', children: 'Words' }), 'en')
    expect(plain).toBe('<div class="fw-flow-link"><svg></svg><span class="fw-flow-link-grow">Words<small>Second line</small></span></div>')
  })

  it('ONE shared part, no copy: both pages import it; the look lives once (flow-parts.css), the Draft page\'s old rule is gone', () => {
    expect(read('areas/sales/orders/record/view/overview/LinkedCard.tsx')).toContain("import { AgreedPricesLinkRow, LinkRow, RemakeLinkRow } from './FlowParts'")
    expect(read('areas/sales/orders/draft/view/DraftOverview.tsx')).toContain("import { AgreedPricesLinkRow, LinkRow, RemakeLinkRow } from '../../record/view/overview/FlowParts'")
    const css = read('areas/sales/orders/record/view/overview/flow-parts.css')
    expect(css).toContain('.fw-flow-link { display: flex; align-items: center; gap: var(--nds-space-10); padding: var(--nds-space-8) var(--nds-space-10); border-radius: var(--nds-radius-lg); background: var(--nds-surface-raised); border: 1px solid var(--nds-border-subtle);')
    const files: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(tsx?|css)$/.test(name) && !/\.test\./.test(name)) files.push(path)
      }
    }
    walk(SRC)
    expect(files.filter((file) => readFileSync(file, 'utf8').includes('fw-dov-link'))).toEqual([])
    expect(files.filter((file) => /\.fw-flow-link \{/.test(readFileSync(file, 'utf8')))).toHaveLength(1)
  })
})
