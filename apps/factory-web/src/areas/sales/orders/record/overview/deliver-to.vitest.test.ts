import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { abilitiesOf } from '../../model'
import { deliverToViewOf, fetchDeliverTo } from './use-deliver-to'

/**
 * owr-s2-7 (R3 § 1 A + C, § 5h; prototype rec.js:111-112 + :681) — the office order's "Deliver directly to …" row and its price doors,
 * and their walls: the factory reads NOTHING of the brand's book but the delivery name + address the brand put on THIS order (S3's copy,
 * GET /sales/orders/:orderId/deliver-to); the price doors need pricelists.view AND the price grain (Sales holds pricelists.view without
 * the grain; the designer and the floor hold neither). Written, not run (Owner rule).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '../../../../..')
const read = (file: string) => readFileSync(join(HERE, file), 'utf8')

/** Every source file under a folder of apps/factory-web/src (tests left out: they may name what they forbid). */
function sources(folder: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
    }
  }
  walk(join(SRC, folder))
  return out
}

function recording(answer: unknown) {
  const calls: { method: string; path: string }[] = []
  const reply = async (method: string, path: string, options?: { schema?: { parse(value: unknown): unknown } }) => {
    calls.push({ method, path })
    return (options?.schema ? options.schema.parse(answer) : answer) as never
  }
  const api: ApiClient = {
    request: (method, path, options) => reply(method, path, options),
    get: (path, options) => reply('GET', path, options),
    post: (path, options) => reply('POST', path, options),
    bytes: async () => new Uint8Array([1]),
  }
  return { api, calls }
}

const COPY = { name: 'Marco Milano', lines: 'Via Esempio 12', postcode: '20100', city: 'Milano', country: 'IT', phone: null, line: 'Via Esempio 12, 20100 Milano, IT', recordType: 'SalesOrder', since: '2026-11-30T08:00:00.000Z' }

describe('owr-s2-7 step 1 — the office order\'s "Deliver directly to …" (S3\'s copy on the order)', () => {
  it('reads S3\'s ONE office route for this order and draws the name and the one line, nothing else', async () => {
    const { api, calls } = recording({ deliverTo: COPY })
    const answer = await fetchDeliverTo(api, 'so-1')
    expect(calls).toEqual([{ method: 'GET', path: '/sales/orders/so-1/deliver-to' }])
    const view = deliverToViewOf(answer)
    expect(view).toEqual({ name: 'Marco Milano', line: 'Via Esempio 12, 20100 Milano, IT' })
    expect(Object.keys(view ?? {}).sort()).toEqual(['line', 'name'])
  })

  it('no copy on the order (Deliver directly off, no book): no row', async () => {
    const { api } = recording({ deliverTo: null })
    expect(deliverToViewOf(await fetchDeliverTo(api, 'so-1'))).toBeNull()
    expect(deliverToViewOf(null)).toBeNull()
  })

  it('the row is drawn without a door (nothing of the book to open) and read with the order, again when it is read again', () => {
    const card = read('../view/overview/LinkedCard.tsx')
    expect(card).toMatch(/\{model\.deliverTo \? \(\s*<Row label=\{f\('linked\.deliverTo'\)\}>\s*<span>\s*<strong>\{model\.deliverTo\.name\}<\/strong> · \{model\.deliverTo\.line\}/)
    expect(read('./use-deliver-to.ts')).toContain('}, [api, orderId, version, enabled])')
    expect(read('../OrderRecord.tsx')).toContain("useDeliverTo(api, order.status === 'ready' ? order.value : null, session.permissions.includes('orders.view'))")
  })

  it('BOOK WALL: no office page, shell or shared part calls the brand\'s book (only the portal does; the office has its one copy route)', () => {
    for (const file of [...sources('areas'), ...sources('shell'), ...sources('lib')]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/\/portal\/brand-book/)
    }
  })
})

describe('owr-s2-7 step 2 — the office price doors: pricelists.view AND the price grain', () => {
  it('the owner (both) sees them; Sales (pricelists.view, no grain), the designer and the floor do not', () => {
    const owner = abilitiesOf(['orders.view', 'pricelists.view', 'pricelists.manage', 'money.price'])
    const sales = abilitiesOf(['orders.view', 'orders.manage', 'pricelists.view'])
    const designer = abilitiesOf(['orders.view.own'])
    const doors = (can: { price: boolean; pricelists?: boolean }) => can.price && can.pricelists === true
    expect(doors(owner)).toBe(true)
    expect(doors(sales)).toBe(false)
    expect(doors(designer)).toBe(false)
  })

  it('Linked records "Agreed prices <year>" and Money › Price check "Open Prices" both ask for the two (never pricelists.view alone)', () => {
    const card = read('../view/overview/LinkedCard.tsx')
    expect(card).toContain('{model.can.price && model.can.pricelists ? (')
    expect(card).toContain("href={`${model.prefix}/finance/agreed-prices`}")
    const check = read('../money/view/PriceCheckSection.tsx')
    expect(check).toContain('model.can.price && model.can.pricelists ? (')
    expect(check).toContain('href={`${model.prefix}/finance/prices-by-customer`}')
  })

  it('the words exist in en and it', () => {
    const flow = (locale: string) => JSON.parse(readFileSync(join(SRC, `../messages/${locale}/order-record-flow.json`), 'utf8')) as { linked: Record<string, string> }
    const orders = (locale: string) => JSON.parse(readFileSync(join(SRC, `../messages/${locale}/orders.json`), 'utf8')) as { priceCheck: { card: Record<string, string> } }
    for (const locale of ['en', 'it']) {
      for (const key of ['deliverTo', 'prices', 'agreed']) expect(flow(locale).linked[key], `${locale} linked.${key}`).toBeTruthy()
      expect(flow(locale).linked.agreed).toContain('{year}')
      expect(orders(locale).priceCheck.card.openPrices, `${locale} openPrices`).toBeTruthy()
    }
    expect(flow('en').linked.deliverTo).toBe('Deliver directly to')
    expect(orders('en').priceCheck.card.openPrices).toBe('Open Prices')
  })
})
