import { expect } from '@playwright/test'
import { inspectTheLot } from './_harness/final-inspection'
import { drained, quiet, scanUntil, signIn, signWithPin, tablet, tile, worker, WORKERS } from './_harness/floor'
import { fileSignedPapers, openMore } from './_harness/papers'
import { defineStage } from './_harness/stages'
import { answerOf, byApi, dialog, press } from './_harness/ui'
import { words } from './_harness/words'

const PIECES = 3
const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)

export default defineStage({
  proves:
    'garments that each have a number of their own: the print starts the work and makes a basket for each; each label prints with its own number; the inspector reads every one; without the papers of the law none is released; the garments of the baskets that were inspected are released by number, one after the other, on the tablet, and never the one nobody looked at',
  async run(flow) {
    const order = await flow.step('an order of three jackets that each get a number of their own', async () => {
      byApi('an order typed by the Owner: three of the made-up jacket whose garments each get a number (the order pages have stages of their own)')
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

    const manager = await flow.desk('manager')
    const baskets = ((await flow.read(manager.page, `/production/bundles?workOrderId=${workOrder.id}`)).bundles as Record<string, any>[]).map((bundle) => ({ id: bundle.id as string, code: bundle.code as string }))
    expect(new Set(baskets.map((basket) => basket.code)).size).toBe(PIECES)

    /** Its road is the inspection bench alone, so a garment is reported there first. */
    const report = async (codes: readonly string[]) => {
      const device = await tablet(flow, 'QC')
      const { page } = device
      await signIn(flow, device, await worker(flow, 'qc'))
      await tile(page, 'Operation')
      const finish = page.getByRole('button', { name: /^Finish · 1 good/ })
      for (const code of codes) {
        await scanUntil(page, code, finish, { field: 'Scan the bundle ticket' })
        await press(finish)
        await drained(page)
      }
    }
    /** The labels of what is finished and has none, each with its own number, of its own basket. */
    const label = async (count: number) => {
      const device = await tablet(flow, 'PACK')
      const { page } = device
      await signIn(flow, device, await worker(flow, 'packer'))
      await tile(page, 'Garment labels')
      await scanUntil(page, workOrder.number, page.getByRole('radio', { name: /^52\b/ }))
      await quiet(page)
      await flow.shot(page, 'serial-labels')
      // In a whole run there are two label printers by now: this label is a small one, the site's first printer holds it.
      const printer = page.getByRole('radiogroup', { name: 'Which label printer?' })
      if (await printer.isVisible()) await printer.getByRole('radio', { name: /LBL-01/ }).click()
      const printed = await answerOf(page, 'POST', /^\/production\/serials\/work-orders\/[0-9a-f-]+\/labels$/, () => press(page.getByRole('button', { name: new RegExp(`^Print all \\(${count}\\)`) })))
      expect(printed).toMatchObject({ tracking: 'SERIAL', refused: [] })
      const serials = (printed.printed as Record<string, any>[]).flatMap((cell) => cell.serials as Record<string, any>[])
      expect(new Set(serials.map((serial) => serial.bundleId)).size, 'each number goes with its own basket').toBe(count)
      return serials.map((serial) => ({ id: serial.id as string, serial: serial.serial as string }))
    }

    await flow.step('two of the three garments are made', () => report(baskets.slice(1).map((basket) => basket.code)))
    const [first, second] = (await flow.step('the packer prints a label for each of them, each with its own number', () => label(2))) as [{ id: string; serial: string }, { id: string; serial: string }]
    await inspectTheLot(flow, workOrder, { numbers: [first.serial, second.serial] })
    // The third one is made, and has its label, when the inspection of the others has passed: nobody looked at it.
    await flow.step('the third garment is made', () => report([baskets[0]!.code]))
    const [late] = (await flow.step('and gets its label, with a number of its own', () => label(1))) as [{ id: string; serial: string }]
    expect(new Set([first.serial, second.serial, late.serial]).size, 'each garment has a number of its own').toBe(PIECES)

    await flow.step('the inspector files the papers of the law that this product does not have yet', async () => {
      const inspector = await flow.desk('inspector')
      await inspector.go(`/products/styles/${order.styleId}?tab=compliance`)
      await openMore(inspector.page)
      await fileSignedPapers(inspector.page, 'SEED-JKT-03')
    })

    const byNumber = async () =>
      Object.fromEntries((((await flow.read((await flow.desk('inspector')).page, `/production/serials/work-orders/${workOrder.id}/serials`)).serials ?? []) as Record<string, any>[]).map((serial) => [serial.serial as string, serial.status as string]))
    const bench = await tablet(flow, 'QC')
    const pick = (number: string) => bench.page.getByRole('group', { name: words('floor-final')('release.which'), exact: true }).getByRole('button', { name: number, exact: true })
    const openRelease = async () => {
      const back = bench.page.getByRole('button', { name: 'This work order' })
      if (await back.isVisible()) await back.click()
      await quiet(bench.page)
      await press(bench.page.getByRole('button', { name: 'Release', exact: true }).last(), 60_000)
    }
    const openOrder = async () => {
      await signIn(flow, bench, await worker(flow, 'bench'))
      await tile(bench.page, 'Final inspection')
      await scanUntil(bench.page, workOrder.number, bench.page.getByText(/^INS-.* · passed/).first(), { field: "Scan the work order's traveller" })
    }
    const release = async (count: number) =>
      answerOf(bench.page, 'POST', /^\/quality\/releases$/, async () => {
        await press(bench.page.getByRole('button', { name: words('floor-final')('release.confirm', { count }), exact: true }))
        await signWithPin(bench.page, WORKERS.bench.pin)
      })
    await flow.step('the inspector releases the two she looked at, by number, one after the other; the one nobody looked at is not on the list', async () => {
      await openOrder()
      await openRelease()
      // Every garment she looked at is picked; one tap leaves one here.
      for (const { serial } of [first, second]) await expect(pick(serial)).toHaveAttribute('aria-pressed', 'true')
      await expect(pick(late.serial)).toHaveCount(0)
      await press(pick(second.serial))
      await expect(pick(second.serial)).toHaveAttribute('aria-pressed', 'false')
      await flow.shot(bench.page, 'serial-release')
      const { release: made } = await release(1)
      expect(await byNumber()).toEqual({ [late.serial]: 'MADE', [first.serial]: 'RELEASED', [second.serial]: 'MADE' })
      await openRelease()
      await expect(pick(first.serial)).toHaveCount(0)
      await expect(pick(second.serial)).toHaveAttribute('aria-pressed', 'true')
      byApi('the release that no page offers: the number of the garment nobody looked at, named by hand')
      const office = await flow.desk('inspector')
      const refused = await flow.write(office.page, 'POST', '/quality/releases', { inspectionId: made.inspectionId, workOrderSizeId: made.workOrderSizeId, quantity: 1, serialIds: [late.id] }, 409)
      expect(JSON.stringify(refused)).toContain(`${late.serial} was not looked at in this inspection`)
      await release(1)
      expect(await byNumber()).toEqual({ [late.serial]: 'MADE', [first.serial]: 'RELEASED', [second.serial]: 'RELEASED' })
      await flow.shot(bench.page, 'serial-released')
    })

    await inspectTheLot(flow, workOrder, { numbers: [late.serial], round: ' (the one that came later)' })
    await flow.step('inspected too, the third garment is released', async () => {
      await openOrder()
      await openRelease()
      await expect(pick(late.serial)).toHaveAttribute('aria-pressed', 'true')
      await release(1)
      expect(new Set(Object.values(await byNumber()))).toEqual(new Set(['RELEASED']))
    })

    // The inspector read each number off its label, so nobody is asked to look at these labels once more.
    expect(await flow.read(manager.page, `/production/serials/owed?orderId=${order.id}`)).toMatchObject({ total: 0, toLook: 0 })
    await flow.settle()
  },
})
