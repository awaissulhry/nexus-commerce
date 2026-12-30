import { expect } from '@playwright/test'
import { CUSTOMER } from './01-customer'
import { STYLE } from './02-style'
import { SIZES } from './05-quote'
import { defineStage } from './_harness/stages'
import { answerOf, dialog, press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

const SHIP = words('shipments')
const PACK = words('pack-window')
const LEFT = words('leaving')

export default defineStage({
  proves: 'released goods only; 2 parcels; DDT; carrier label (fake Sendcloud); tracking delivered; DoC by link',
  async run(flow) {
    const warehouse = await flow.desk('warehouse')
    const { page } = warehouse
    const order = flow.state.order as { id: string; number: string }

    const shipment = await flow.step('the warehouse makes the shipment from what quality released: all 8 garments', async () => {
      await warehouse.go(`/warehouse/shipments?new=1&order=${order.id}`)
      const form = dialog(page)
      await expect(form.getByText(/Up to 2 · /).first()).toBeVisible()
      await press(form.getByRole('button', { name: 'All released' }))
      const made = await answerOf(page, 'POST', /^\/shipping\/shipments$/, () => press(form.getByRole('button', { name: 'Create shipment (8 garments)' })))
      await page.waitForURL(/\/warehouse\/shipments\/[0-9a-f-]{36}/)
      await expect(page.getByText('Draft').first()).toBeVisible()
      return { id: made.shipment.id as string, number: made.shipment.number as string }
    })
    flow.state.shipment = shipment

    await flow.step('two cartons, weighed and measured; sizes 50 and 52 in carton 1, 54 in carton 2', async () => {
      await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=lines`)
      for (const [weight, size] of [['7.5', '60'], ['3.5', '40']] as const) {
        await press(page.getByRole('button', { name: 'Add carton' }).first())
        const form = dialog(page)
        await form.getByRole('textbox', { name: 'Gross weight', exact: true }).fill(weight)
        for (const side of ['Length', 'Width', 'Height']) await form.getByRole('textbox', { name: side, exact: true }).fill(size)
        await answerOf(page, 'POST', /^\/shipping\/packing\/[0-9a-f-]+\/parcels$/, () => press(form.getByRole('button', { name: 'Add carton' })))
        await expect(page.getByText('Carton added.').first()).toBeVisible()
      }
      for (const [size, carton] of [['50', 1], ['52', 1], ['54', 2]] as const) {
        await answerOf(page, 'PUT', /\/parcel$/, () => page.getByRole('combobox', { name: `Carton for ${STYLE.code} size ${size}` }).selectOption({ label: `Carton ${carton} of 2` }))
      }
      // Every garment in a weighed carton: each size shows its carton, and the packing has no problem left (the cartons card
      // is the pack station's now, B-W2b-410: it counts what was scanned there, so W1's "mark it packed" sentence went).
      for (const [size, carton] of [['50', 1], ['52', 1], ['54', 2]] as const) {
        await expect(page.getByRole('combobox', { name: `Carton for ${STYLE.code} size ${size}` }).locator('option:checked')).toHaveText(`Carton ${carton} of 2`)
      }
      expect((await flow.read(page, `/shipping/shipments/${shipment.id}`)).shipment.packingProblems).toEqual([])
      await flow.shot(page, 'cartons')
    })

    // One window ends the packing: where it goes, the boxes with their weight, who brings it. One press packs it, issues the delivery note with
    // the next number and makes the labels (it was three pages: "Mark packed", the note's check, "Issue DDT").
    const ddt = await flow.step('Pack…: the two boxes stand in the window as they were filled; one press packs it and issues the delivery note', async () => {
      await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=lines`)
      await press(page.getByRole('button', { name: SHIP('step.packWindow'), exact: true }).first())
      const form = dialog(page)
      await expect(form.getByText('Via del Deposito 9').first(), 'the customer’s warehouse, not its office').toBeVisible()
      for (const [box, weight] of [[1, '7.5'], [2, '3.5']] as const) await expect(form.getByRole('textbox', { name: PACK('boxes.weightOf', { box }), exact: true })).toHaveValue(weight)
      await flow.shot(page, 'pack-window')
      const made = await answerOf(page, 'POST', /^\/shipping\/packing\/[0-9a-f-]+\/finish$/, () => press(form.getByRole('button', { name: PACK('act.both'), exact: true })))
      expect(made.shipment.status).toBe('PACKED')
      expect(made.boxes.length, 'two boxes, each with its label').toBe(2)
      expect(made.note).toMatchObject({ state: 'MADE' })
      // The site's label printer takes the two box labels; it has no printer for paper, so the delivery note opens as a PDF, to print. The page says both.
      expect(made.labels).toMatchObject({ due: true, printed: true })
      expect(made.labels.jobIds, 'one label for each box').toHaveLength(2)
      await expect(page.getByText(PACK('done.openedNote', { number: shipment.number })).first()).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'packed')
      return { id: made.note.id as string, number: made.note.number as string }
    })
    flow.state.ddt = ddt

    await flow.step('the Documents tab shows the delivery note with its number', async () => {
      await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=documents`)
      await expect(page.getByText(ddt.number).first()).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'ddt-issued')
    })

    const tracking = await flow.step('two carrier labels through the company’s Sendcloud account (FAKE): tracking numbers', async () => {
      // The next step of a packed shipment is that it left; the courier's labels are bought on their own part.
      await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=carrier`)
      await press(page.getByRole('button', { name: 'Buy 2 labels' }).first())
      const form = dialog(page)
      const bought = await answerOf(page, 'POST', /\/labels$/, () => press(form.getByRole('button', { name: 'Buy 2 labels' })))
      await expect(form.getByText('2 labels bought.').first()).toBeVisible()
      await press(form.getByRole('button', { name: 'Done' }))
      const numbers = (bought.parcels as Record<string, any>[]).map((parcel) => parcel.trackingNumber as string)
      expect(numbers.length).toBe(2)
      return numbers
    })

    const mails = await flow.step('handed over: the goods left; the worker attaches the DoC and leaflet, and one mail tells the customer', async () => {
      const before = await flow.mailsTo(CUSTOMER.orders.email)
      await warehouse.go(`/warehouse/shipments/${shipment.id}`)
      // The labels were printed after the inspection, so nobody has seen them on a garment yet: the goods do not leave before a person says it.
      await press(page.getByRole('button', { name: SHIP('step.left'), exact: true }).first())
      const door = dialog(page)
      await expect(door.getByText(LEFT('door.title.labels'), { exact: true }).first()).toBeVisible()
      expect((await flow.read(page, `/shipping/shipments/${shipment.id}`)).shipment.status, 'nothing left with that press').toBe('PACKED')
      const good = door.getByRole('button', { name: words('labels-owed')('look', { count: 2 }), exact: true })
      for (let sizes = Object.keys(SIZES).length; sizes > 0; sizes--) {
        await expect(good).toHaveCount(sizes)
        await answerOf(page, 'POST', /^\/production\/serials\/owed\/looked$/, () => press(good.first()))
      }
      await expect(good).toHaveCount(0)
      await expect(door.getByText(LEFT('door.labels.done'), { exact: true }).first()).toBeVisible()
      await flow.shot(page, 'labels-looked-at')
      // Then "It left" is one press, with no reason to write; its message carries Undo, and the customer hears it once that time is over.
      await answerOf(page, 'POST', /\/ship$/, () => press(door.getByRole('button', { name: LEFT('act.left'), exact: true })))
      const said = page.locator('.fw-undo', { hasText: LEFT('done.left', { count: 1, numbers: shipment.number }) }).first()
      await expect(said).toBeVisible()
      // A person who is at the message, with the mouse or with the keyboard, is never hurried: its ten seconds stand still, and the customer hears nothing yet.
      const undo = said.getByRole('button', { name: words('undo')('undo'), exact: true })
      const kept = page.waitForResponse((answer) => answer.url().endsWith('/api/shell/undo-keep') && answer.request().method() === 'POST')
      await said.hover()
      expect(await (await kept).json(), 'the server waits with it').toEqual({ here: true })
      await page.waitForTimeout(15_000)
      await expect(undo, 'five seconds after its time, for the mouse is on it').toBeVisible()
      await page.keyboard.press('Alt+z')
      await expect(undo, 'one key brings the keyboard to it').toBeFocused()
      await page.mouse.move(5, 5)
      await page.waitForTimeout(12_000)
      await expect(undo, 'and it stands for the keyboard too').toBeVisible()
      expect(await flow.mailsTo(CUSTOMER.orders.email), 'nothing went to the customer meanwhile').toBe(before)
      await flow.shot(page, 'left-undo-waits')
      await page.keyboard.press('Escape')
      await expect(said, 'then its seconds go on, and it goes').toBeHidden({ timeout: 20_000 })
      await flow.settle()
      const { mails: all } = await flow.control<{ mails: { templateKey: string }[] }>('GET', `/mails?to=${encodeURIComponent(CUSTOMER.orders.email)}`)
      expect(all.slice(before).map((mail) => mail.templateKey), 'and the customer hears it, in ONE mail').toEqual(['shipping.tracking_link'])
      await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=documents`)
      await expect(page.getByText('Everything on file is attached for the customer').first()).toBeVisible()
      await flow.shot(page, 'shipped-documents')
      return before
    })

    const papers = await flow.step('the one mail has two doors: the first is the page of the parcel, with the number of the customer’s own order', async () => {
      const link = await flow.linkSentTo(CUSTOMER.orders.email, mails)
      expect(link.beside, 'and the papers beside it').toHaveLength(1)
      const { page: visitor } = await flow.visitor('customer', link.url)
      await expect(visitor.getByRole('heading', { name: words('link-tracking')('title', { order: 'RFQ-GOLDEN-1' }), exact: true }).first()).toBeVisible({ timeout: 60_000 })
      for (const ours of [shipment.number, order.number]) await expect(visitor.locator('body')).not.toContainText(ours)
      await flow.shot(visitor, 'customer-parcel')
      return link.beside[0]!
    })

    await flow.step('the customer opens the documents link on a phone: the DDT, the DoC and the user information; downloads the DoC', async () => {
      const customer = await flow.visitor('customer', papers)
      const visitor = customer.page
      // The delivery is named by its delivery note and by the customer's own number of the order; no number of ours stands anywhere.
      const heading = visitor.getByRole('heading', { name: startsWith(words('document-link')('title', { named: '' })) }).first()
      await expect(heading).toBeVisible({ timeout: 60_000 })
      await expect(heading).toContainText('RFQ-GOLDEN-1')
      for (const ours of [shipment.number, order.number]) await expect(visitor.locator('body')).not.toContainText(ours)
      await press(visitor.getByRole('button', { name: /^EU Declaration of Conformity · / }).first())
      await expect(visitor.getByRole('heading', { name: 'EU Declaration of Conformity' }).first()).toBeVisible()
      const [download] = await Promise.all([visitor.waitForEvent('download'), press(visitor.getByRole('button', { name: 'Download' }).first())])
      expect(download.suggestedFilename()).toMatch(/\.pdf$/i)
      await flow.shot(visitor, 'customer-documents')
    })

    await flow.step('the carrier’s events: the scheduler’s tracking poll finds them; both parcels delivered', async () => {
      await flow.control('POST', '/tick/tracking', { trackingNumbers: tracking })
      await expect(async () => {
        await warehouse.go(`/warehouse/shipments/${shipment.id}?tab=tracking`)
        await expect(page.getByText('Delivered').first()).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      expect((await flow.read(page, `/shipping/shipments/${shipment.id}/tracking`)).shipment.status).toBe('DELIVERED')
      await flow.shot(page, 'delivered')
    })
    await flow.settle()
    const sales = await flow.desk('sales')
    expect(['SHIPPED', 'DELIVERED']).toContain((await flow.read(sales.page, `/sales/orders/${order.id}`)).order.status)
  },
})
