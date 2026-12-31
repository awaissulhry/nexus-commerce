import pg from 'pg'
import { expect, type Locator } from '@playwright/test'
import { seen, type Desk, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { answerOf, chooseFromMenu, dialog, press } from './_harness/ui'
import { words } from './_harness/words'

/**
 * THE FIRST TRUCK. Goods come that nobody ordered, from a supplier that nobody wrote down, of materials that nobody wrote down. The owner types
 * their names as they stand on the paper, says "It is ours", and with one press they are in stock: leather by its hides, a zip by the piece. They
 * have no price, and the page says so, never 0; who keeps no costs reads nothing of it. Under Buying they stand first, "price not known yet": one
 * window writes the price; nobody is told; Undo takes it back, and it is written again. Then the whole delivery goes back: its goods leave the
 * stock and its order goes with it, the names stay in the lists. The server is asked at each point.
 */
type Json = Record<string, any>

const S = words('stock-now')
const B = words('buying-now')
const SUPPLIER = 'Conceria Esempio del Fiume'
const PAPER = 'DDT-TRUCK-77'
const LEATHER = { name: 'Pelle esempio nera', area: '520.5', hides: 12, price: '4.20' } as const
const ZIP = { name: 'Zip esempio 60 cm', pieces: '200', price: '0.85' } as const
/** 520.5 ft² at € 4.20 and 200 pieces at € 0.85. */
const SUM = /2[.,]356[.,]10/
const MONEY = /€|\b\d+[.,]\d{2}\b\s*(EUR|€)/

export default defineStage({
  proves: 'goods that nobody ordered, from a supplier and of materials nobody wrote down, come into stock with one press; they have no price and say so; the price is written afterwards in one window, taken back with Undo and written again; the whole delivery goes back',
  async run(flow: Flow) {
    const owner = await flow.desk('owner')
    const warehouse = await flow.desk('warehouse')
    const { page } = owner
    const deliveries = async (desk: Desk): Promise<Json[]> => (await flow.read(desk.page, '/inventory/deliveries')).came as Json[]
    const cameRow = async (desk: Desk, id: string): Promise<Json | undefined> => (await deliveries(desk)).find((row) => row.receiptId === id)
    const waiting = async (id: string): Promise<Json | undefined> => ((await flow.read(page, '/purchasing/price-after')).waiting as Json[]).find((row) => row.receipt.id === id)
    /** What the moves of the truck's goods are worth in the books, in cents, by thing. */
    const worth = async (): Promise<[string, number][]> => {
      const client = new pg.Client({ connectionString: flow.adminUrl })
      await client.connect()
      try {
        const { rows } = await client.query<{ name: string; worth: string }>(`SELECT i.name, sum(v."valueAmount")::text AS worth FROM "StockValuation" v JOIN "Item" i ON i.id = v."itemId" WHERE i.name = ANY($1) GROUP BY i.name ORDER BY i.name`, [[LEATHER.name, ZIP.name]])
        return rows.map((row) => [row.name, Number(row.worth)])
      } finally {
        await client.end()
      }
    }
    /** The row of the truck in a list of the page, by its supplier. */
    const rowOf = (desk: Desk): Locator => desk.page.getByRole('row').or(desk.page.getByRole('listitem')).filter({ hasText: SUPPLIER }).first()
    /** A name that nobody wrote down yet: typed, and taken as it is. */
    const makeNew = async (win: Locator, box: string, name: string) => {
      // The box that is typed in; "What is it?" is also the name of the list of kinds beside it.
      const field = win.locator(`input[aria-label="${box}"]`)
      // Pressed as a person does: the window grows with its answers, and then the new line can lie where the box was pressed. A press there counts only after the
      // time it takes to read it (src/lib/second-tap).
      await press(field)
      await field.fill(name)
      const fresh = page.getByRole('option').filter({ hasText: S('loose.makeNew', { name }) }).first()
      await press(fresh)
    }

    const truck = await flow.step('the paper in the hand: who brought it, what it is, how much; "It is ours", one press, and it is in stock', async () => {
      await owner.go('/warehouse/receipts')
      await press(page.getByRole('button', { name: S('deliveries.loose'), exact: true }).first(), 60_000)
      const win = dialog(page)
      await seen(win.getByText(S('loose.title'), { exact: true }).first(), 30_000)
      await makeNew(win, S('loose.who'), SUPPLIER)
      await makeNew(win, S('loose.what'), LEATHER.name)
      const leather = win.locator('.fw-sn-thing').filter({ hasText: LEATHER.name })
      await leather.getByLabel(S('loose.kind'), { exact: true }).selectOption({ label: S('loose.kinds.LEATHER') })
      await leather.getByRole('textbox', { name: S('came.howManyOf', { thing: LEATHER.name }), exact: true }).fill(LEATHER.area)
      await leather.getByLabel(S('leather.sumHides'), { exact: true }).fill(String(LEATHER.hides))
      await seen(leather.getByText(S('loose.waitsTest'), { exact: true }))
      await makeNew(win, S('loose.what'), ZIP.name)
      const zip = win.locator('.fw-sn-thing').filter({ hasText: ZIP.name })
      await zip.getByLabel(S('loose.kind'), { exact: true }).selectOption({ label: S('loose.kinds.TRIM') })
      await zip.getByRole('textbox', { name: S('came.howManyOf', { thing: ZIP.name }), exact: true }).fill(ZIP.pieces)
      await win.getByLabel(S('came.paper'), { exact: true }).fill(PAPER)
      await win.getByRole('radio', { name: new RegExp(`^${S('loose.ours')}`) }).click()
      await flow.shot(page, 'first-truck-window')
      const done = await answerOf(page, 'POST', /^\/inventory\/deliveries\/without-order$/, () => press(win.getByRole('button', { name: S('came.press'), exact: true })))
      expect(done, 'in stock, with its hides; the names are new in the lists').toMatchObject({ inStock: true, hides: LEATHER.hides, made: { supplier: true, materials: [LEATHER.name, ZIP.name] } })
      await seen(page.getByText(S('done.inStock', { count: 2 })).first(), 30_000)
      const id = done.receipt.id as string
      return { id, siteId: (await cameRow(owner, id))!.site.id as string }
    })

    await flow.step('it has no price: the page says so and never 0; who keeps no costs reads nothing of a price', async () => {
      expect((await cameRow(owner, truck.id))?.asksWorth, 'the owner is asked').toBe(true)
      await owner.go('/warehouse/receipts')
      await seen(rowOf(owner), 60_000)
      await expect(rowOf(owner)).toContainText(S('deliveries.noWorth'))
      await expect(rowOf(owner)).not.toContainText('€')
      await flow.shot(page, 'first-truck-no-price')
      expect((await cameRow(warehouse, truck.id))?.asksWorth, 'the warehouse is not').toBe(false)
      await warehouse.go('/warehouse/receipts')
      await seen(rowOf(warehouse), 60_000)
      await expect(rowOf(warehouse)).not.toContainText(S('deliveries.noWorth'))
      await expect(rowOf(warehouse)).not.toContainText(MONEY)
    })

    /** The one window under Buying: both prices, the sum before the press. */
    const writePrice = async (): Promise<{ id: string; number: string }> => {
      await owner.go('/purchasing/orders')
      await seen(page.getByText(B('price.group')).first(), 60_000)
      await press(rowOf(owner).getByRole('button', { name: B('price.write'), exact: true }))
      const win = dialog(page)
      await seen(win.getByText(B('price.what.NO_ORDER', { supplier: SUPPLIER }), { exact: true }), 30_000)
      const priceOf = (thing: string) => win.getByRole('textbox', { name: new RegExp(`^${B('price.of', { thing, unit: '' }).trimEnd()}`) })
      await priceOf(LEATHER.name).fill(LEATHER.price)
      await priceOf(ZIP.name).fill(ZIP.price)
      const go = win.getByRole('button', { name: new RegExp(`^${B('price.press', { sum: '' }).trimEnd()}`) })
      await expect(go, 'the sum is read before the press').toHaveText(SUM)
      await flow.shot(page, 'first-truck-price')
      const written = await answerOf(page, 'POST', /^\/purchasing\/price-after$/, () => press(go))
      await seen(page.getByText(B('price.done.NO_ORDER', { number: written.order.number }), { exact: true }).first(), 30_000)
      return { id: written.order.id as string, number: written.order.number as string }
    }

    await flow.step('under Buying it stands first, "price not known yet"; one window writes the price, Undo takes it back: it waits again', async () => {
      expect(await waiting(truck.id), 'the server: it waits for its price').toBeTruthy()
      await writePrice()
      expect(await waiting(truck.id)).toBeUndefined()
      await press(page.getByRole('button', { name: words('undo')('undo'), exact: true }).last())
      await seen(page.getByText(B('price.done.back'), { exact: true }).first(), 30_000)
      expect(await waiting(truck.id), 'and waits again').toBeTruthy()
    })

    const order = await flow.step('written again: the goods have their value, and their order says what they cost', async () => {
      const written = await writePrice()
      // The seconds of the Undo go by; then the order stands as received, and the goods are worth what they cost.
      const read = async (): Promise<Json> => (await flow.read(page, `/purchasing/orders/${written.id}`)).order as Json
      await expect.poll(async () => (await read()).status, { timeout: 60_000, message: 'the order that was written afterwards' }).toBe('RECEIVED')
      expect((await read()).netAmount, 'in cents').toBe(235_610)
      expect((await cameRow(owner, truck.id))?.asksWorth).toBe(false)
      expect(await waiting(truck.id)).toBeUndefined()
      await expect.poll(async () => (await worth()).map(([thing]) => thing), { timeout: 60_000, message: 'both are worth something now' }).toEqual([LEATHER.name, ZIP.name])
      const [[, leather], [, zip]] = (await worth()) as [[string, number], [string, number]]
      expect(zip).toBe(17_000)
      // Each hide is worth its own area at the price, to the cent: so the twelve together are half a cent for each off the order's line at the most.
      expect(Math.abs(leather - 218_610), 'the leather, in cents').toBeLessThanOrEqual(LEATHER.hides / 2)
      await owner.go('/warehouse/receipts')
      await seen(rowOf(owner), 60_000)
      await expect(rowOf(owner)).not.toContainText(S('deliveries.noWorth'))
      await flow.settle()
      return written
    })

    await flow.step('the whole delivery goes back: nothing of it is in stock, its order is gone, the names stay', async () => {
      await owner.go('/warehouse/receipts')
      await seen(rowOf(owner), 60_000)
      await chooseFromMenu(rowOf(owner).locator('button[aria-haspopup="menu"]').last(), page.getByRole('menuitem', { name: S('deliveries.takeBack'), exact: true }), dialog(page))
      const win = dialog(page)
      await seen(win.getByText(S('back.title', { from: SUPPLIER }), { exact: true }).first(), 30_000)
      await win.getByRole('textbox', { name: S('back.why'), exact: true }).fill('Made-up: the wrong place')
      await flow.shot(page, 'first-truck-back')
      const back = await answerOf(page, 'POST', /^\/inventory\/deliveries\/[^/]+\/back$/, () => press(win.getByRole('button', { name: S('back.press'), exact: true })))
      expect(back.receipt).toMatchObject({ status: 'REVERSED' })
      expect((await cameRow(owner, truck.id))?.state ?? 'gone').not.toBe('IN_STOCK')
      const read = (await flow.read(page, `/purchasing/orders/${order.id}`)).order as Json
      expect(read.status, 'an order for goods that were never ordered goes with them').toBe('CANCELLED')
      const known = (await flow.read(page, `/inventory/deliveries/without-order?siteId=${truck.siteId}&q=${encodeURIComponent(LEATHER.name)}`)).items as Json[]
      expect(known.map((item) => item.name)).toContain(LEATHER.name)
      await flow.settle()
    })
  },
})
