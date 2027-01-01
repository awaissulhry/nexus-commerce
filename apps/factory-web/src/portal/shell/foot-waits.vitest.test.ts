import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../lib/design/design-screen'
import { renderView, textOf } from '../../lib/record-thread/parts/testing'
import { designScreen as account } from '../customer/account/fixtures'
import { designScreen as catalogue } from '../customer/catalogue/fixtures'
import { designScreen as documents } from '../customer/documents/fixtures'
import { designScreen as home } from '../customer/home/fixtures'
import { designScreen as order } from '../customer/orders/record/fixtures'
import { designScreen as people } from '../customer/people/fixtures'
import { designScreen as repair } from '../customer/returns/repair/fixtures'
import { designScreen as returned } from '../customer/returns/record/fixtures'
import { designScreen as returns } from '../customer/returns/fixtures'
import { designScreen as samples } from '../customer/samples/fixtures'
import { designScreen as accountant } from '../guest/accountant/fixtures'
import { designScreen as supplierDocuments } from '../supplier/documents/fixtures'
import { designScreen as announce } from '../supplier/deliveries/announce/fixtures'
import { designScreen as deliveries } from '../supplier/deliveries/fixtures'
import { designScreen as notice } from '../supplier/deliveries/notice/fixtures'
import { designScreen as supplierHome } from '../supplier/home/fixtures'
import { designScreen as jobs } from '../supplier/jobs/fixtures'
import { designScreen as job } from '../supplier/jobs/record/fixtures'
import { designScreen as supplierOrders } from '../supplier/orders/fixtures'
import { designScreen as supplierOrder } from '../supplier/orders/record/fixtures'
import { designScreen as profile } from '../supplier/profile/fixtures'
import { RequestOrderView, type RequestOrderViewModel } from '../customer/orders/view/RequestOrderView'
import { FOOT_WAITS, FootWaits } from './FootWaits'

/** The pages of the portal, each with a case "loading" and, first, one with everything there. */
const PAGES: Readonly<Record<string, unknown>> = { home, order, catalogue, documents, people, account, samples, returns, returned, repair, supplierHome, supplierOrders, supplierOrder, jobs, job, deliveries, notice, announce, supplierDocuments, profile, accountant }

const draw = (screen: unknown, id: string | null): string => {
  const { cases, view } = screen as DesignScreen<unknown>
  return renderView(view as never, (id ? cases.find((one) => one.id === id)! : cases[0]!).model as never)
}

describe('the foot of the portal comes with the page', () => {
  it.each(Object.keys(PAGES))('%s: not shown while the page is read, there with it', (name) => {
    expect(draw(PAGES[name], 'loading')).toContain(FOOT_WAITS)
    const there = draw(PAGES[name], null)
    expect(there).not.toContain(FOOT_WAITS)
    expect(there).toContain('<footer class="fw-pfoot">')
  })

  it('a card that is asked again holds nothing: only its first reading keeps what stands under it, and the foot, unseen', () => {
    for (const path of ['../shared/account/view/AccountCard.tsx', './view/TasksView.tsx', '../supplier/home/view/SupplierHomeView.tsx']) {
      const part = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(part, path).toContain("useFirstReads(")
      expect(part, path).toContain('{first ? <FirstRead /> : null}')
      expect(part, path).toContain('{first ? <FootWaits /> : null}')
    }
  })

  it('an order that was sent and not confirmed: grey rows while it is read, never an empty page', () => {
    const html = renderView(RequestOrderView as never, { state: 'loading' } as unknown as RequestOrderViewModel as never)
    expect(html).toContain(FOOT_WAITS)
    expect(html.match(/class="nds-skeleton/g)).toHaveLength(4)
  })

  it('the orders, the prices and the book of customers: the bar over the list brings no words of its own later, which moved the list under it', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    for (const path of ['../customer/orders/OrdersPage.tsx', '../customer/prices/agreed/AgreedPricesPage.tsx', '../customer/prices/sheet/PricesPage.tsx', '../customer/book/BookRoute.tsx']) expect(source(path), path).toMatch(/<WithMessages namespaces=\{\[[^\n]*'list-filters'/)
    const orders = source('../customer/orders/OrdersPage.tsx')
    expect(orders).toContain('{firstReads ? <FootWaits /> : null}')
    expect(orders).toContain("ordersReading: state === 'loading' || requests.state === 'loading'")
  })

  it('it keeps its place, unseen, for some seconds at most; a style is no word', () => {
    const html = renderToStaticMarkup(createElement(FootWaits))
    expect(html).toBe(`<style>${FOOT_WAITS}</style>`)
    expect(FOOT_WAITS).toContain('footer.fw-pfoot { animation: fw-stand-still-comes 3s step-end !important; }')
    expect(readFileSync(new URL('../../lib/stand-still/stand-still.css', import.meta.url), 'utf8')).toContain('@keyframes fw-stand-still-comes')
    expect(readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')).toContain('<footer className="fw-pfoot">')
    expect(textOf(html)).toBe('')
  })
})
