import { expect } from '@playwright/test'
import { inspectTheLot } from './_harness/final-inspection'
import { drained, quiet, scanUntil, signIn, signWithPin, tablet, tile, worker, WORKERS } from './_harness/floor'
import { fileSignedPapers, openMore } from './_harness/papers'
import { defineStage } from './_harness/stages'
import { answerOf, byApi, dialog, press } from './_harness/ui'
import { words } from './_harness/words'

const PIECES = 2
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)

export default defineStage({
  proves:
    'garments that each have a number of their own: the print starts the work and makes a basket for each; each label prints with its own number; the inspector reads every one; without the papers of the law none is released; then they are released by number, one after the other, on the tablet',
  async run(flow) {
    const order = await flow.step('an order of two jackets that each get a number of their own', async () => {
      byApi('an order typed by the Owner: two of the made-up jacket whose garments each get a number (the order pages have stages of their own)')
      const owner = await flow.desk('owner')
      const styles = (await flow.read(owner.page, '/product/styles?q=SEED-JKT-03&limit=5')).styles as Record<string, any>[]
      const style = styles.find((entry) => entry.code === 'SEED-JKT-03')!
      const colourway = ((await flow.read(owner.page, `/product/styles/${style.id}`)).style.colourways as Record<string, any>[])[0]!
      const made = await flow.write(owner.page, 'POST', '/sales/orders/manual', {
        companyId: flow.companyId,
        partyId: await flow.seedId('party:P1'),
        customerRef: 'SERIAL-GOLDEN-1',
        promiseDate: day(50),
        override: { reason: 'Made-up: the first of this size.', codes: ['SIZE_NOT_OFFERED'] },
        lines: [{ styleId: style.id, colourwayId: colourway.id, unitPrice: '100', sizes: [{ size: '52', quantity: PIECES }] }],
      }, 201)
      expect(made.order.status).toBe('CONFIRMED')
      return { id: made.order.id as string, number: made.order.number as string, styleId: style.id as string }
    })

    const workOrder = await flow.step('the production manager prints and starts the work: one basket for each garment', async () => {
      const manager = await flow.desk('manager')
      const { page } = manager
      await manager.go(`/sales/orders/${order.id}`)
      await press(page.getByRole('button', { name: words('order-record-flow')('act.printStart'), exact: true }).first())
      await flow.shot(page, 'serial-print-window')
      const started = await answerOf(page, 'POST', /\/print-and-start$/, () => press(dialog(page).getByRole('button', { name: /^Print and start/ }).last()))
      expect(started).toMatchObject({ baskets: PIECES, workOrders: [{}] })
      return { id: started.workOrders[0].id as string, number: started.workOrders[0].number as string }
    })
    await flow.settle()

    const baskets = await flow.step('its road is the inspection bench alone, so the garments are reported there first, basket by basket', async () => {
      const device = await tablet(flow, 'QC')
      const { page } = device
      const manager = await flow.desk('manager')
      const codes = ((await flow.read(manager.page, `/production/bundles?workOrderId=${workOrder.id}`)).bundles as Record<string, any>[]).map((bundle) => bundle.code as string)
      expect(codes).toHaveLength(PIECES)
      await signIn(flow, device, await worker(flow, 'qc'))
      await tile(page, 'Operation')
      const finish = page.getByRole('button', { name: /^Finish · 1 good/ })
      for (const code of codes) {
        await scanUntil(page, code, finish, { field: 'Scan the bundle ticket' })
        await press(finish)
        await drained(page)
      }
      return codes
    })
    expect(new Set(baskets).size).toBe(PIECES)

    const device = await tablet(flow, 'PACK')
    const { page } = device
    const numbers = await flow.step('the packer prints a label for each garment, each with its own number', async () => {
      await signIn(flow, device, await worker(flow, 'packer'))
      await tile(page, 'Garment labels')
      await scanUntil(page, workOrder.number, page.getByRole('radio', { name: /^52\b/ }))
      await quiet(page)
      await flow.shot(page, 'serial-labels')
      // In a whole run there are two label printers by now: this label is a small one, the site's first printer holds it.
      const printer = page.getByRole('radiogroup', { name: 'Which label printer?' })
      if (await printer.isVisible()) await printer.getByRole('radio', { name: /LBL-01/ }).click()
      const printed = await answerOf(page, 'POST', /^\/production\/serials\/work-orders\/[0-9a-f-]+\/labels$/, () => press(page.getByRole('button', { name: new RegExp(`^Print all \\(${PIECES}\\)`) })))
      expect(printed).toMatchObject({ tracking: 'SERIAL', refused: [] })
      await flow.shot(page, 'serial-labels-printed')
      const serials = (printed.printed as Record<string, any>[]).flatMap((cell) => cell.serials as Record<string, any>[])
      expect(new Set(serials.map((serial) => serial.bundleId)).size, 'each number goes with its own basket').toBe(PIECES)
      return serials.map((serial) => serial.serial as string)
    })
    expect(new Set(numbers).size, 'each garment has a number of its own').toBe(PIECES)

    await inspectTheLot(flow, workOrder, numbers)

    await flow.step('the inspector files the papers of the law that this product does not have yet', async () => {
      const inspector = await flow.desk('inspector')
      await inspector.go(`/products/styles/${order.styleId}?tab=compliance`)
      await openMore(inspector.page)
      await fileSignedPapers(inspector.page, 'SEED-JKT-03')
    })

    const byNumber = async () =>
      Object.fromEntries((((await flow.read((await flow.desk('inspector')).page, `/production/serials/work-orders/${workOrder.id}/serials`)).serials ?? []) as Record<string, any>[]).map((serial) => [serial.serial as string, serial.status as string]))
    await flow.step('the inspector releases them by number: first one, the other stays; then the other', async () => {
      const bench = await tablet(flow, 'QC')
      const { page } = bench
      await signIn(flow, bench, await worker(flow, 'bench'))
      await tile(page, 'Final inspection')
      await scanUntil(page, workOrder.number, page.getByText(/^INS-.* · passed/), { field: "Scan the work order's traveller" })
      const pick = (number: string) => page.getByRole('group', { name: words('floor-final')('release.which'), exact: true }).getByRole('button', { name: number, exact: true })
      const release = async (count: number) =>
        answerOf(page, 'POST', /^\/quality\/releases$/, async () => {
          await press(page.getByRole('button', { name: words('floor-final')('release.confirm', { count }), exact: true }))
          await signWithPin(page, WORKERS.bench.pin)
        })
      const [first, second] = numbers as [string, string]
      await quiet(page)
      await press(page.getByRole('button', { name: 'Release', exact: true }).last(), 60_000)
      // Every garment that can go is picked; one tap leaves one here.
      for (const number of numbers) await expect(pick(number)).toHaveAttribute('aria-pressed', 'true')
      await press(pick(second))
      await expect(pick(second)).toHaveAttribute('aria-pressed', 'false')
      await flow.shot(page, 'serial-release')
      await release(1)
      expect(await byNumber()).toEqual({ [first]: 'RELEASED', [second]: 'MADE' })
      const back = page.getByRole('button', { name: 'This work order' })
      if (await back.isVisible()) await back.click()
      await quiet(page)
      await press(page.getByRole('button', { name: 'Release', exact: true }).last(), 60_000)
      await expect(pick(first)).toHaveCount(0)
      await expect(pick(second)).toHaveAttribute('aria-pressed', 'true')
      await release(1)
      expect(await byNumber()).toEqual({ [first]: 'RELEASED', [second]: 'RELEASED' })
      await flow.shot(page, 'serial-released')
    })

    // The inspector read each number off its label, so nobody is asked to look at these labels once more.
    const manager = await flow.desk('manager')
    expect(await flow.read(manager.page, `/production/serials/owed?orderId=${order.id}`)).toMatchObject({ total: 0, toLook: 0 })
    await flow.settle()
  },
})
