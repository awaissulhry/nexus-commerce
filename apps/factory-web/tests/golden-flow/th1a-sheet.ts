import { expect, type Response } from '@playwright/test'
import { BRAND_ALPHA, BRAND_BETA } from '../../src/lib/testing/two-brands'
import { expectNothingOf, pageWords, brandMarkersIn } from './_harness/brand-scan'
import { COMPANY, gotoSettled, seen, type Desk, type Flow, type Person } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { words } from './_harness/words'

/**
 * B-TH-302 — UI golden flow TH-1a (threads plan, pictures 23 + 24; wall W17, W19, W27, W30; T00 at the screen level). Runs after
 * the W1 stages, on their world: customer A = the flow's own customer (01-customer, with its order of 06a) renamed Brand Alpha,
 * customer B = the seeded customer SEED-C1 (its seeded orders) renamed Brand Beta — the two made-up brands of
 * src/lib/testing/two-brands.ts. Through the screens:
 *   1. sales opens Sales › Orders, the ONE orders sheet of every customer (owb-of3: lib/orders-sheet, the design's columns — the
 *      old Picture, Brand and Invoiced columns and the Customer switcher went with it): the Customer column, the order's number is
 *      its door; one customer's orders (`?party=`, the read's own filter) are Brand Alpha's only, nothing of Brand Beta on the
 *      screen, and the export job's own file holds only Brand Alpha's orders (read back);
 *   2. a person limited to Brand Beta (a sales role over that customer only) opens the sheet: every row is Brand Beta's, and the
 *      DOM name scan finds nothing of Brand Alpha (no name, PO, order number); the same person's address naming Brand Alpha
 *      shows no row, still no name.
 * Writes outside the screens (only the renames, as sales — the admin template reads no customer — and the limited person's
 * role, as the admin) go through flow.write.
 */

