import { expect, type Locator } from '@playwright/test'
import { seen, type Desk, type Flow } from './_harness/flow'
import { expectNoMoney, linesGrid } from './_harness/lines-grid'
import { defineStage } from './_harness/stages'
import { byApi, dialog, press } from './_harness/ui'
import { words } from './_harness/words'

/**
 * A PRODUCT WITHOUT A PRICE ON A NEW ORDER. Sales writes a product of our own range on a customer's new order. Nobody typed a price for it
 * yet: the order says so in words, above the lines and on the line, and names who can type it; Sales has no button and reads no amount. The
 * Owner opens the same order: one press, the price typed for this one customer, Save. The line is good at once, without a reload. "Undo" takes
 * the price away again, and the order says so again. The server is asked at each point. At the end nothing of it is left: no price, no order.
 */
type Json = Record<string, any>

const FLOW = words('order-record-flow')
const PRICE = words('first-price')
const PRODUCT = { code: 'SEED-TRS-01', name: 'Seed leather trousers' } as const
const TYPED = '187,50'
const SHOWN = '€ 187.50'

export default defineStage({
  proves: 'a product without a price on a new order: said in words with who can type it, no amount for Sales; the Owner types it for this customer in one window over the order, the line is good at once, and Undo takes the price away again',
  async run(flow: Flow) {
    const sales = await flow.desk('sales')
    const owner = await flow.desk('owner')
    const party = await flow.step('set-up: an active customer; a product of our range that is in use, with a colour in its sizes, and no price', async () => {
      const id = await flow.seedId('party:P1')
      const read = (await flow.read(sales.page, `/parties/${id}`)).party as Json
      const { page } = await flow.desk('manager')
      const list = (await flow.read(page, `/product/styles?q=${PRODUCT.code}&status=ACTIVE`)).styles as Json[]
      const style = list.find((entry) => entry.code === PRODUCT.code)!
      const full = (await flow.read(page, `/product/styles/${style.id}`)).style as Json
      if (((full.colourways ?? []) as Json[]).length === 0) {
        byApi('the colour of the product and its sizes (the product’s page adds them; 02-style walks it)')
        await flow.write(page, 'POST', `/product/styles/${style.id}/colourways`, { code: 'NER', name: 'Nero', colourId: await flow.seedId('product:colour:BLK') }, 201)
        await flow.write(page, 'POST', `/product/styles/${style.id}/skus/generate`, {})
      }
      return { id, name: (read.tradeName ?? read.legalName) as string }
    })
    const banner = (desk: Desk): Locator => desk.page.getByText(FLOW('missing.title', { count: 1, customer: party.name }), { exact: true }).first()
    const why = (desk: Desk): Locator => desk.page.getByText(FLOW('missing.NO_PRICE', { product: PRODUCT.name, customer: party.name }), { exact: true }).first()
    const typeIt = (desk: Desk): Locator => desk.page.getByRole('button', { name: FLOW('missing.open.NO_PRICE'), exact: true })
    const lacks = async (draftId: string): Promise<Json[]> => ((await flow.read(owner.page, `/sales/order-requests/${draftId}/draft`)).request as Json).missing as Json[]

    const draft = await flow.step('Sales writes a product without a price on a new order: said in words, with who can type it; no button, no amount', async () => {
      const { page } = sales
      await sales.go(`/sales/customers/${party.id}?tab=work`)
      await press(page.getByRole('button', { name: words('parties')('customers.band.newOrder'), exact: true }).first(), 60_000)
      await page.waitForURL(/\/sales\/orders\/new\?draft=[^&]+&tab=lines/, { timeout: 60_000 })
      const id = new URL(page.url()).searchParams.get('draft')!
      const grid = linesGrid(page)
      const cell = grid.locator('.ag-row[row-index="0"] .ag-cell[col-id="product"]').first()
      await seen(cell, 60_000)
      await expect(async () => {
        await cell.dblclick()
        await page.keyboard.type(PRODUCT.code, { delay: 30 })
        await page.getByRole('option').filter({ hasText: PRODUCT.name }).first().click({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await seen(banner(sales), 60_000)
      await seen(why(sales))
      const [entry, ...more] = await lacks(id)
      expect(more, 'one thing is missing').toEqual([])
      expect(entry).toMatchObject({ what: 'NO_PRICE', style: { code: PRODUCT.code } })
      const own = ((await flow.read(page, `/sales/order-requests/${id}/draft`)).request as Json).missing as Json[]
      expect(own[0], 'Sales may not type it; somebody by name may').toMatchObject({ may: false })
      await seen(page.getByText(FLOW('missing.who.NO_PRICE', { name: own[0]!.who as string }), { exact: true }).first())
      await expect(typeIt(sales), 'no button for Sales').toHaveCount(0)
      await expectNoMoney(grid, 'Sales')
      await flow.shot(page, 'first-price-sales')
      return id
    })

    await flow.step('the Owner opens the same order: one press, the price for this customer, Save; the line is good without a reload', async () => {
      const { page } = owner
      await owner.go(`/sales/orders/new?draft=${draft}&tab=lines`)
      await seen(banner(owner), 60_000)
      await press(typeIt(owner).first())
      const win = dialog(page)
      await seen(win.getByText(PRICE('title', { product: PRODUCT.name })).first(), 30_000)
      await win.getByRole('radio', { name: new RegExp(`^${PRICE('one.title')}`) }).check()
      await expect(win.getByRole('textbox', { name: PRICE('one.pick'), exact: true }), 'the customer of the order is chosen already').toHaveValue(party.name)
      const save = win.getByRole('button', { name: PRICE('save'), exact: true })
      await expect(save, 'nothing typed yet: Save waits').toHaveAttribute('aria-disabled', 'true')
      await win.getByRole('textbox', { name: PRICE('price', { currency: 'EUR' }), exact: true }).fill(TYPED)
      await flow.shot(page, 'first-price-window')
      await press(save, 30_000)
      await seen(page.getByText(PRICE('done.one', { product: PRODUCT.name, price: SHOWN, customer: party.name })).first(), 30_000)
      await expect(banner(owner), 'the order says nothing of it any more, by itself').toHaveCount(0, { timeout: 30_000 })
      expect(await lacks(draft), 'the server: nothing is missing').toEqual([])
      await flow.shot(page, 'first-price-good')
    })

    await flow.step('"Undo": the price is gone, and the order says so again', async () => {
      const { page } = owner
      await press(page.getByRole('button', { name: words('undo')('undo'), exact: true }).last())
      await seen(page.getByText(PRICE('done.undone'), { exact: true }).first(), 30_000)
      await expect.poll(async () => (await lacks(draft)).map((entry) => entry.what), { timeout: 30_000 }).toEqual(['NO_PRICE'])
      await seen(banner(owner), 30_000)
    })

    await flow.step('nothing of it is left: the draft goes away', async () => {
      byApi('the draft of this stage is taken away (the orders list does it in one press; its own test walks it)')
      const { version } = (await flow.read(sales.page, `/sales/order-requests/${draft}/draft`)).request as Json
      await flow.write(sales.page, 'POST', `/sales/order-requests/${draft}/discard`, { version })
    })
  },
})