const S = words('orders-sheet')
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function limitedDesk(flow: Flow, from: Desk, party: string): Promise<Desk> {
  // The limited person: a sales role over Brand Beta only (its all-companies assignment ended).
  const made = await flow.control<Person & { password: string }>('POST', '/people', { key: 'betaOnly', role: 'sales', displayName: 'Bea Beta-only' })
  const admin = await flow.desk('admin')
  const roles = await flow.read(admin.page, `/auth/users/${made.id}/roles`)
  const live = (roles.assignments as Array<{ id: string; roleId: string; version: number; live: boolean }>).filter((entry) => entry.live)
  await flow.write(admin.page, 'POST', '/auth/office/step-up', { code: await flow.code(admin.person) })
  await flow.write(admin.page, 'POST', `/auth/users/${made.id}/roles`, { roleId: live[0]!.roleId, allCompanies: true, partyIds: [party] })
  for (const entry of live) await flow.write(admin.page, 'POST', `/auth/role-assignments/${entry.id}/end`, { version: entry.version })
  // Its own browser context (the same browser and web as the flow's desks), signed in through the sign-in screen.
  const context = await from.context.browser()!.newContext({ baseURL: new URL(from.page.url()).origin, viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
  await context.addCookies([{ name: 'factory_locale', value: 'en', url: new URL(from.page.url()).origin }])
  const page = await context.newPage()
  const desk: Desk = { person: made, context, page, go: async (path) => void (await gotoSettled(page, `/w/${COMPANY}${path}`)) }
  flow.onClose(() => context.close())
  await flow.signIn(desk)
  return desk
}

export default defineStage({
  proves: 'the ONE Orders sheet of one customer (?party=) shows and exports customer A only; a person limited to customer B passes the DOM name scan (no row, count or file name of customer A)',
  async run(flow) {
    const sales = await flow.desk('sales')
    const { page } = sales
    const alphaId = flow.state.party.id as string
    const betaId = await flow.seedId('party:P1')
    const alphaOrder = flow.state.order as { id: string; number: string }

    // End check (fix-browser-1): their own names are kept, and given back at the end of this stage (the last step).
    const ownNames = await flow.step('the two customers become Brand Alpha and Brand Beta (made-up names)', async () => {
      const names: Record<string, { legalName: string; tradeName: string | null; code: string }> = {}
      // owb-of-f3: the ONE orders sheet shows each customer's code. In a whole run th8-dock and th9 have already made P1 Brand Alpha by
      // its code (BRAND-ALPHA, two-brands.ts), so P1 playing Brand Beta here takes a code of its own for this stage — else the
      // Beta-only person's own rows would carry Brand Alpha's code. Every code comes back with the names at the end.
      for (const [id, brand] of [[alphaId, BRAND_ALPHA], [betaId, BRAND_BETA]] as const) {
        const party = (await flow.read(page, `/parties/${id}`)).party
        names[id] = { legalName: party.legalName as string, tradeName: (party.tradeName ?? null) as string | null, code: party.code as string }
        const code = [BRAND_ALPHA.code, BRAND_BETA.code].includes(party.code as string) ? { code: id === alphaId ? 'TH1A-ALPHA' : 'TH1A-BETA' } : {}
        await flow.write(page, 'PATCH', `/parties/${id}`, { version: party.version, legalName: brand.legalName, tradeName: brand.tradeName, ...code })
      }
      return names
    })

    // owb-of-f1d: the ONE orders sheet (owb-of3) — the order's number is a button that opens the order; the read is GET /sales/orders/sheet.
    // N15 (#3260): an unread row says "Something new: not read yet" to a screen reader inside that button, before the number.
    const door = (desk: Desk, number: string) => desk.page.getByRole('button', { name: new RegExp(`^(${escape(S('part.unread'))}\\s*)?${escape(number)}$`) })
    // owr-a-th1a (END RUN 13): the sheet's answer FOR THIS ADDRESS — the read whose `partyId` is the customer the address names (none:
    // none), and whose body reads. A read the page dropped (aborted by the next one: its body is gone) or one of the page before is
    // passed over; the walls below read the right answer. A 2xx only, a 403 passed over (as answerOf).
    const sheetRead = async (desk: Desk, path: string): Promise<Record<string, any>> => {
      const party = new URL(path, 'http://flow.invalid').searchParams.get('party')
      const forThis = (entry: Response) => {
        const url = new URL(entry.url())
        return entry.request().method() === 'GET' && /^\/sales\/orders\/sheet$/.test(url.pathname.replace(/^\/api/, '')) && entry.status() !== 403 && url.searchParams.get('partyId') === party
      }
      const bodies: Record<string, any>[] = []
      const refused: string[] = []
      const read = (entry: Response) => {
        if (!forThis(entry)) return
        void entry.json().then((body: Record<string, any>) => {
          if (!/^2/.test(String(entry.status()))) refused.push(`${entry.status()} ${JSON.stringify(body).slice(0, 400)}`)
          else if (Array.isArray(body.rows)) bodies.push(body)
        }, () => undefined /* a dropped read: its body is gone */)
      }
      desk.page.on('response', read)
      try {
        await desk.go(path)
        await expect.poll(() => (refused.length > 0 ? `refused: ${refused[0]}` : bodies.length > 0 ? 'answered' : 'waiting'), { timeout: 60_000, message: `GET /sales/orders/sheet for ${path}` }).toBe('answered')
        return bodies[bodies.length - 1]!
      } finally {
        desk.page.off('response', read)
      }
    }

    await flow.step('sales: the sheet of every customer — the Customer column; the order’s number is its door', async () => {
      await sheetRead(sales, `/sales/orders?q=${encodeURIComponent(alphaOrder.number)}`)
      await expect(page.getByRole('columnheader', { name: S('part.col.customer'), exact: true }).first()).toBeVisible()
      await door(sales, alphaOrder.number).first().click()
      await page.waitForURL(new RegExp(`/sales/orders/${alphaOrder.id}`))
      await sales.go('/sales/orders')
      await flow.shot(page, 'sheet-all')
    })

    await flow.step('sales opens one customer’s orders (Brand Alpha): its rows only, nothing of Brand Beta; the export holds Brand Alpha’s only', async () => {
      const answer = await sheetRead(sales, `/sales/orders?party=${alphaId}`)
      expect((answer.rows as Array<{ party: { id: string } }>).every((row) => row.party.id === alphaId)).toBe(true)
      await seen(door(sales, alphaOrder.number))
      const rows = (await flow.read(page, `/sales/orders?partyId=${alphaId}&limit=200`)).orders as Array<{ partyId: string }>
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.every((row) => row.partyId === alphaId)).toBe(true)
      // Nothing of Brand Beta on Brand Alpha's sheet.
      await expectNothingOf(page, BRAND_BETA, [], 'Brand Alpha’s sheet')
      // The file: the export job's own file holds Brand Alpha's orders only (the server's export of the list, read back).
      const job = await flow.write(page, 'POST', '/exports', { listKey: 'sales.orders', format: 'CSV', query: `rows=all&party=${alphaId}`, columns: [{ key: 'number', label: 'Number' }, { key: 'customer', label: 'Customer' }, { key: 'brand', label: 'Brand' }], title: 'Orders', locale: 'en' }, 201)
      await flow.settle()
      const done = (await flow.read(page, `/exports/${job.job.id}`)).job
      expect(done.status).toBe('DONE')
      expect(done.rowCount).toBe(rows.length)
      expect(brandMarkersIn(JSON.stringify(done), BRAND_BETA)).toEqual([])
      await flow.shot(page, 'sheet-alpha')
    })

    await flow.step('a person limited to Brand Beta: Brand Beta’s rows only, nothing of Brand Alpha (T00)', async () => {
      const beta = await limitedDesk(flow, sales, betaId)
      const answer = await sheetRead(beta, '/sales/orders')
      const shown = answer.rows as Array<{ kind: 'ORDER' | 'REQUEST'; number: string | null; party: { id: string } }>
      expect(shown.every((row) => row.party.id === betaId)).toBe(true)
      const rows = (await flow.read(beta.page, '/sales/orders?limit=200')).orders as Array<{ partyId: string }>
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.every((row) => row.partyId === betaId)).toBe(true)
      await seen(door(beta, shown.find((row) => row.kind === 'ORDER' && row.number)!.number!))
      const customers = await flow.read(beta.page, '/sales/orders/customers')
      expect(customers).toMatchObject({ limited: true, total: 1 })
      await expectNothingOf(beta.page, BRAND_ALPHA, [alphaOrder.number, alphaId], 'Brand Beta’s person: the sheet')
      // An address naming Brand Alpha: no row (the read's scope comes first), still no name.
      const none = await sheetRead(beta, `/sales/orders?party=${alphaId}`)
      expect(none.rows).toEqual([])
      await expect(beta.page.getByText(new RegExp(`^${words('orders-sheet')('part.countOrders', { count: 0 })} ·`)).first()).toBeVisible()
      await expect(door(beta, alphaOrder.number)).toHaveCount(0)
      await expectNothingOf(beta.page, BRAND_ALPHA, [alphaOrder.number], 'Brand Beta’s person: a link to Brand Alpha')
      expect(brandMarkersIn(await pageWords(beta.page), BRAND_ALPHA)).toEqual([])
      await flow.shot(beta.page, 'sheet-beta-only')
    })

    // ---- End check (fix-browser-1): TH-1b makes its own two brands of P1 and P3 (and TH-7, TH-4, TH-5, TH-6 work on them): the W1
    // customer would otherwise stay a second "Brand Alpha S.r.l." beside P1, two customers of one name in a picker or a switcher.
    await flow.step('the two customers take back their own names (the next stages make their own Brand Alpha and Brand Beta)', async () => {
      for (const [id, name] of Object.entries(ownNames ?? {})) {
        const party = (await flow.read(page, `/parties/${id}`)).party
        await flow.write(page, 'PATCH', `/parties/${id}`, { version: party.version, legalName: name.legalName, tradeName: name.tradeName, ...(name.code && name.code !== party.code ? { code: name.code } : {}) })
      }
    })
    // ---- end fix-browser-1
  },
})
